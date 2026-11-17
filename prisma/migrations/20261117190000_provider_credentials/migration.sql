CREATE TYPE "llm_provider" AS ENUM ('OPENAI', 'OPENROUTER');

CREATE TABLE "provider_credentials" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "provider" "llm_provider" NOT NULL,
    "encrypted_api_key" TEXT NOT NULL,
    "key_hint" TEXT NOT NULL,
    "default_model" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_credentials_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "provider_credentials_user_id_provider_key"
    ON "provider_credentials"("user_id", "provider");
CREATE INDEX "provider_credentials_user_id_idx"
    ON "provider_credentials"("user_id");

ALTER TABLE "provider_credentials"
    ADD CONSTRAINT "provider_credentials_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
