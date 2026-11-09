-- pgvector can only index vectors with a declared dimension.
-- Pin the embedding dimension so the HNSW index can be created.
DROP INDEX IF EXISTS "semantic_cache_embedding_idx";
ALTER TABLE "semantic_cache"
  ALTER COLUMN "embedding" TYPE vector(1536);

-- Replace the default B-tree index with a cosine-distance HNSW index.
CREATE INDEX "semantic_cache_embedding_hnsw_idx"
ON "semantic_cache"
USING hnsw ("embedding" vector_cosine_ops)
WITH (m = 16, ef_construction = 64);
