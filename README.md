# Semantic Gateway

**A multi-tenant LLM gateway with semantic caching, bring-your-own-key (BYOK) provider credentials, and production-grade rate limiting.**

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
![Node.js 24 LTS](https://img.shields.io/badge/Node.js-24_LTS-339933?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-E0234E?logo=nestjs&logoColor=white)
![PostgreSQL + pgvector](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?logo=prisma&logoColor=white)

Semantic Gateway sits between your applications and LLM providers (OpenAI, OpenRouter). It checks the hot cache and exact prompt cache first, then uses a cached or newly generated embedding to look for a semantically similar earlier request inside the API key's cache scope. It calls the completion provider only when no semantic match is found. Built with NestJS, PostgreSQL + pgvector, Redis, and Prisma.

## Table of contents

- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [API overview](#api-overview)
- [Gateway API keys](#gateway-api-keys)
- [Cache isolation and behavior](#cache-isolation-and-behavior)
- [Rate limiting and concurrency](#rate-limiting-and-concurrency)
- [User-owned provider credentials (BYOK)](#user-owned-provider-credentials-byok)
- [Authentication and sessions](#authentication-and-sessions)
- [Observability](#observability)
- [Production checklist](#production-checklist)
- [Development](#development)
- [Known limitations](#known-limitations)
- [Documentation and community](#documentation-and-community)
- [License](#license)

## Features

- **Semantic cache**: pgvector similarity search (HNSW, 1536 dimensions) plus an exact `prompt_hash` fast path and a Redis hot cache.
- **Strict cache isolation**: per-key `private`, `tenant`, or `global` scope, with every lookup fingerprinted by provider, model, system prompt, and generation parameters.
- **BYOK**: users and workspaces can connect their own OpenAI or OpenRouter keys, encrypted at rest with AES-256-GCM.
- **Multi-tenant workspaces**: owner/admin-managed API keys and provider credentials.
- **Distributed protection**: Redis-backed rate limits, concurrency limits, and request coalescing for identical prompts.
- **Privacy-minded defaults**: raw prompts are not stored (`STORE_PROMPTS=false`); configurable retention for cache entries, prompts, and request logs.
- **Full auth flow**: registration, email verification, password reset, rotating refresh cookies with reuse detection.
- **Operability**: liveness/readiness probes, Prometheus metrics, structured logs, OpenAPI docs, estimated per-request cost.

## How it works

```mermaid
flowchart LR
    C[Client] -->|x-api-key| A[API key auth]
    A --> R[Rate limit and concurrency<br/>Redis]
    R --> H{Redis hot cache hit?}
    H -- yes --> OUT[Response]
    H -- no --> L[Distributed lock<br/>+ hot-cache recheck]
    L --> X{Exact prompt_hash hit?<br/>PostgreSQL}
    X -- yes --> OUT
    X -- no --> EC{Embedding cached?<br/>Redis}
    EC -- no --> E[Generate embedding<br/>with configured provider]
    EC -- yes --> S{Semantic cache hit?<br/>pgvector, scoped}
    E --> S
    S -- yes --> OUT
    S -- no --> P[Completion provider]
    P --> W[Write eligible caches]
    W --> OUT
```

Each cache lookup is isolated by a fingerprinted **`CacheContext`**: cache scope, embedding model, completion provider, credential identity, model, the SHA-256 of the effective system prompt, and generation parameters (`COMPLETION_TEMPERATURE`, `COMPLETION_TOP_P`, `COMPLETION_MAX_TOKENS`). Changing any of these creates a distinct cache namespace.

See also: [system architecture](docs/architecture.md).

## Quick start

### Requirements

- Node.js 24 LTS (see `.nvmrc`)
- Docker Desktop / Docker Engine with Compose v2

### Run with Docker

```bash
Copy-Item .env.example .env # PowerShell; use cp on macOS/Linux
docker compose up --build
```

| Service                      | Address                                                          |
| ---------------------------- | ---------------------------------------------------------------- |
| API health check             | `http://localhost:3101/api/health` (change with `API_HOST_PORT`) |
| Swagger UI                   | `http://localhost:3101/docs` (change host/port with `API_HOST_PORT`) |
| PostgreSQL                   | `localhost:5433`                                                 |
| Redis                        | `localhost:6379`                                                 |
| Mailpit (local SMTP capture) | `http://localhost:8025`                                          |

The local database credentials in `.env.example` are for development only.

### Required secrets

Before the first start, set these in `.env`:

| Variable                                 | Requirement                                          |
| ---------------------------------------- | ---------------------------------------------------- |
| `AUTH_ACCESS_TOKEN_SECRET`               | At least 32 random bytes                             |
| `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`     | 32 random bytes encoded as 64 hexadecimal characters |
| `OPENAI_API_KEY` or `OPENROUTER_API_KEY` | Key for the provider selected by `LLM_PROVIDER`      |

Generate suitable values with:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### Receive emails locally (Mailpit)

Compose starts Mailpit, a local SMTP capture service. To receive verification and password-reset messages during development, set:

```dotenv
SMTP_HOST=mailpit
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_FROM=semantic-gateway@example.test
```

Then open `http://localhost:8025` to inspect captured messages. When running the API directly on the host, use `localhost` instead of `mailpit` for `SMTP_HOST`. Mailpit is for local development only; configure a real SMTP provider for deployments.

### Make your first request

```bash
curl http://localhost:3101/api/gateway/query \
  -H 'content-type: application/json' \
  -H 'x-api-key: <your-key>' \
  -d '{"prompt":"Hello"}'
```

To select a provider and model per request:

```json
{
  "prompt": "Hello",
  "provider": "openrouter",
  "model": "anthropic/claude-sonnet-4.6"
}
```

If only `provider` is sent, its saved default model is used. Requests without a provider use the server-configured default.

### Run the API on the host

```bash
docker compose up postgres redis -d
npm ci
npm run db:generate
npm run db:deploy
npm run start:dev
```

Copy `.env.example` to `.env` first and set the required secrets above. The sample `DATABASE_URL` uses port `5433` (the host port published by Compose); inside Compose the API connects to `postgres:5432`.

## Configuration

`.env.example` is the complete, checked-in list of supported settings and local defaults. The groups below summarize what operators most often review. Defaults may change with the code, so consult `.env.example` alongside this table and never commit production secrets.

| Group                    | Variables                                                                                                                                                                                                                                                                                                                                                                                                                                    | Purpose                                                                                                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime and logging      | `NODE_ENV`, `PORT`, `API_HOST_PORT`, `SERVICE_NAME`, `LOG_LEVEL`, `LOG_PRETTY`, `TRUST_PROXY`                                                                                                                                                                                                                                                                                                                                                | Runtime mode, ports, structured logging, trusted proxy hops. `API_HOST_PORT` is used by Compose; `PORT` is the port inside the process/container.                                                                                                             |
| Database and Redis       | `DATABASE_URL`, `REDIS_URL`, `DATABASE_POOL_MAX`, `DATABASE_CONNECTION_TIMEOUT_MS`, `DATABASE_STATEMENT_TIMEOUT_MS`                                                                                                                                                                                                                                                                                                                          | Connections, pool size, timeouts. Compose overrides URLs for container networking.                                                                                                                                                                            |
| Identity, cookies, email | `APP_URL`, `API_PUBLIC_URL`, `FRONTEND_URL`, `CORS_ORIGINS`, `AUTH_ACCESS_TOKEN_SECRET`, `AUTH_MAX_ACTIVE_SESSIONS`, `COOKIE_SAME_SITE`, `COOKIE_DOMAIN`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`                                                                                                                                                                                                 | Email links, browser origins, sessions, cookie policy, SMTP. Production requires HTTPS `APP_URL`, non-empty `CORS_ORIGINS`, the access-token secret, `SMTP_HOST`, and `SMTP_FROM`; SMTP credentials must be supplied as a pair. `API_PUBLIC_URL` is optional. |
| Provider and credentials | `LLM_PROVIDER`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`, `OPENROUTER_BASE_URL`, `OPENROUTER_SITE_URL`, `OPENROUTER_SITE_NAME`                                                                                                                                                                                                                                                                           | Default provider, provider access, encryption of user-owned keys, optional OpenRouter metadata. The selected provider's API key and the 64-character hex encryption key are required at startup.                                                              |
| Models and generation    | `EMBEDDING_MODEL`, `OPENAI_COMPLETION_MODEL`, `OPENROUTER_EMBEDDING_MODEL`, `OPENROUTER_COMPLETION_MODEL`, provider timeout variables, `SYSTEM_PROMPT`, `COMPLETION_TEMPERATURE`, `COMPLETION_TOP_P`, `COMPLETION_MAX_TOKENS`                                                                                                                                                                                                                | Model selection, timeouts, system instructions, generation parameters. Embeddings must produce 1536 dimensions for the current schema.                                                                                                                        |
| Cache, limits, retention | `SEMANTIC_THRESHOLD`, `CACHE_SCOPE`, `ALLOW_GLOBAL_CACHE_SCOPE`, `GATEWAY_REQUEST_LIMIT`, `GATEWAY_REQUEST_WINDOW_SECONDS`, `GATEWAY_MAX_CONCURRENT_REQUESTS`, `HOT_CACHE_TTL_SECONDS`, `EMBEDDING_CACHE_TTL_SECONDS`, `API_KEY_CACHE_TTL_SECONDS`, `API_KEY_MAX_ACTIVE_PER_TENANT`, `API_KEY_CREATE_LIMIT`, `API_KEY_CREATE_WINDOW_SECONDS`, `STORE_PROMPTS`, `CACHE_RETENTION_DAYS`, `PROMPT_RETENTION_DAYS`, `REQUEST_LOG_RETENTION_DAYS` | Cache matching and scope, traffic and key limits, cache lifetimes, prompt storage, cleanup periods.                                                                                                                                                           |
| Monitoring and cost      | `SWAGGER_ENABLED`, `METRICS_TOKEN`, `PROMPT_COST_PER_1M_TOKENS`, `COMPLETION_COST_PER_1M_TOKENS`                                                                                                                                                                                                                                                                                                                                             | Swagger exposure, metrics authentication, optional token price overrides. Unknown model prices remain `NULL` unless rates are configured.                                                                                                                     |

## API overview

Interactive documentation is served at `/docs` (disable with `SWAGGER_ENABLED=false`).

| Area                  | Endpoints                                                                                                                                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gateway               | `POST /api/gateway/query` embeds the prompt, checks the scoped semantic cache, and calls the selected (or default) provider on a miss. Requires `x-api-key`.                                                                                              |
| Registration          | `POST /api/auth/register`, `POST /api/auth/verify-email`, `POST /api/auth/resend-verification`                                                                                                                                                            |
| Sessions              | `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`                                                                                                                                                             |
| Password reset        | `POST /api/auth/password-reset/request`, `POST /api/auth/password-reset/confirm`                                                                                                                                                                          |
| Browser pages         | `GET /api/auth/verify-email?token=...`, `POST /api/auth/verify-email/form`, `GET /api/auth/password-reset/confirm?token=...`, `POST /api/auth/password-reset/confirm-form` (render HTML; set `FRONTEND_URL` to redirect email links to your own frontend) |
| Workspace API keys    | `GET`, `POST /api/tenants/:tenantId/api-keys`, `DELETE /api/tenants/:tenantId/api-keys/:keyId`                                                                                                                                                            |
| Workspace credentials | `GET`, `PUT /:provider`, `GET /:provider/models`, `PATCH /:provider/default-model`, `DELETE /:provider` under `/api/tenants/:tenantId/provider-credentials`                                                                                               |
| Personal credentials  | Same operations under `/api/me/provider-credentials` (requires an access token)                                                                                                                                                                           |
| Health and metrics    | `/api/health/live`, `/api/health/ready`, `/api/health` (legacy liveness), `/api/metrics`                                                                                                                                                                  |

**Response format.** Successful JSON responses use an envelope with `success`, `data`, and `meta` (ISO timestamp and request ID, or `null` when unavailable). Errors return `success: false`, an `error` object (HTTP status, code, public message, optional details), and `meta` with timestamp, path, and request ID. Browser-facing verification and password-reset pages return HTML.

## Gateway API keys

`POST /api/gateway/query` requires an active API key in the `x-api-key` header. The database stores only the SHA-256 hash of each key; secrets are shown once at creation and cannot be recovered.

**Recommended:** create keys through the authenticated workspace API. Only workspace owners and admins can create, list, or revoke keys.

- `GET` accepts an optional `limit` (default 100, max 200) and returns metadata, never secrets.
- Each workspace may have at most `API_KEY_MAX_ACTIVE_PER_TENANT` active keys (default 10).
- Creation is rate-limited by `API_KEY_CREATE_LIMIT` per `API_KEY_CREATE_WINDOW_SECONDS` (defaults: 5 per hour).
- Key metadata is cached in Redis for `API_KEY_CACHE_TTL_SECONDS` (default 30). Revoking a key invalidates the cache immediately. `last_used_at` is updated when the cache is refreshed.

<details>
<summary>Manual key bootstrap (local debugging only)</summary>

Generate a random key and its hash:

```bash
node -e "const {randomBytes,randomUUID,createHash}=require('node:crypto'); const key=randomBytes(32).toString('base64url'); console.log(JSON.stringify({id:randomUUID(),key,keyHash:createHash('sha256').update(key).digest('hex')},null,2))"
```

Save the returned `key` securely, then insert the `id` and `keyHash` into `api_keys` (set `tenant_id` for tenant-scoped keys):

```sql
INSERT INTO api_keys (id, key_hash, name, is_active, created_at)
VALUES ('<id>', '<keyHash>', 'local development', TRUE, NOW());
```

</details>

## Cache isolation and behavior

### Scopes

Isolation is controlled per API key. `CACHE_SCOPE` sets the default for newly created keys, and `POST /api/tenants/:tenantId/api-keys` can override it. The scope is stored on each key at creation time, so changing `CACHE_SCOPE` later never widens existing keys.

| Scope               | Visibility                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private` (default) | Entries are visible only to the API key that created them.                                                                                                                                                                                                                                 |
| `tenant`            | Keys with the same `tenant_id` share entries. Keys without a tenant are rejected.                                                                                                                                                                                                          |
| `global`            | All API keys share entries. **Disabled by default**, because one workspace could otherwise seed responses served to every other workspace. Enable with `ALLOW_GLOBAL_CACHE_SCOPE=true`; otherwise global keys are rejected at creation and existing global keys are downgraded to private. |

### Lookup and write behavior

- Exact prompt repeats are served from a `prompt_hash` lookup before the vector scan.
- Semantic lookups use a materialized, scope-filtered query rather than HNSW post-filtering, because approximate indexes apply filters after the index scan and can miss a valid match when the tenant/key/context filter is selective. Keep the composite cache-context index when changing this query.
- Redis hot-cache entries live for `HOT_CACHE_TTL_SECONDS` (default 3600). Embedding vectors are cached for `EMBEDDING_CACHE_TTL_SECONDS` (default 86400) under the embedding model and prompt hash.
- Responses with `finish_reason` of `length` or `content_filter`, and empty responses, are returned but **never cached**, so truncated or filtered output cannot be served to other requests.
- Caches are optional optimizations: Redis read failures are logged and treated as misses; write failures are logged and never fail an otherwise successful response.
- Add any future response-affecting provider option to the `CacheContext` and to the actual provider request together.

### Cache-miss concurrency

The Redis coordinator builds a lock key from the normalized prompt and the full `CacheContext` fingerprint. After acquiring the distributed lock it rechecks the hot cache and then the scoped semantic cache before calling the provider, and always releases the lock in `finally`. If the lock holder fails, waiters see a short-lived failure marker and fail fast instead of retrying the same provider call one by one.

Different prompts can still create similar cache entries concurrently. Semantic similarity is not a safe unique key (threshold similarity is not transitive), and exact-request database deduplication is not currently enforced.

### Privacy and retention

- Raw prompts are not stored by default (`STORE_PROMPTS=false`). A SHA-256 `prompt_hash` is always stored for debugging and exact-request analysis.
- If prompts are enabled, stored prompts in cache records and request logs are redacted after `PROMPT_RETENTION_DAYS`.
- Cache entries (including generated responses) are removed after `CACHE_RETENTION_DAYS`; request logs after `REQUEST_LOG_RETENTION_DAYS`.
- Cleanup runs at startup and daily; a PostgreSQL advisory transaction lock ensures only one instance performs it at a time.
- Prompts are still sent to the configured LLM provider to process the request. Cached responses can echo prompt content even with `STORE_PROMPTS=false`; entries are scoped per key/tenant and expire with `CACHE_RETENTION_DAYS`.

## Rate limiting and concurrency

Gateway traffic is limited per API key:

| Setting                                                      | Default                    |
| ------------------------------------------------------------ | -------------------------- |
| `GATEWAY_REQUEST_LIMIT` per `GATEWAY_REQUEST_WINDOW_SECONDS` | 60 requests per 60 seconds |
| `GATEWAY_MAX_CONCURRENT_REQUESTS`                            | 5                          |

Redis provides distributed enforcement and request coalescing for identical prompts within the same cache context. Exceeded limits return `429` with `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` headers.

- **Production:** rate limiting and concurrency are mandatory. If Redis is unavailable for either check, the request is rejected with `503 Service Unavailable`; limits are never bypassed.
- **Non-production:** checks fall back to process-local in-memory counters. This is limited to one process, lost on restart, and does not coordinate across replicas. Request coalescing may be skipped when Redis is unavailable.

The fixed-window limit is not a monetary budget. Request logs record token usage and an estimated `cost_usd` where provider usage is available (`NULL`, not zero, when no price is known for the model), but billing is not implemented.

## User-owned provider credentials (BYOK)

Users can connect their own OpenAI or OpenRouter API keys. Secrets are encrypted with AES-256-GCM using `PROVIDER_CREDENTIAL_ENCRYPTION_KEY`.

> **Keep the encryption key safe.** Store it in a secret manager and back it up securely. Losing it, or rotating it without re-encrypting stored credentials, makes those credentials unavailable.

**Personal credentials** (`/api/me/provider-credentials`, requires an access token):

- `PUT /:provider` with `{"apiKey":"..."}` validates and stores the key, encrypted, for the current user.
- `GET /:provider/models` lists models available to that key.
- `PATCH /:provider/default-model` with `{"model":"..."}` sets the provider's default model.
- `GET /` lists connected providers with masked key hints; `DELETE /:provider` disconnects one.

**Workspace credentials** use the same paths under `/api/tenants/:tenantId/provider-credentials` and are managed by workspace owners and admins. They are available to every API key in the workspace and remain usable after the member who connected them leaves.

**Credential resolution for a Gateway request that selects a provider:**

1. The workspace credential, if connected.
2. Otherwise, the personal credential of the user who created the Gateway API key.

> **Billing note:** the personal fallback uses that user's provider account and billing, so workspace usage can incur charges on a member's personal account. Connect a workspace-owned credential when usage should be billed to the workspace's provider account.

Personal credentials are only used for API keys created by the same account. Embeddings continue to use the server-configured provider and embedding model; user-owned credentials apply to completion requests.

## Authentication and sessions

- Access tokens are short-lived (15 minutes) and stateless: they remain valid until they expire, even after logout. Only refresh sessions are revoked immediately.
- Refresh cookies are rotated with reuse detection. A token rotated less than 15 seconds ago can still mint one replacement, so two tabs refreshing at once do not log the session out; reuse outside that window revokes the whole token family.
- Active refresh sessions are capped by `AUTH_MAX_ACTIVE_SESSIONS` (oldest are revoked).
- `refresh` and `logout` reject browser requests whose `Origin` is not in `CORS_ORIGINS`/`APP_URL`, mitigating CSRF when `COOKIE_SAME_SITE=none`.
- `COOKIE_SAME_SITE` defaults to `strict`; use `none` only when the frontend and API are on different sites and both are served over HTTPS.
- Set `TRUST_PROXY` to the number of reverse-proxy hops in front of the API (usually `1`). Without it, authentication rate limiting sees the proxy address instead of the real client IP.

## Observability

| Endpoint            | Purpose                                                                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/health/live`  | Process liveness. Independent of PostgreSQL and Redis.                                                                                                                                       |
| `/api/health/ready` | Readiness. Checks PostgreSQL and, in production, Redis; returns `503` when a required dependency is unavailable.                                                                             |
| `/api/metrics`      | Prometheus-format request duration, outcome, and token-usage counters. In production send `Authorization: Bearer <METRICS_TOKEN>` (at least 32 bytes) and scrape every application instance. |
| `/docs`             | Swagger UI. Set `SWAGGER_ENABLED=false` in production unless protected.                                                                                                                      |

`request_logs` retains tenant/key, provider, cache ID, token usage, finish reason, and estimated `cost_usd` for database analysis.

## Production checklist

1. **Core settings:** `NODE_ENV=production`, `DATABASE_URL`, `REDIS_URL`, `AUTH_ACCESS_TOKEN_SECRET` (at least 32 bytes), `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` (64 hex characters), a valid HTTPS `APP_URL`, the selected provider credential, and working `SMTP_HOST`/`SMTP_FROM`. Set `API_PUBLIC_URL` to the externally reachable API base URL if email links should use a different host from `APP_URL`.
2. **Network and access:** `CORS_ORIGINS` as a comma-separated list of exact HTTPS frontend origins; `METRICS_TOKEN` as a random secret of at least 32 bytes; `TRUST_PROXY` to the proxy hop count; `SWAGGER_ENABLED=false` unless `/docs` is protected. Set `SMTP_PORT`, `SMTP_SECURE`, and SMTP authentication consistently with your mail provider.
3. **Database:** apply migrations with `npm run db:deploy`, confirm pgvector is available to the PostgreSQL role, and test a backup restore. The embedding column is fixed at 1536 dimensions; a model with a different dimension requires a migration and a re-embedding plan.
4. **Edge:** configure HTTPS termination and access to `/docs` as appropriate, and alerts for readiness failures and provider errors. Helmet security headers are enabled by the application (Swagger's inline UI is excluded from CSP enforcement).
5. **Monitoring:** scrape `/api/metrics` on every instance and configure alerts in your monitoring system. Billing, monetary alerting, and cross-instance metrics aggregation are not implemented.
6. **Quality gates:** run `npm run typecheck`, `npm run format:check`, `npm test`, and `npm run build`. CI runs all of them on pushes and pull requests.

Run the built application with `npm run start:prod`.

## Development

### Prisma and pgvector

Prisma ORM 7 uses the PostgreSQL driver adapter and `prisma.config.ts`. Initial and incremental migrations are checked in:

```bash
npm run db:generate
npm run db:deploy
```

Create a new migration during development with `npm run db:migrate -- --name <name>`.

The PostgreSQL image enables the `vector` extension on first initialization. `semantic_cache.embedding` is declared as `vector(1536)` and indexed with HNSW (pgvector requires a fixed dimension for a direct index). To switch to an embedding model with a different size, add a migration that alters the column and re-embed cached data.

<details>
<summary>Recovering from a failed HNSW index migration</summary>

If an earlier deployment failed while creating the dimensionless HNSW index, mark that migration as rolled back and redeploy:

```bash
npx prisma migrate resolve --rolled-back 20261101090000_semantic_cache_embedding_hnsw
npm run db:deploy
```

</details>

### Load tests

Load-test scripts live in `load-tests/` and use [k6](https://k6.io), which is not an npm dependency. The JavaScript `gateway.js` script targets the main workload: `POST /api/gateway/query`, including API-key validation, Redis cache, PostgreSQL/pgvector lookup, embeddings, and (in `provider-miss` mode) completion-provider calls. The existing `.test.ts` files are examples, not directly runnable by k6; k6 needs JavaScript or a separate TypeScript build step.

Start the API and its dependencies first, then set `BASE_URL` (default `http://localhost:3101`) and `GATEWAY_API_KEY` to an active key. Run a low-cost hot-cache check:

```powershell
k6 run .\load-tests\gateway.js --env GATEWAY_API_KEY=your-key
```

The script warms the configured prompt once before measurement and then repeats it, asserting the response comes from the Redis hot cache. Use `GATEWAY_PROMPT` to change the warmup prompt. By default it runs for one minute with one VU and pauses 1.2 seconds between requests; tune with `VUS`, `DURATION`, and `PAUSE_SECONDS`. The gateway's default limit is 60 requests per minute per API key, so increase the rate or VUs only if the target environment is configured for it.

To measure cache misses and provider calls, use a unique prompt per request:

```powershell
k6 run .\load-tests\gateway.js --env GATEWAY_API_KEY=your-key --env MODE=provider-miss --env DURATION=30s
```

`provider-miss` can incur embedding and completion-provider charges and writes cache/log records. Start with one VU and a short duration, and use a test workspace/key and provider account. Each generated prompt is unique so it bypasses the cache; the script expects the response source to be `llm`.

Thresholds are starting points (`p95 < 5s`, `p99 < 15s`, failures below 1%) and should be adjusted to match the target deployment and provider latency. The API wraps successful response data under `data`.

## Known limitations

- Billing and monetary budgets are not implemented; `cost_usd` is an estimate and `NULL` when the model has no known price.
- Exact-request database deduplication is not enforced, so concurrent different prompts can create similar cache entries.
- Access tokens remain valid until expiry after logout.
- Outside production, rate limiting falls back to single-process in-memory counters.
- Metrics are per instance; cross-instance aggregation is not implemented.
- The embedding dimension is fixed at 1536 for the current schema.

## Documentation and community

- [System architecture](docs/architecture.md)
- [Development setup](docs/development.md)
- [Contributing](CONTRIBUTING.md): development and pull request guidance
- [Security policy](SECURITY.md): private vulnerability reporting
- [Code of Conduct](CODE_OF_CONDUCT.md)

## License

Licensed under the [Apache License 2.0](LICENSE). Contributions submitted for inclusion are provided under the same license, as described in [CONTRIBUTING.md](CONTRIBUTING.md).
