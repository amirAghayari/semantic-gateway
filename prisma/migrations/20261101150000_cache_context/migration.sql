ALTER TABLE "semantic_cache"
  ADD COLUMN "cache_context_hash" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "completion_model" TEXT NOT NULL DEFAULT 'gpt-4o-mini',
  ADD COLUMN "system_prompt_version" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN "generation_parameters" JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX "semantic_cache_context_hash_idx"
ON "semantic_cache"("cache_context_hash");
