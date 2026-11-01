ALTER TABLE "semantic_cache" RENAME COLUMN "model_name" TO "embedding_model";

CREATE INDEX "semantic_cache_embedding_model_idx"
ON "semantic_cache"("embedding_model");

ALTER TABLE "request_logs"
ADD COLUMN "completion_model" TEXT;
