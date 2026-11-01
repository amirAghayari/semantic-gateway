-- Replace the default B-tree index with a cosine-distance HNSW index.
DROP INDEX IF EXISTS "semantic_cache_embedding_idx";

CREATE INDEX "semantic_cache_embedding_hnsw_idx"
ON "semantic_cache"
USING hnsw ("embedding" vector_cosine_ops);
