CREATE TABLE IF NOT EXISTS "platform_settings" (
  "key" varchar(120) PRIMARY KEY,
  "value" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

INSERT INTO "platform_settings" ("key", "value")
VALUES ('wallet.recharge', '{"minimumAmount":1}'::jsonb)
ON CONFLICT ("key") DO NOTHING;
