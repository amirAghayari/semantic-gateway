# Semantic Gateway

NestJS backend for an LLM gateway with PostgreSQL + pgvector, Redis, and Prisma.

## Requirements

- Node.js 24 LTS (see `.nvmrc`)
- Docker Desktop / Docker Engine with Compose v2

## Run with Docker

```bash
Copy-Item .env.example .env # PowerShell; use cp on macOS/Linux
docker compose up --build
```

The API is at `http://localhost:3000/api/health`. PostgreSQL is exposed on 5432 and Redis on 6379. The local database credentials in `.env.example` are for development only.

## Gateway keys and cache isolation

`POST /api/gateway/query` requires an active API key in the `x-api-key` header. The database stores only the SHA-256 hash of each key. For manual bootstrap/debugging only, create a random key and its hash with:

```bash
node -e "const {randomBytes,randomUUID,createHash}=require('node:crypto'); const key=randomBytes(32).toString('base64url'); console.log(JSON.stringify({id:randomUUID(),key,keyHash:createHash('sha256').update(key).digest('hex')},null,2))"
```

Save the returned `key` securely; it cannot be recovered from the database. Insert the returned `id` and `keyHash` into `api_keys` (set `tenant_id` for tenant-scoped keys). For example:

```sql
INSERT INTO api_keys (id, key_hash, name, is_active, created_at)
VALUES ('<id>', '<keyHash>', 'local development', TRUE, NOW());
```

For normal use, create keys through the authenticated workspace API instead of inserting them manually. `POST /api/tenants/:tenantId/api-keys` returns the secret once; `GET` lists key metadata and `DELETE /api/tenants/:tenantId/api-keys/:keyId` revokes a key. Only workspace owners and admins can manage keys.

Cache isolation is controlled by `CACHE_SCOPE`:

- `private` (default): a cache entry is visible only to the API key that created it.
- `tenant`: keys assigned to the same `tenant_id` share entries; keys without a tenant are rejected.
- `global`: all API keys share entries. Enable this only when responses are safe to share.

Raw prompts are not stored by default (`STORE_PROMPTS=false`). If enabled, stored prompts in both cache records and request logs are redacted after `PROMPT_RETENTION_DAYS`. Cache entries (including generated responses) are removed after `CACHE_RETENTION_DAYS`, and request logs are deleted after `REQUEST_LOG_RETENTION_DAYS`. The cleanup runs at startup and once a day. Prompts are still sent to the configured LLM provider to process the request.

Gateway traffic is limited per API key by `GATEWAY_REQUEST_LIMIT` within `GATEWAY_REQUEST_WINDOW_SECONDS` (defaults: 60 requests per 60 seconds) and `GATEWAY_MAX_CONCURRENT_REQUESTS` (default: 5). Redis provides distributed enforcement and request coalescing for identical prompts within the same cache context. Production fails closed if Redis-backed rate limiting or concurrency control is unavailable. The fixed-window request limit is not a monetary budget; request logs record token usage where the provider supplies it, but dollar-cost metering and billing are not implemented.

Each semantic cache lookup is isolated by a fingerprinted `CacheContext`: cache scope, embedding model, completion model, the SHA-256 version of the effective system prompt, and generation parameters (`COMPLETION_TEMPERATURE`, `COMPLETION_TOP_P`). Changing any of these creates a distinct cache namespace. Add any future response-affecting provider option to this context and to the actual provider request together.

Example request:

```bash
curl http://localhost:3000/api/gateway/query \
  -H 'content-type: application/json' \
  -H 'x-api-key: <your-key>' \
  -d '{"prompt":"Hello"}'
```

## Cache-miss concurrency

The Redis coordinator builds a lock key from the normalized prompt and full `CacheContext` fingerprint. After acquiring a distributed lock, it rechecks the hot cache and then the scoped semantic cache before calling the completion provider; the lock is released in `finally`.

Different prompts can still create similar cache entries concurrently. Semantic similarity is not a safe unique key because threshold similarity is not transitive; exact-request database deduplication is not currently enforced.

## Authentication and API surface

- `POST /api/auth/register`, `POST /api/auth/verify-email`, and `POST /api/auth/resend-verification` manage account registration and email verification.
- `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, and `GET /api/auth/me` manage refresh-cookie sessions and access tokens.
- `POST /api/auth/password-reset/request` and `POST /api/auth/password-reset/confirm` handle password recovery.
- `GET /api/tenants/:tenantId/api-keys`, `POST /api/tenants/:tenantId/api-keys`, and `DELETE /api/tenants/:tenantId/api-keys/:keyId` manage workspace keys.
- `POST /api/gateway/query` embeds the prompt, checks the scoped semantic cache, and calls the configured provider on a miss.

All API routes use the standard success/error envelope. Swagger is available at `/docs`. `/api/health/live` checks that the process is responding; `/api/health/ready` checks PostgreSQL and, in production, Redis. The legacy `/api/health` endpoint remains a liveness response. `/api/metrics` exports Prometheus-format request duration, outcome, and token-usage counters; set `METRICS_TOKEN` (at least 32 bytes) in production and scrape each application instance.

## Production backend checklist

Before deploying the backend:

1. Set `NODE_ENV=production`, `DATABASE_URL`, `REDIS_URL`, `AUTH_ACCESS_TOKEN_SECRET` (at least 32 bytes), a valid HTTPS `APP_URL`, the selected provider credential, and working `SMTP_HOST`/`SMTP_FROM` settings.
2. Set `CORS_ORIGINS` to a comma-separated list of exact HTTPS frontend origins and `METRICS_TOKEN` to a random secret of at least 32 bytes. Set `SMTP_PORT`, `SMTP_SECURE`, and SMTP authentication consistently with the mail provider. Do not commit secret values.
3. Apply the checked-in database migrations with `npm run db:deploy`; confirm pgvector is available to the PostgreSQL role and test a backup restore.
4. Configure HTTPS termination, access to `/docs` as appropriate, and alerts for readiness failures and provider errors. Helmet security headers are enabled by the application; Swagger's inline UI is excluded from CSP enforcement.
5. Scrape `/api/metrics` on every instance and configure alerts in your monitoring system. `request_logs` retains per-request token usage for database analysis. There is no built-in dollar-cost calculation, billing, monetary alerting, or cross-instance metrics aggregation.
6. Run `npm test` and `npm run build`; CI runs both on pushes and pull requests.

The `npm run start:prod` command runs the built application. Production readiness reports unavailable required dependencies with HTTP 503; liveness remains independent of PostgreSQL and Redis.

## Run the API on the host

```bash
npm install
npm run db:generate
npm run start:dev
```

Start the database services first with `docker compose up postgres redis -d`. Copy `.env.example` to `.env` before running commands that load Prisma config.

## Prisma and pgvector

Prisma ORM 7 uses the PostgreSQL driver adapter and `prisma.config.ts`. To create the initial migration:

```bash
npm run db:generate
npm run db:migrate -- --name init
```

The PostgreSQL image enables the `vector` extension at first initialization. To use vector columns or vector operators, add the corresponding SQL migration because Prisma does not model every pgvector feature natively.
