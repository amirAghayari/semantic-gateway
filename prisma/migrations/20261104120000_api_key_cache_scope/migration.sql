ALTER TABLE "api_keys"
ADD COLUMN "cache_scope" TEXT NOT NULL DEFAULT 'private';