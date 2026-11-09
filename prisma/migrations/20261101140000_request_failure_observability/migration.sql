ALTER TABLE "request_logs"
  ADD COLUMN "error_stage" TEXT,
  ADD COLUMN "error_code" TEXT,
  ADD COLUMN "error_type" TEXT,
  ADD COLUMN "status_code" INTEGER;
