-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('pending', 'sent', 'failed');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationChannel" ADD VALUE 'email';
ALTER TYPE "NotificationChannel" ADD VALUE 'webhook';

-- AlterTable
ALTER TABLE "rules" ADD COLUMN     "notify_channels" TEXT[] DEFAULT ARRAY['in_app']::TEXT[];

-- AlterTable
ALTER TABLE "settings" ADD COLUMN     "escalation_minutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "webhook_secret" TEXT,
ADD COLUMN     "webhook_url" TEXT;

-- CreateTable
CREATE TABLE "notification_channel_deliveries" (
    "id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "target" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "severity" "Severity" NOT NULL DEFAULT 'info',
    "meta" JSONB,
    "event_id" UUID,
    "dedupe_key" TEXT,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "sent_at" TIMESTAMP(3),
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_channel_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_channel_deliveries_status_next_attempt_at_idx" ON "notification_channel_deliveries"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "notification_channel_deliveries_dedupe_key_created_at_idx" ON "notification_channel_deliveries"("dedupe_key", "created_at");
