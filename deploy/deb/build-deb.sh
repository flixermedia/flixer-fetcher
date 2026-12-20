#!/usr/bin/env bash
# Builds flixer-fetcher_<version>_<arch>.deb bundling Node.js, compiled dist/, definitions/, and production node_modules.
# Usage: ./deploy/deb/build-deb.sh <version> <amd64|arm64> [output_dir]
set -euo pipefail

VERSION="${1:?Usage: $0 <version> <amd64|arm64> [output_dir]}"
ARCH="${2:?Usage: $0 <version> <amd64|arm64> [output_dir]}"
OUT_DIR="${3:-dist-deb}"
NODE_VERSION="${NODE_VERSION:-24.13.0}"

case "$ARCH" in
    amd64) NODE_ARCH="x64" ;;
    arm64) NODE_ARCH="arm64" ;;
    *) echo "Unsupported arch: $ARCH" >&2; exit 1 ;;
esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

PKG_DIR="$STAGE/flixer-fetcher_${VERSION}_${ARCH}"
mkdir -p \
    "$PKG_DIR/DEBIAN" \
    "$PKG_DIR/opt/flixer/fetcher" \
    "$PKG_DIR/opt/flixer/fetcher-node" \
    "$PKG_DIR/lib/systemd/system"

NODE_TAR="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TAR}" -o "$STAGE/node.tar.xz"
tar -xJf "$STAGE/node.tar.xz" -C "$PKG_DIR/opt/flixer/fetcher-node" --strip-components=1

cp -a "$ROOT/dist" "$PKG_DIR/opt/flixer/fetcher/dist"
cp -a "$ROOT/node_modules" "$PKG_DIR/opt/flixer/fetcher/node_modules"
cp -a "$ROOT/definitions" "$PKG_DIR/opt/flixer/fetcher/definitions"
cp "$ROOT/package.json" "$PKG_DIR/opt/flixer/fetcher/"

cat <<EOF >"$PKG_DIR/lib/systemd/system/flixer-fetcher.service"
[Unit]
Description=Flixer Fetcher Automation & Download Service
After=network.target postgresql.service flixer-secrets.service
Wants=flixer-secrets.service

[Service]
Type=simple
User=flixer
Group=flixer
WorkingDirectory=/opt/flixer/fetcher
Environment=PORT=8099
Environment=NODE_ENV=production
Environment=APP_VERSION=${VERSION}
Environment=DOWNLOAD_DIR=/var/lib/flixer/fetcher/downloads
Environment=STAGING_DIR=/var/lib/flixer/fetcher/staging
Environment=FLIXER_URL=http://127.0.0.1:8081
Environment=INDEXER_URL=http://127.0.0.1:8092
Environment=FLIXER_INTERNAL_TOKEN_FILE=/run/flixer-secrets/app-secret
EnvironmentFile=-/etc/flixer/flixer.env
ExecStart=/opt/flixer/fetcher-node/bin/node /opt/flixer/fetcher/dist/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

cat <<EOF >"$PKG_DIR/DEBIAN/control"
Package: flixer-fetcher
Version: ${VERSION}
Section: admin
Priority: optional
Architecture: ${ARCH}
Maintainer: Flixer Media <hello@flixer.dev>
Depends: ca-certificates
Description: Unified media fetcher, indexer, Huntarr, and download service for Flixer
EOF

cat <<'EOF' >"$PKG_DIR/DEBIAN/postinst"
#!/bin/sh
set -e
if ! getent group flixer >/dev/null 2>&1; then groupadd --system flixer; fi
if ! getent passwd flixer >/dev/null 2>&1; then useradd --system --gid flixer --home-dir /var/lib/flixer --shell /usr/sbin/nologin flixer; fi
mkdir -p /var/lib/flixer/fetcher/downloads /var/lib/flixer/fetcher/staging
chown -R flixer:flixer /var/lib/flixer/fetcher
systemctl daemon-reload || true
EOF
chmod 0755 "$PKG_DIR/DEBIAN/postinst"

mkdir -p "$OUT_DIR"
dpkg-deb --build --root-owner-group "$PKG_DIR" "$OUT_DIR/flixer-fetcher_${VERSION}_${ARCH}.deb"
