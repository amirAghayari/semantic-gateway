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

The API is at `http://localhost:3101/api/health` by default. Set `API_HOST_PORT` in `.env` to change the host port. PostgreSQL is exposed on 5433 and Redis on 6379. The local database credentials in `.env.example` are for development only.

Before the first start, fill in `AUTH_ACCESS_TOKEN_SECRET` (at least 32 random bytes), `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (32 random bytes encoded as 64 hexadecimal characters), and the API key for the selected `LLM_PROVIDER` (`OPENAI_API_KEY` or `OPENROUTER_API_KEY`). A suitable secret can be generated with:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### User-owned provider credentials (BYOK)

Users can connect their own OpenAI or OpenRouter API keys through the authenticated provider-credentials endpoints:

- `PUT /api/me/provider-credentials/:provider` with `{"apiKey":"..."}` validates and stores the key encrypted for the current user.
- `GET /api/me/provider-credentials/:provider/models` lists models available to that key.
- `PATCH /api/me/provider-credentials/:provider/default-model` with `{"model":"..."}` sets the provider's default model.
- `GET /api/me/provider-credentials` lists connected providers and masked key hints; `DELETE /api/me/provider-credentials/:provider` disconnects one.

Workspace-owned credentials are managed by workspace owners and admins at the same paths under `/api/tenants/:tenantId/provider-credentials`. For a Gateway request that selects a provider, the system first checks the workspace credential. If none is connected, it uses the personal credential of the user who created the Gateway API key. This fallback uses that user's provider account and billing, so workspace usage can incur charges on a member's personal provider account. Connect a workspace-owned credential when usage should use the workspace's provider account. Workspace credentials are available to every API key in that workspace and remain usable after the member who connected them leaves.

The secret is encrypted with AES-256-GCM using `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`; keep this key in a secret manager and back it up securely. Losing or rotating it without re-encrypting stored credentials makes those credentials unavailable. Gateway requests may include `provider` and optionally `model`, for example `{"prompt":"Hello","provider":"openrouter","model":"anthropic/claude-sonnet-4.6"}`. If only `provider` is sent, its saved default model is used. Personal credentials are only used for API keys created by the same account; workspace credentials are available to every API key in that workspace. Requests without a provider continue using the server-configured default. Embeddings continue using the server-configured provider and embedding model; user-owned credentials are used for completion requests.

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

Cache isolation is controlled per API key, with `CACHE_SCOPE` providing the default for newly created keys (`POST /api/tenants/:tenantId/api-keys` can override it):

- `private` (default): a cache entry is visible only to the API key that created it.
- `tenant`: keys assigned to the same `tenant_id` share entries; keys without a tenant are rejected.
- `global`: all API keys share entries. This is disabled by default because one workspace could otherwise seed responses served to every other workspace. Set `ALLOW_GLOBAL_CACHE_SCOPE=true` to enable it; otherwise global keys are rejected at creation and existing global keys are downgraded to private.

The default is stored on each key at creation time, so changing `CACHE_SCOPE` later does not widen the scope of existing keys.

Raw prompts are not stored by default (`STORE_PROMPTS=false`). A SHA-256 `prompt_hash` is always stored so debugging and exact-request analysis remain possible without retaining prompt text. If prompts are enabled, stored prompts in both cache records and request logs are redacted after `PROMPT_RETENTION_DAYS`. Cache entries (including generated responses) are removed after `CACHE_RETENTION_DAYS`, and request logs are deleted after `REQUEST_LOG_RETENTION_DAYS`. Cleanup runs at startup and once a day; a PostgreSQL advisory transaction lock ensures only one application instance performs a cleanup at a time. Prompts are still sent to the configured LLM provider to process the request. Note that cached responses can echo prompt content even with `STORE_PROMPTS=false`; cache entries are scoped per key/tenant and expire with `CACHE_RETENTION_DAYS`.

Gateway traffic is limited per API key by `GATEWAY_REQUEST_LIMIT` within `GATEWAY_REQUEST_WINDOW_SECONDS` (defaults: 60 requests per 60 seconds) and `GATEWAY_MAX_CONCURRENT_REQUESTS` (default: 5). Redis provides distributed enforcement and request coalescing for identical prompts within the same cache context. In production, rate limiting and concurrency are mandatory: if Redis is unavailable for either check, the request is rejected with `503 Service Unavailable`; configured limits are never bypassed. In non-production environments only, those checks fall back to process-local in-memory counters. This fallback is limited to one process, is lost on restart, and does not coordinate across replicas. Request coalescing may be skipped outside production when Redis is unavailable. Limit-exceeded requests return `429` with `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` headers. The fixed-window request limit is not a monetary budget; request logs record token usage and an estimated `cost_usd` where provider usage is available (`cost_usd` is `NULL`, not zero, when the deployment has no price for the selected model), but billing is not implemented.

API key metadata is cached in Redis for `API_KEY_CACHE_TTL_SECONDS` (default: 30) to keep authentication off the database hot path. Revoking a key invalidates the cache immediately. The key's `last_used_at` is updated when the metadata cache is refreshed.

Each semantic cache lookup is isolated by a fingerprinted `CacheContext`: cache scope, embedding model, completion provider, credential identity, and model, the SHA-256 version of the effective system prompt, and generation parameters (`COMPLETION_TEMPERATURE`, `COMPLETION_TOP_P`, `COMPLETION_MAX_TOKENS`). Changing any of these creates a distinct cache namespace. Add any future response-affecting provider option to this context and to the actual provider request together.

Response and embedding caches are optional optimizations. Redis read failures are logged and treated as cache misses; write failures are logged and do not fail an otherwise successful Gateway response or embedding generation. Embedding vectors are cached for `EMBEDDING_CACHE_TTL_SECONDS` (default: 86400) under the embedding model and prompt hash. Responses whose provider `finish_reason` is `length` or `content_filter` (and empty responses) are returned but never written to either cache, so truncated or filtered output cannot be served to other requests. Redis hot-cache entries use `HOT_CACHE_TTL_SECONDS` (default: 3600). Exact prompt repeats are served from a `prompt_hash` lookup before the vector scan.

Example request:

```bash
curl http://localhost:3101/api/gateway/query \
  -H 'content-type: application/json' \
  -H 'x-api-key: <your-key>' \
  -d '{"prompt":"Hello"}'
