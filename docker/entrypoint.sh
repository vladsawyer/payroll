#!/bin/sh
set -e

# Apply database migrations before the server starts. drizzle-kit migrate is
# idempotent — it tracks applied migrations and is safe to run on every boot.
echo "⏳ Applying database migrations..."
cd /app/packages/database
bun run db:migrate

echo "🚀 Starting API + frontend on port ${PORT:-8000}..."
cd /app/apps/api
exec bun index.ts
