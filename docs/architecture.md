# System Architecture

Semantic Gateway is a NestJS API that authenticates workspace and user operations, accepts API-key-authenticated LLM requests, and uses PostgreSQL/pgvector and Redis to cache and coordinate work. The application can use OpenAI or OpenRouter as its configured provider; selected requests may use encrypted personal or workspace credentials for completion calls.

## Runtime components

```mermaid
flowchart LR
    Client[API client or browser] --> API[NestJS API]
    API --> PG[(PostgreSQL + pgvector)]
    API --> Redis[(Redis)]
    API --> OpenAI[OpenAI]
    API --> OpenRouter[OpenRouter]
    API --> SMTP[SMTP server or local Mailpit]
```

- **NestJS API** validates configuration at startup, applies global validation, response wrapping, exception handling, CORS, security headers, and logging.
- **PostgreSQL with pgvector** stores users, workspaces, memberships, sessions, API key hashes, encrypted provider credentials, semantic cache entries, and request logs. The current embedding column has 1536 dimensions.
- **Redis** stores hot responses and embeddings, caches API key metadata, applies distributed rate/concurrency limits, and coordinates identical cache misses. Some cache writes are best-effort; production rate/concurrency checks require Redis.
- **Provider APIs** create embeddings and completions. The configured provider is the default; a request can select a provider/model when credentials are available.
- **SMTP** delivers account verification and password-reset email. Mailpit is included for local development.

## NestJS module boundaries

| Area | Responsibility |
| --- | --- |
| `auth` | Registration, email verification, password recovery, access tokens, refresh-cookie sessions, origin checks, and auth rate limits. |
| `api-keys` | Workspace API key creation, listing, revocation, cache scope assignment, and owner/admin authorization. Only hashes are persisted; the plaintext key is returned once. |
| `provider-credentials` | Personal and workspace OpenAI/OpenRouter credentials, model defaults, access checks, and AES-256-GCM encryption. |
| `gateway` | API-key authentication, provider/model resolution, embeddings, cache lookups, completions, concurrency control, request logs, metrics, and cost estimates. |
| `infrastructure/prisma` | Prisma/PostgreSQL access, readiness checks, and scheduled data-retention cleanup. |
| `infrastructure/redis` | Redis client lifecycle, health checks, API-key metadata cache, and atomic coordination primitives. |
| `common` | Global success response interceptor, error filter, shared HTML escaping, and rate-limit error types. |

Repository interfaces separate application logic from Prisma implementations in the auth, API key, provider credential, and gateway areas. Provider calls are behind provider interfaces/registries so provider selection stays out of controller code.

## Gateway request lifecycle

```mermaid
sequenceDiagram
    participant C as Client
    participant A as NestJS API
    participant R as Redis
    participant P as PostgreSQL
    participant E as Embedding provider
    participant L as Completion provider
    C->>A: POST /api/gateway/query + x-api-key
    A->>P: Validate API key hash / load identity
    A->>R: Enforce quota and concurrency; check hot cache
    alt Exact or hot cache hit
        A-->>C: Return cached response
    else Cache miss
        A->>R: Coordinate identical in-flight request
        A->>P: Check exact prompt in scoped semantic cache
        A->>R: Read or populate embedding cache
        A->>E: Generate embedding on embedding-cache miss
        A->>P: Search scoped semantic cache by similarity
        alt Semantic hit
            A-->>C: Return cached response
        else Semantic miss
            A->>L: Generate completion
            A->>P: Persist eligible response and request log
            A->>R: Populate hot cache (best effort)
            A-->>C: Return generated response
        end
    end
```

The cache context includes cache scope, embedding model, completion provider and credential identity, completion model, effective system prompt version, and generation parameters. A request must match this context to reuse a response. Exact prompt hash lookup precedes embedding generation; semantic lookup follows it. Responses that are empty, truncated (`length`), or filtered (`content_filter`) are returned but not cached.

Redis coordinates rate limiting, concurrency, and same-context request coalescing across instances. In non-production, some controls can fall back to process-local memory if Redis is unavailable; that fallback does not coordinate replicas. In production, unavailable Redis for required rate/concurrency checks causes requests to fail closed.

## Data and privacy boundaries

- API key secrets are shown once and stored as SHA-256 hashes.
- User-provided provider keys are encrypted at rest with AES-256-GCM. `PROVIDER_CREDENTIAL_ENCRYPTION_KEY` must remain available to decrypt existing records; rotating it requires re-encryption.
- Raw prompts are omitted from persistent records by default. Prompt hashes are retained for exact matching. If prompt storage is enabled, retention cleanup redacts stored prompts separately from cache and log deletion.
- Cache scope (`private`, `tenant`, or opt-in `global`) is assigned to each API key. Cache queries filter by scope and full cache context.
- Request logs may contain tenant/key identifiers, token usage, finish reason, provider/model, cost estimate, and failure metadata. They do not include raw prompt text unless prompt storage is enabled.

## Persistence and background work

Prisma schema changes are represented by ordered SQL migrations under `prisma/migrations/`. PostgreSQL initialization enables `vector` through `docker/postgres/init.sql`; migrations create the application schema and indexes. Semantic cache vectors are `vector(1536)` with a fixed-dimension HNSW index and scope/context indexes.

Data retention runs at application startup and once per day. A PostgreSQL advisory transaction lock prevents multiple instances from running the cleanup concurrently. Metrics are exported per process at `/api/metrics`; aggregation across instances belongs in the monitoring system.

## Health and observability

- `/api/health/live` and the legacy `/api/health` report process liveness.
- `/api/health/ready` checks PostgreSQL and, in production, Redis.
- `/api/metrics` exposes Prometheus text metrics and requires a bearer token in production.
- Structured application logs include request context and errors; request-log persistence and metrics are separate mechanisms.

For API routes, security configuration, retention periods, and deployment requirements, see the main [README](../README.md).