```

## Cache-miss concurrency

The Redis coordinator builds a lock key from the normalized prompt and full `CacheContext` fingerprint. After acquiring a distributed lock, it rechecks the hot cache and then the scoped semantic cache before calling the completion provider; the lock is released in `finally`. If the lock holder fails, waiters see a short-lived failure marker and fail fast instead of retrying the same provider call one by one.

Different prompts can still create similar cache entries concurrently. Semantic similarity is not a safe unique key because threshold similarity is not transitive; exact-request database deduplication is not currently enforced.

## Authentication and API surface

- `POST /api/auth/register`, `POST /api/auth/verify-email`, and `POST /api/auth/resend-verification` manage account registration and email verification.
- `GET /api/auth/verify-email?token=...` is the browser-friendly link embedded in verification emails. It renders a small HTML result page.
- `GET /api/auth/password-reset/confirm?token=...` renders a password reset form, and `POST /api/auth/password-reset/confirm-form` handles that form. Set `FRONTEND_URL` to redirect email links to a dedicated frontend instead.
- `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, and `GET /api/auth/me` manage refresh-cookie sessions and access tokens. Access tokens are short-lived (`15` minutes) and refresh cookies are rotated with reuse detection. A refresh token that was rotated less than 15 seconds ago can still mint one replacement, so two tabs refreshing at the same time do not log the session out; reuse outside that window revokes the whole token family. Active refresh sessions are capped by `AUTH_MAX_ACTIVE_SESSIONS` (oldest are revoked). `refresh` and `logout` reject browser requests whose `Origin` is not in `CORS_ORIGINS`/`APP_URL`, mitigating CSRF when `COOKIE_SAME_SITE=none`. Access tokens are stateless and remain valid until they expire, even after logout; only refresh sessions are revoked immediately.
- `POST /api/auth/password-reset/request` and `POST /api/auth/password-reset/confirm` handle JSON password recovery.
- `GET /api/tenants/:tenantId/api-keys` (optional `?limit=`, max 200), `POST /api/tenants/:tenantId/api-keys`, and `DELETE /api/tenants/:tenantId/api-keys/:keyId` manage workspace keys.
- `POST /api/gateway/query` embeds the prompt, checks the scoped semantic cache, and calls the request-selected provider (or configured default) on a miss.

