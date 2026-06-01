# syntax=docker/dockerfile:1

# ─────────────────────────────────────────────────────────────────────────────
# Production image for the payroll monorepo.
#
# Mirrors the nixpacks production model: the Bun API server (apps/api) serves
# both the JSON API under /api and the built React frontend from /app/_static,
# so a single container exposes the whole app on one port (8000).
# ─────────────────────────────────────────────────────────────────────────────

FROM oven/bun:1.3 AS base
WORKDIR /app

# ── 1. Install dependencies (cached on manifest changes only) ────────────────
FROM base AS deps
COPY package.json bun.lock ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/config/package.json ./packages/config/
COPY packages/database/package.json ./packages/database/
COPY packages/shared/package.json ./packages/shared/
RUN bun install --frozen-lockfile

# ── 2. Build the frontend and copy it to the static dir the API serves ───────
FROM deps AS build
COPY . .
RUN bun run build --filter=@payrollinc/web \
    && mkdir -p /app/_static \
    && cp -r apps/web/dist/* /app/_static/

# ── 3. Runtime ───────────────────────────────────────────────────────────────
FROM build AS runtime
ENV NODE_ENV=production \
    PORT=8000

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
