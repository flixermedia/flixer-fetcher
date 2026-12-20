FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci

COPY tsconfig*.json vite.config.ts ./
COPY src ./src
COPY definitions ./definitions
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ARG APP_VERSION=0.1.0
ENV NODE_ENV=production
ENV PORT=8099
ENV APP_VERSION=${APP_VERSION}

RUN groupadd --system flixer && useradd --system --gid flixer --home-dir /var/lib/flixer-fetcher --create-home flixer \
    && mkdir -p /data/downloads /data/staging \
    && chown -R flixer:flixer /data /var/lib/flixer-fetcher

COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/definitions ./definitions
COPY --from=build /app/package.json ./package.json

USER flixer
EXPOSE 8099 6881/tcp 6881/udp
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8099/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
