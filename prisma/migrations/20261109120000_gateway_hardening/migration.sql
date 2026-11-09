-- Hardening pass: vector dimensions, retention indexes, audit metadata and referential integrity.

-- Ensure the vector column has a fixed dimension even on databases that applied
-- the earlier dimensionless migration before this change.
DROP INDEX IF EXISTS "semantic_cache_embedding_hnsw_idx";
ALTER TABLE "semantic_cache"
  ALTER COLUMN "embedding" TYPE vector(1536);

-- Recreate the HNSW index with explicit build parameters.
CREATE INDEX "semantic_cache_embedding_hnsw_idx"
ON "semantic_cache"
USING hnsw ("embedding" vector_cosine_ops)
WITH (m = 16, ef_construction = 64);

-- Audit / analytics columns.
ALTER TABLE "api_keys"
  ADD COLUMN "last_used_at" TIMESTAMP(3);

ALTER TABLE "semantic_cache"
  ADD COLUMN "prompt_hash" TEXT;

ALTER TABLE "request_logs"
  ADD COLUMN "tenant_id" TEXT,
  ADD COLUMN "prompt_hash" TEXT,
  ADD COLUMN "cache_id" TEXT,
  ADD COLUMN "provider" TEXT,
  ADD COLUMN "finish_reason" TEXT,
  ADD COLUMN "cost_usd" DECIMAL(12, 6);

-- Retention cleanup indexes.
CREATE INDEX "email_verification_tokens_expires_at_idx"
  ON "email_verification_tokens"("expires_at");
CREATE INDEX "password_reset_tokens_expires_at_idx"
  ON "password_reset_tokens"("expires_at");
CREATE INDEX "auth_sessions_expires_at_idx"
  ON "auth_sessions"("expires_at");

-- Cache lookup and retention indexes.
CREATE INDEX "semantic_cache_prompt_hash_idx"
  ON "semantic_cache"("prompt_hash");
CREATE INDEX "semantic_cache_created_at_idx"
  ON "semantic_cache"("created_at");
CREATE INDEX "semantic_cache_scope_context_idx"
  ON "semantic_cache"("cache_context_hash", "embedding_model", "cache_scope", "tenant_id", "api_key_id");

-- Request log analytics indexes.
CREATE INDEX "request_logs_api_key_id_created_at_idx"
  ON "request_logs"("api_key_id", "created_at");
CREATE INDEX "request_logs_tenant_id_created_at_idx"
  ON "request_logs"("tenant_id", "created_at");
CREATE INDEX "request_logs_prompt_hash_idx"
  ON "request_logs"("prompt_hash");

-- Remove cache/log rows that point at deleted tenants or keys before adding FKs.
DELETE FROM "semantic_cache" AS sc
WHERE sc."api_key_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "api_keys" AS k WHERE k."id" = sc."api_key_id");

DELETE FROM "semantic_cache" AS sc
WHERE sc."tenant_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "tenants" AS t WHERE t."id" = sc."tenant_id");

UPDATE "request_logs" AS rl
SET "tenant_id" = NULL
WHERE rl."tenant_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "tenants" AS t WHERE t."id" = rl."tenant_id");

-- Deleting a workspace must not leave active API keys behind.
UPDATE "api_keys" AS k
SET "is_active" = FALSE,
    "revoked_at" = COALESCE(k."revoked_at", NOW()),
    "tenant_id" = NULL
WHERE k."tenant_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "tenants" AS t WHERE t."id" = k."tenant_id");

ALTER TABLE "api_keys" DROP CONSTRAINT IF EXISTS "api_keys_tenant_id_fkey";
ALTER TABLE "api_keys"
  ADD CONSTRAINT "api_keys_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "semantic_cache"
  ADD CONSTRAINT "semantic_cache_api_key_id_fkey"
  FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "semantic_cache"
  ADD CONSTRAINT "semantic_cache_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "request_logs"
  ADD CONSTRAINT "request_logs_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
