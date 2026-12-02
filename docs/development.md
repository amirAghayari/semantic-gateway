# Development Guide

This guide covers a local development setup for Semantic Gateway. For production deployment, secrets, and service configuration, see the [README](../README.md).

## Prerequisites

- Node.js 24.11 or newer in the Node 24 release line (`.nvmrc` contains `24`).
- npm 10 or newer.
- Docker Engine/Desktop with Compose v2.
- An API key for the provider selected by `LLM_PROVIDER` when exercising Gateway completion/embedding requests.

## Configure the environment

Install dependencies and create a local environment file:

```bash
npm ci
cp .env.example .env
```

On PowerShell, use `Copy-Item .env.example .env` instead of `cp`.

Set at least these values in `.env` before starting the application:

- `AUTH_ACCESS_TOKEN_SECRET`: at least 32 random bytes.
- `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hexadecimal characters.
- The selected provider's key: `OPENAI_API_KEY` or `OPENROUTER_API_KEY`.

Generate compatible secrets with Node.js:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep `.env` local. It is ignored by Git; never put production credentials in it or commit them. See `.env.example` and the README environment reference for the full setting list.

## Run with Docker Compose

The full development stack builds the API and starts PostgreSQL, Redis, and Mailpit:

```bash
docker compose up --build
```

The API is available at `http://localhost:3101`, PostgreSQL at host port `5433`, Redis at `6379`, and Mailpit's web UI at `http://localhost:8025`. Compose runs Prisma client generation and migrations before starting the API in watch mode.

For verification/password-reset email during local development, set the following in `.env` and restart Compose:

```dotenv
SMTP_HOST=mailpit
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_FROM=semantic-gateway@example.test
```

Open Mailpit at `http://localhost:8025` to inspect captured messages. These values are local-only; use a real SMTP service outside development.

Stop the stack with `Ctrl+C`. To stop and remove the containers while retaining named database/Redis volumes, run `docker compose down`. To remove persisted local data too, use `docker compose down -v` (this deletes the local PostgreSQL and Redis volumes).

## Run the API on the host

Start PostgreSQL and Redis in Docker, then run the API process on your machine:

```bash
docker compose up postgres redis -d
npm ci
npm run db:generate
npm run db:deploy
npm run start:dev
```

The sample `DATABASE_URL` uses `localhost:5433`, the host port published by Compose. The API process uses `localhost:6379` for Redis. If using Mailpit from the host, start it with `docker compose up mailpit -d` and set `SMTP_HOST=localhost` (not the Compose-only hostname `mailpit`).

The API listens at `http://localhost:3000` when run directly (`PORT` defaults to `3000`). Set `PORT` to change the host process port. `API_HOST_PORT` affects only the Compose-published API port.

## Prisma workflow

Generate the client after schema changes:

```bash
npm run db:generate
```

Create a migration during development against the configured database:

```bash
npm run db:migrate -- --name describe_change
```

Apply already-created migrations to a database:

```bash
npm run db:deploy
```

Do not edit migrations that have already been applied in shared environments. Add a new migration for follow-up schema changes. The current semantic embedding column is 1536 dimensions; changing to an embedding model with a different vector size requires a migration and a re-embedding plan.

Prisma 7 loads `DATABASE_URL` through `prisma.config.ts`; copy `.env.example` to `.env` before running Prisma CLI commands that load this configuration. The PostgreSQL container enables pgvector during its first initialization. If you change the Compose initialization SQL, existing named volumes do not rerun it automatically.

## Quality checks

Run the same checks as CI before opening a pull request:

```bash
npm run verify
```

This runs typecheck, Prettier check, Jest, and the NestJS production build. The test scripts generate the Prisma client first. CI separately deploys migrations against PostgreSQL with pgvector.

Useful individual commands:

```bash
npm run typecheck
npm run format:check
npm test
npm run build
```

## API tools and local checks

- Swagger UI: `http://localhost:3101/docs` in the Compose setup (unless disabled).
- Liveness: `http://localhost:3101/api/health/live`.
- Readiness: `http://localhost:3101/api/health/ready`.
- Metrics: `http://localhost:3101/api/metrics` (configure a bearer token for production).
- Mailpit: `http://localhost:8025`.

Gateway requests require an active API key in the `x-api-key` header. For ordinary development, register an account, verify it through Mailpit, then create a workspace key through the authenticated workspace API. See the README for API routes, API key handling, cache behavior, and manual bootstrap details.

## Troubleshooting

- **Prisma cannot find `DATABASE_URL`:** ensure `.env` exists in the repository root before running Prisma commands.
- **PostgreSQL connection refused on host:** use port `5433` from the host; use `postgres:5432` only from another Compose container.
- **API cannot connect to Redis from the host:** use `redis://localhost:6379`; Compose uses `redis://redis:6379` internally.
- **pgvector or migrations fail on an existing volume:** initialization SQL runs only when PostgreSQL creates a fresh data directory. Inspect the migration state and extension before deciding whether to reset local data; removing volumes is destructive.
- **Email is not delivered locally:** configure the SMTP values above and inspect Mailpit. Mailpit captures mail; it does not send it to real recipients.
- **Provider requests fail:** verify `LLM_PROVIDER`, its corresponding API key, model availability, and provider timeout settings.
