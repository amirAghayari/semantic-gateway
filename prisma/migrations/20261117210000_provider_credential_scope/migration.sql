-- Workspace-owned provider credentials.
--
-- Credentials used to be owned by the user that connected them, but Gateway
-- API keys belong to a workspace. When that user was removed, every key that
-- relied on their credential stopped working. Credentials can now be owned by
-- a workspace ("tenant:<id>") or stay personal ("user:<id>").

ALTER TABLE "provider_credentials" ADD COLUMN "scope_key" TEXT;
ALTER TABLE "provider_credentials" ADD COLUMN "tenant_id" TEXT;

UPDATE "provider_credentials"
SET "scope_key" = 'user:' || "user_id";

ALTER TABLE "provider_credentials" ALTER COLUMN "scope_key" SET NOT NULL;

DROP INDEX IF EXISTS "provider_credentials_user_id_provider_key";
CREATE UNIQUE INDEX "provider_credentials_scope_key_provider_key"
  ON "provider_credentials"("scope_key", "provider");

-- Workspace-created credentials must survive the departure of the user that
-- connected them; keep audit information when the user is deleted.
ALTER TABLE "provider_credentials" ALTER COLUMN "user_id" DROP NOT NULL;

ALTER TABLE "provider_credentials"
  DROP CONSTRAINT "provider_credentials_user_id_fkey";
ALTER TABLE "provider_credentials"
  ADD CONSTRAINT "provider_credentials_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "provider_credentials"
  ADD CONSTRAINT "provider_credentials_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "provider_credentials_tenant_id_idx"
  ON "provider_credentials"("tenant_id");
