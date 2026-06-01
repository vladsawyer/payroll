# Payroll

Full-stack payroll application built as a Turborepo monorepo: a React web client, a Hono API server, and shared packages, with type safety end to end.

## 🐳 Run with Docker (one command)

Spin up the entire stack — PostgreSQL + the API serving the built frontend — with a single command. No local Bun, Node, or Postgres required.

```bash
docker compose up --build
```

Then open **http://localhost:8000**. The Bun server serves both the API (`/api`) and the React frontend from the same origin, so there are no CORS or proxy concerns.

What happens on `up`:
- Postgres starts and the app waits until it's healthy.
- Database migrations are applied automatically (`drizzle-kit migrate`).
- The server boots on port `8000`; database data persists in the `postgres_data` volume.

It runs with **zero configuration** thanks to sensible defaults. To customize secrets (do this for any real deployment), copy the example env file:

```bash
cp .env.docker.example .env
# Set BETTER_AUTH_SECRET (openssl rand -base64 32), and RESEND_API_KEY if you want email
```

Common commands:

```bash
docker compose up -d --build   # start in the background
docker compose logs -f app     # follow app logs
docker compose down            # stop (keeps the database volume)
docker compose down -v         # stop and wipe the database
```

> Email (Resend) is optional — the app boots fine without `RESEND_API_KEY`. A clear error is only raised if an email is actually sent while unconfigured.

## ✨ Features

- 🚀 **Modern stack**: React 19, Hono, TypeScript, and Bun
- 🏗️ **Monorepo**: Turborepo for efficient builds and caching
- 🔐 **Authentication**: Better Auth with email/password
- 🎨 **UI components**: shadcn/ui with Tailwind CSS and dark mode
- 📱 **Responsive**: Mobile-first design with modern UX patterns
- 🗄️ **Database**: Drizzle ORM with PostgreSQL and migrations
- 🤖 **AI ready**: Optional OpenAI integration
- 📧 **Email**: Optional Resend integration for transactional emails
- 🔧 **Developer experience**: Biome linting, pre-commit hooks, and type safety

## Structure

```
payroll/
├── apps/
│   ├── web/                 # React web application
│   └── api/                 # Hono API server
├── packages/
│   ├── database/            # Database schema and migrations
│   ├── shared/              # Shared types and utilities
│   └── config/              # Environment configuration
├── turbo.json               # Turborepo configuration
└── package.json             # Root package.json
```

## Getting Started (local development)

### Prerequisites

- [Bun](https://bun.sh) 1.0+
- A PostgreSQL database (or use the Docker setup above)

### Installation

```bash
# Install dependencies
bun install

# Set up environment variables for the API
cp apps/api/.env.example apps/api/.env
# Edit apps/api/.env: set DATABASE_URL, BETTER_AUTH_URL, BETTER_AUTH_SECRET
```

Generate an auth secret with:

```bash
openssl rand -base64 32
```

### Database

```bash
# Generate migrations from the schema
bun run db:generate

# Apply migrations
bun run db:migrate

# Or push schema changes directly (dev only)
bun run db:push
```

### Development

```bash
# Start all apps in development mode
bun run dev

# Start a specific app
bun run dev --filter=@payrollinc/web
bun run dev --filter=@payrollinc/api

# Build all apps
bun run build

# Run linting
bun run lint

# Type checking
bun run type-check
```

In development the web client runs on http://localhost:5173 and proxies `/api` to the API on http://localhost:3000.

## Apps

### Web App (`apps/web`)
- React 19 with Vite for fast development
- TanStack Router for type-safe routing
- Tailwind CSS for utility-first styling
- Radix UI components for accessibility
- Better Auth for authentication
- shadcn/ui component library
- Dark/light theme support

### API (`apps/api`)
- Hono framework for high-performance APIs
- Better Auth for secure authentication
- Drizzle ORM with PostgreSQL
- AI integration with OpenAI (optional)
- Email functionality with Resend (optional)
- Type-safe API routes
- Serves the built web frontend in production (single-origin)

## Packages

### Database (`packages/database`)
- Drizzle schema definitions
- Database migrations
- Connection utilities

### Shared (`packages/shared`)
- TypeScript types
- Zod validation schemas
- Shared utilities

### Config (`packages/config`)
- Environment variable validation
- Configuration utilities

## Scripts

- `bun run dev` - Start all apps in development mode
- `bun run build` - Build all apps for production
- `bun run lint` - Lint all packages with Biome
- `bun run lint:fix` - Fix linting issues automatically
- `bun run format` - Format code with Biome
- `bun run type-check` - Type check all packages
- `bun run clean` - Clean all build artifacts

## Tech Stack

- **Monorepo**: Turborepo for fast, cached builds
- **Runtime**: Bun for lightning-fast package management
- **Frontend**: React 19, Vite, TanStack Router, Tailwind CSS, shadcn/ui
- **Backend**: Hono, Better Auth
- **Database**: PostgreSQL, Drizzle ORM
- **AI**: OpenAI SDK (optional)
- **Email**: Resend (optional)
- **Type Safety**: TypeScript, Zod
- **Linting**: Biome for fast linting and formatting
- **Git Hooks**: Husky for pre-commit formatting

## Configuration

- **Environment variables**: API config lives in `apps/api/.env` (see `apps/api/.env.example`). For Docker, use `.env.docker.example`.
- **Authentication**: Configure Better Auth providers in `apps/api/lib/auth.ts`.
- **Optional services**: Set `OPENAI_API_KEY` for AI features and `RESEND_API_KEY` for transactional emails.

## Deployment

The project ships with deployment configuration for:
- **Docker**: Multi-stage `Dockerfile` and `docker-compose.yml` for production builds
- **Coolify**: Ready-to-deploy with `nixpacks.toml`
- **Self-hosting**: Optimized for VPS deployment

In production a single Bun process serves both the API and the built React frontend on port `8000`.
