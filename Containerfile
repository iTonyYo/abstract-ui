# syntax=docker/dockerfile:1

# ==============================================================================
# Stage 1: Build static Storybook bundle with Bun (glibc slim for native tools)
# ==============================================================================
FROM docker.io/oven/bun:1.4.5-slim AS builder

WORKDIR /app

# Install exact locked dependencies first for optimal layer caching
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile

# Copy build configuration and source files
COPY tsconfig.json vite.config.ts ./
COPY .storybook ./.storybook
COPY public ./public
COPY src ./src

ENV CI=true
ENV STORYBOOK_DISABLE_TELEMETRY=1

RUN bun run build

# ==============================================================================
# Stage 2: Minimal rootless runtime image serving storybook-static via Bun
# ==============================================================================
FROM docker.io/oven/bun:1.4.5-alpine AS runtime

LABEL org.opencontainers.image.title="abstract-ui" \
      org.opencontainers.image.description="Abstract UI (气泡世界) Storybook static showcase" \
      org.opencontainers.image.source="https://github.com/iTonyYo/abstract-ui" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

COPY --from=builder --chown=bun:bun /app/storybook-static ./storybook-static
COPY --chown=bun:bun scripts/serve.ts ./scripts/serve.ts

USER bun

EXPOSE 8080

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT ?? 8080) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

ENTRYPOINT ["bun", "run", "scripts/serve.ts"]
