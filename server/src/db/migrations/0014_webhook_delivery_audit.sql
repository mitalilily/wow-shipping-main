ALTER TABLE "webhook_deliveries"
  ADD COLUMN IF NOT EXISTS "replay_count" integer DEFAULT 0 NOT NULL;

ALTER TABLE "webhook_deliveries"
  ADD COLUMN IF NOT EXISTS "attempt_history" jsonb DEFAULT '[]'::jsonb NOT NULL;
