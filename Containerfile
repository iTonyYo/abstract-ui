# syntax=docker/dockerfile:1

# Shared rootless runtime base serving precompressed assets from RAM
FROM docker.io/oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS runtime-base

LABEL org.opencontainers.image.title="abstract-ui" \
      org.opencontainers.image.description="Abstract UI (气泡世界) Storybook static showcase" \
      org.opencontainers.image.source="https://github.com/iTonyYo/abstract-ui" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

COPY --chown=bun:bun scripts/serve.ts ./scripts/serve.ts

USER bun

EXPOSE 8080

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["bun", "run", "scripts/serve.ts", "--healthcheck"]

ENTRYPOINT ["bun", "run", "scripts/serve.ts"]

# Fast target for local-build + rsync deployments (`--target prebuilt`)
FROM runtime-base AS prebuilt
COPY --chown=bun:bun dist ./dist

# Standalone builder stage (only executed when building the default `runtime` target)
FROM docker.io/oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS builder

WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
COPY packages ./packages
RUN bun install --frozen-lockfile

COPY tsconfig.json vite.config.ts ./
COPY .storybook ./.storybook
COPY public ./public
COPY site ./site
COPY scripts ./scripts
COPY src ./src

ENV CI=true
ENV STORYBOOK_DISABLE_TELEMETRY=1

RUN bun run build

# Default standalone runtime target (`podman build .` / `podman compose up --build`)
FROM runtime-base AS runtime
COPY --from=builder --chown=bun:bun /app/dist ./dist
