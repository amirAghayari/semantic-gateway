# Semantic Gateway API

NestJS backend starter with PostgreSQL + pgvector, Redis, and Prisma.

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

`POST /api/gateway/query` requires an active API key in the `x-api-key` header. The database stores only the SHA-256 hash of each key. Create a random key and its hash with:

```bash
node -e "const {randomBytes,randomUUID,createHash}=require('node:crypto'); const key=randomBytes(32).toString('base64url'); console.log(JSON.stringify({id:randomUUID(),key,keyHash:createHash('sha256').update(key).digest('hex')},null,2))"
```

Save the returned `key` securely; it cannot be recovered from the database. Insert the returned `id` and `keyHash` into `api_keys` (set `tenant_id` for tenant-scoped keys). For example:

```sql
INSERT INTO api_keys (id, key_hash, name, is_active, created_at)
VALUES ('<id>', '<keyHash>', 'local development', TRUE, NOW());
```

Cache isolation is controlled by `CACHE_SCOPE`:

- `private` (default): a cache entry is visible only to the API key that created it.
- `tenant`: keys assigned to the same `tenant_id` share entries; keys without a tenant are rejected.
- `global`: all API keys share entries. Enable this only when responses are safe to share.

Raw prompts are not stored by default (`STORE_PROMPTS=false`). If enabled, stored prompts in both cache records and request logs are redacted after `PROMPT_RETENTION_DAYS`. Cache entries (including generated responses) are removed after `CACHE_RETENTION_DAYS`, and request logs are deleted after `REQUEST_LOG_RETENTION_DAYS`. The cleanup runs at startup and once a day. Prompts are still sent to the configured LLM provider to process the request.

Each semantic cache lookup is isolated by a fingerprinted `CacheContext`: cache scope, embedding model, completion model, the SHA-256 version of the effective system prompt, and generation parameters (`COMPLETION_TEMPERATURE`, `COMPLETION_TOP_P`). Changing any of these creates a distinct cache namespace. Add any future response-affecting provider option to this context and to the actual provider request together.

Example request:

```bash
curl http://localhost:3000/api/gateway/query \
  -H 'content-type: application/json' \
  -H 'x-api-key: <your-key>' \
  -d '{"prompt":"Hello"}'
```

## Cache-miss concurrency

`GatewayService.handleCacheMiss()` is the extension point for request coalescing. A future coordinator should build its lock key from the normalized prompt and the full `CacheContext` fingerprint; after acquiring a distributed lock, it must re-check that same scoped cache before calling the completion provider, and release the lock in `finally`. Lock timeouts and provider failures must not leave requests blocked.

Concurrent cache writes are currently allowed. For exact-request deduplication, use a stable hash of the normalized prompt together with the embedding model and scope as the uniqueness identity. Semantic similarity is not a safe unique key because threshold similarity is not transitive; semantic deduplication should re-check under the lock before inserting. Keep that policy in the repository so a future Redis coordinator does not spread cache-write rules through the service.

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
