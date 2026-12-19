# `flixer-fetcher` Implementation Plan

## Goal Description

Build **`flixer-fetcher`** (`/home/coder/projects/flixer-fetcher`, `github.com/flixermedia/flixer-fetcher`): a unified, optional TypeScript companion service for the Flixer ecosystem that replaces **Radarr, Sonarr, Lidarr, Readarr, Prowlarr, Huntarr, and Deluge (plus optional Usenet/NZB)** in a single cohesive application.

`flixer-fetcher` follows the exact engineering practices of `flixer` (`flixer-api`):
- **Framework**: Ts.ED (`@tsed/platform-fastify`) + Fastify 5 + `@tsed/openspec` + `@tsed/ajv`
- **Persistence & Jobs**: TypeORM + PostgreSQL (dedicated `flixer_fetcher` database or `fetcher` schema on Flixer's existing Postgres instance, with SQLite/better-sqlite3 option for standalone dev/test) + `pg-boss` background job queues
- **API & Client**: `/api/v1/*` versioned REST API, OpenAPI 3.1 spec + Orval-generated TypeScript client (`flixer-fetcher-client`)
- **Testing & Quality**: Vitest (`vitest run`), strict `tsc --noEmit`, formatting/lint checks
- **Runtime Integration**: Runs on port `8099` (configurable, internal HMAC/Bearer auth matching `flixer-indexer` / `flixer-streamer`), proxied via `flixer` (`/api/v1/fetcher/*`), pushes live download/hunt/indexer events over `flixer`'s single WebSocket tunnel (`/api/v1/ws`), and triggers targeted `flixer-indexer` scans immediately after atomic hardlink/move imports.

---

## Architecture Overview

```mermaid
flowchart LR
    WEB["flixer-web (Vue 3)"] -->|REST /api/v1/fetcher/*| API["flixer (Node/Fastify :8083)"]
    WEB <-->|Single WS Tunnel /api/v1/ws| API
    API -->|HMAC/Bearer Internal HTTP + Events| FETCHER["flixer-fetcher (Ts.ED/Fastify :8099)"]

    subgraph FETCHER_CORE["flixer-fetcher"]
        IDX["Indexer Engine\n(Torznab/Newznab + Cardigann + RSS)"]
        DL["Download Engine\n(Native BT + Usenet/NZB + Fallback)"]
        SCORE["Release Parser & TRaSH Scorer\n(Quality Profiles + Custom Formats)"]
        HUNT["Huntarr Scheduler\n(Missing + Cutoff-Unmet Upgrades)"]
        IMP["Atomic Importer\n(Hardlink/Move + Naming Templates)"]
        PG["PostgreSQL + pg-boss"]
    end

    FETCHER --> IDX
    FETCHER --> DL
    FETCHER --> SCORE
    FETCHER --> HUNT
    FETCHER --> IMP
    FETCHER --> PG

    IMP -->|Atomic Hardlink/Move| MEDIA["/media/{Movies,TV,Music,Books}"]
    IMP -->|POST targeted scan| INDEXER["flixer-indexer (:8092)"]
    FETCHER -->|Metadata Lookup| META["FlixerDB / TMDB / TVDB / MusicBrainz / OpenLibrary"]
```

---

## Proposed Structure (`~/projects/flixer-fetcher`)

```text
flixer-fetcher/
├── package.json                  # Ts.ED + Fastify + TypeORM + pg-boss + Vitest + Orval
├── tsconfig.json
├── tsconfig.spec.json
├── vitest.config.ts
├── orval.config.ts
├── Dockerfile
├── deploy/
│   ├── deb/                      # Debian package & systemd unit (matching flixer/flixer-logger)
│   └── docker/
├── .github/workflows/
│   ├── ci.yml                    # tsc, vitest, lint
│   ├── dev-build.yml             # .deb + Docker dev channel build
│   └── release.yml               # stable release build
├── packages/
│   └── flixer-fetcher-client/    # Orval-generated typed API client
├── definitions/                  # Cardigann-compatible YAML/TS tracker definitions
└── src/
    ├── index.ts
    ├── server.ts                 # Ts.ED + Fastify bootstrap, auth middleware, healthz
    ├── api.ts                    # Barrel exports of all /api/v1/* controllers
    ├── config/                   # Schema-validated env/config store
    ├── datasources/              # TypeORM DataSource (Postgres + SQLite test) & migrations
    ├── entities/                 # TrackedMedia, Season, Episode, Album, Book, Indexer,
    │                             # Download, QualityProfile, CustomFormat, ReleaseHistory,
    │                             # Blocklist, NamingConfig, RootFolder, HuntState
    ├── jobs/                     # pg-boss queues (rss-sync, hunt-missing, hunt-upgrade,
    │                             # download-monitor, import-completed, seeding-cleanup)
    ├── api/
    │   ├── health/               # GET /healthz, /readyz
    │   ├── media/                # Movies, Series, Artists, Authors CRUD & monitoring
    │   ├── search/               # Interactive & automated release search
    │   ├── indexers/             # Indexer CRUD, test, capabilities, Torznab/Newznab server
    │   ├── downloads/            # Queue, torrents/NZBs, pause/resume/remove, speed limits
    │   ├── profiles/             # Quality profiles, Custom Formats (TRaSH JSON import), delays
    │   ├── hunting/              # Huntarr config, manual trigger, status, cooldown history
    │   ├── import/               # Manual import, activity history, blocklist
    │   └── settings/             # Root folders, naming templates, BT/NNTP/FlareSolverr settings
    ├── engine/
    │   ├── indexers/             # Torznab/Newznab client, Cardigann YAML runner, RSS poller,
    │   │                         # FlareSolverr adapter, outbound Torznab/Newznab XML server
    │   ├── downloaders/          # Native TypeScript BitTorrent engine (peer-wire/DHT/uTP/tracker),
    │   │                         # NNTP Usenet/NZB downloader + par2/rar/zip unpacker,
    │   │                         # optional external client adapters (Deluge/qBit/SABnzbd)
    │   ├── parser/               # Release title parser (resolution, source, codec, audio, group,
    │   │                         # season/episode, multi-episode, edition, FLAC/24bit, EPUB/M4B)
    │   ├── scoring/              # Quality definition matcher + TRaSH Custom Format regex/spec scorer
    │   ├── importer/             # Hardlink-first atomic move, sample/extra filtering, renaming,
    │   │                         # Flixer-Indexer targeted scan trigger
    │   └── metadata/             # FlixerDB + TMDB + TVDB + MusicBrainz + OpenLibrary clients
    └── events/                   # Internal event bus -> flixer WS tunnel bridge
```

---

## Key Design Decisions & Components

### 1. Unified Indexer Engine (Prowlarr Replacement)
- **Inbound**:
  - **Torznab & Newznab** XML/JSON client with per-indexer rate limits, API hit budgets, and health/backoff tracking.
  - **Cardigann-compatible definition runner**: Loads YAML/TS tracker definitions (search URLs, CSS/JSONPath selectors, cookie/login auth, category mapping) for public & private trackers.
  - **FlareSolverr / Challenge proxy support**: Optional configurable solver URL for Cloudflare-protected trackers.
  - **RSS Sync**: Scheduled `pg-boss` job polling indexer RSS feeds and matching releases against monitored items without burning search API quotas.
- **Outbound**:
  - Exposes `/torznab/:indexerId/api` and `/newznab/:indexerId/api` so external tools (or Flixer itself) can query `flixer-fetcher`'s indexers using standard `*nab` protocols.

### 2. Native Download Engine (Deluge + Usenet/NZB Replacement)
- **Native BitTorrent (TypeScript)**:
  - Built on `webtorrent` / `bittorrent-protocol` + `bittorrent-dht` + `utp-native` + `parse-torrent`.
  - Supports `.torrent` files and `magnet:` URIs, sequential/piece prioritization, global & per-torrent up/down speed limits, category tags, private-tracker flag compliance (disables DHT/PEX/LSD automatically for `private=true` torrents), and configurable seeding goals (ratio limit, seed time limit, pause/remove on completion).
- **Native Usenet / NZB**:
  - Streaming NNTP client (TLS, multi-connection pool, backup server support), yEnc decoder, `par2` verification/repair, and `unrar`/`unzip`/`7z` extraction into staging directory.
- **Optional External Fallback**:
  - Adapter interface (`DownloadClientAdapter`) allowing users with an existing Deluge, qBittorrent, or SABnzbd instance to route downloads there if preferred.
- **Health & Stall Protection**:
  - Automatic detection of stalled downloads, dead trackers, fake/executable extensions (`.exe`, `.lnk`, `.iso` malware traps), and passworded archives -> auto-blocklist release + trigger next-best candidate search.

### 3. Media Automation, Parsing & TRaSH Scoring (Radarr + Sonarr + Lidarr + Readarr)
- **Four Media Domains in One Unified Model**:
  - `movie` (TMDB/IMDB)
  - `series` / `anime` (TVDB/TMDB, season & episode tracking, absolute numbering support)
  - `music` (MusicBrainz artist/release-group/album, lossless/FLAC/MP3 quality tiers)
  - `book` / `audiobook` (OpenLibrary/Goodreads/Audible-compatible metadata, EPUB/AZW3/PDF/M4B/MP3)
- **Release Parser & Custom Format Scorer**:
  - Parses release titles into structured attributes (resolution, source, video codec, HDR/DV, audio codec/channels, release group, edition, language, proper/repack).
  - Supports **TRaSH Guides JSON Custom Format import** out of the box, scoring every candidate release against the item's `QualityProfile` (minimum score, upgrade-until cutoff, preferred score).
- **Atomic Importer**:
  - Hardlinks (`fs.link`) when source and destination share a filesystem (instant, zero extra disk space for seeding), falling back to atomic copy+rename across mounts.
  - Configurable naming templates per domain, old-file cleanup on upgrade, and immediate targeted scan notification to `flixer-indexer` so the item appears in Flixer within seconds.

### 4. Huntarr Automation Loop
- `pg-boss` scheduled jobs (`hunt-missing`, `hunt-upgrade`) per media domain:
  - Configurable batch size, sleep interval, API rate budget, and per-item cooldown (`lastHuntedAt`) so trackers are never hammered.
  - Searches for monitored **missing** items (released/aired and not yet on disk) and **cutoff-unmet** items (existing file is below the profile's target quality or Custom Format score).

### 5. Flixer & Flixer-Web Integration
#### [MODIFY] `flixer` (`/home/coder/projects/flixer`)
- Add `fetcherUrl` (`http://localhost:8099`, env `FLIXER_FETCHER_URL`) and `fetcherSecret` to `configSchema.ts`.
- Add `src/api/fetcher/` proxy controller (`/api/v1/fetcher/*`, admin-gated) and `fetcher` kind in `RequestServicesService` / `arrClient.ts` so approved media requests in Flixer can go directly to `flixer-fetcher`.
- Bridge `flixer-fetcher` live events (download progress, hunt status, import completion) into `WsTunnelServer` (`/api/v1/ws` `fetcher:*` channels).

#### [MODIFY] `flixer-web` (`/home/coder/projects/flixer-web`)
- Add Fetcher management views (Queue/Downloads, Movies/TV/Music/Books Monitored Library, Indexers, Quality Profiles & Custom Formats, Huntarr Status, Blocklist/History) consuming `flixer-api-client` + live WS tunnel updates.

---

## Phased Delivery Plan

1. **Phase 1 — Repository & Core Service Skeleton (`flixer-fetcher`)**:
   - Initialize `/home/coder/projects/flixer-fetcher` (`package.json`, `tsconfig.json`, `vitest.config.ts`, Ts.ED + Fastify server on `:8099`, `/healthz`, `/readyz`, HMAC/Bearer auth middleware, TypeORM DataSource + Postgres/SQLite test harness, `pg-boss` setup, OpenAPI + Orval client generation).
2. **Phase 2 — Indexer Engine & Native Download Engine**:
   - Implement Torznab/Newznab client + outbound server, Cardigann YAML/TS adapter + RSS sync, and native BitTorrent + Usenet/NZB download manager with stall/blocklist handling and unit tests.
3. **Phase 3 — Release Parser, TRaSH Scorer, Importer & Huntarr**:
   - Implement all 4 domain entities/controllers, release parser, TRaSH Custom Format scorer, atomic hardlink/move importer, `flixer-indexer` scan trigger, and Huntarr missing/upgrade scheduler.
4. **Phase 4 — `flixer` & `flixer-web` Integration**:
   - Add `flixer` proxy + `RequestServicesService` `fetcher` target + WS tunnel event bridge + `flixer-api-client` regeneration + `flixer-web` Fetcher UI.
5. **Phase 5 — Packaging & Deployment**:
   - Add `Dockerfile`, `.deb` packaging (`deploy/deb/`), systemd unit, and GitHub Actions (`ci.yml`, `dev-build.yml`, `release.yml`), and wire optional `flixer-fetcher` support into `flixer/deploy` and `flixer-updater`.

---

## Verification Plan

### Automated Tests
- **Unit & Integration (`flixer-fetcher`)**:
  ```bash
  cd /home/coder/projects/flixer-fetcher
  npm run test:lint   # tsc --noEmit + format check
  npm run test:unit   # Vitest suite (parser, TRaSH scoring, Torznab XML, Cardigann, importer hardlink, Huntarr cooldowns, API controllers)
  npm run build       # Ts.ED build + barrels
  npm run api-client:build
  ```
- **Flixer & Flixer-Web Integration**:
  ```bash
  cd /home/coder/projects/flixer && npm run test:lint && npx vitest run src/api/fetcher/ src/api/requests/
  cd /home/coder/projects/flixer-web && npx vue-tsc -b && npx vitest run --project unit
  ```

### Manual Verification
- Start `flixer-fetcher` alongside the local Flixer stack, add a test Torznab/Cardigann indexer, trigger an interactive search and a Huntarr missing-item cycle, verify native download progress streams live over `/api/v1/ws` in `flixer-web`, and confirm atomic hardlink import + automatic `flixer-indexer` scan.
