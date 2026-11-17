-- `is_active` and `revoked_at` used to be two independent sources of truth.
-- Normalise existing rows and enforce that a revoked key is never active.
UPDATE "api_keys"
SET "is_active" = false
WHERE "revoked_at" IS NOT NULL AND "is_active" = true;

ALTER TABLE "api_keys"
  ADD CONSTRAINT "api_keys_revocation_state_check"
  CHECK ("revoked_at" IS NULL OR "is_active" = false);