All API routes use the standard success/error envelope. Swagger is available at `/docs`; set `SWAGGER_ENABLED=false` to disable it in production. `/api/health/live` checks that the process is responding; `/api/health/ready` checks PostgreSQL and, in production, Redis. The legacy `/api/health` endpoint remains a liveness response. `/api/metrics` exports Prometheus-format request duration, outcome, and token-usage counters; set `METRICS_TOKEN` (at least 32 bytes) in production and scrape each application instance.

Set `TRUST_PROXY` to the number of reverse-proxy hops in front of the API (usually `1`). Without it, authentication rate limiting sees the proxy address instead of the real client IP. `COOKIE_SAME_SITE` defaults to `strict`; use `none` only when the frontend and API are on different sites and both are served over HTTPS.

## Production backend checklist

Before deploying the backend:

1. Set `NODE_ENV=production`, `DATABASE_URL`, `REDIS_URL`, `AUTH_ACCESS_TOKEN_SECRET` (at least 32 bytes), `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (64 hex characters), a valid HTTPS `APP_URL`, `API_PUBLIC_URL`, the selected provider credential, and working `SMTP_HOST`/`SMTP_FROM` settings.
2. Set `CORS_ORIGINS` to a comma-separated list of exact HTTPS frontend origins, `METRICS_TOKEN` to a random secret of at least 32 bytes, `TRUST_PROXY` to the number of proxy hops, and `SWAGGER_ENABLED=false` unless `/docs` is protected. Set `SMTP_PORT`, `SMTP_SECURE`, and SMTP authentication consistently with the mail provider. Do not commit secret values.
3. Apply the checked-in database migrations with `npm run db:deploy`; confirm pgvector is available to the PostgreSQL role and test a backup restore. The embedding column is fixed at 1536 dimensions; changing embedding models with a different dimension requires a migration and re-embedding plan.
4. Configure HTTPS termination, access to `/docs` as appropriate, and alerts for readiness failures and provider errors. Helmet security headers are enabled by the application; Swagger's inline UI is excluded from CSP enforcement.
5. Scrape `/api/metrics` on every instance and configure alerts in your monitoring system. `request_logs` retains tenant/key, provider, cache ID, token usage, finish reason, and an estimated `cost_usd` for database analysis. Billing, monetary alerting, and cross-instance metrics aggregation are not implemented.
6. Run `npm run typecheck`, `npm run format:check`, `npm test`, and `npm run build`; CI runs all of them on pushes and pull requests.

The `npm run start:prod` command runs the built application. Production readiness reports unavailable required dependencies with HTTP 503; liveness remains independent of PostgreSQL and Redis.

## Run the API on the host

```bash
npm install
npm run db:generate
npm run start:dev
```

Start the database services first with `docker compose up postgres redis -d`. Copy `.env.example` to `.env` before running commands that load Prisma config, then set `AUTH_ACCESS_TOKEN_SECRET`, `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, and the provider API key. The sample database URL uses port `5433` because that is the host port published by Docker Compose; inside Compose, the API uses `postgres:5432`.

## Prisma and pgvector

Prisma ORM 7 uses the PostgreSQL driver adapter and `prisma.config.ts`. The repository already contains the initial and incremental migrations:

```bash
npm run db:generate
npm run db:deploy
```

To create a new migration during development, use `npm run db:migrate -- --name <name>`. The PostgreSQL image enables the `vector` extension at first initialization. The `semantic_cache.embedding` column is declared as `vector(1536)` and indexed with HNSW; pgvector requires a fixed dimension for a direct index. If you switch to a model with a different embedding size, add a migration that alters the column and re-embeds cached data.

Semantic-cache lookups use a materialized, scope-filtered query instead of relying on HNSW post-filtering. Approximate indexes apply filters after the index scan, which can miss a valid match when the tenant/key/context filter is selective. Keep the composite cache-context index when changing this query.

If an earlier deployment failed while creating the dimensionless HNSW index, mark that migration as rolled back and redeploy:

```bash
npx prisma migrate resolve --rolled-back 20261101090000_semantic_cache_embedding_hnsw
npm run db:deploy
```
