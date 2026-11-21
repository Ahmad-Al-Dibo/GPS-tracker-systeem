-- AlterTable
ALTER TABLE "geofences" ADD COLUMN     "notification_message" TEXT,
ADD COLUMN     "notify_on_enter" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notify_on_exit" BOOLEAN NOT NULL DEFAULT false;
