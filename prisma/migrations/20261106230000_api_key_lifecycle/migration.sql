ALTER TABLE "api_keys"
    ADD COLUMN "key_prefix" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "expires_at" TIMESTAMP(3),
    ADD COLUMN "revoked_at" TIMESTAMP(3),
    ADD COLUMN "created_by_user_id" TEXT;

CREATE INDEX "api_keys_tenant_id_created_at_idx"
    ON "api_keys"("tenant_id", "created_at" DESC);

ALTER TABLE "api_keys"
    ADD CONSTRAINT "api_keys_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
