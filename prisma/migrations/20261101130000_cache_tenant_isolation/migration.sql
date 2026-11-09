CREATE TABLE "tenants" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "api_keys" ADD COLUMN "tenant_id" TEXT;

ALTER TABLE "api_keys"
ADD CONSTRAINT "api_keys_tenant_id_fkey"
FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "api_keys_tenant_id_idx" ON "api_keys"("tenant_id");

ALTER TABLE "semantic_cache"
  ALTER COLUMN "prompt" DROP NOT NULL,
  ADD COLUMN "cache_scope" TEXT NOT NULL DEFAULT 'private',
  ADD COLUMN "api_key_id" TEXT,
  ADD COLUMN "tenant_id" TEXT;

ALTER TABLE "request_logs" ALTER COLUMN "prompt" DROP NOT NULL;

CREATE INDEX "semantic_cache_embedding_model_cache_scope_tenant_id_api_key_id_idx"
ON "semantic_cache"("embedding_model", "cache_scope", "tenant_id", "api_key_id");
