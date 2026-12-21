-- AlterTable
ALTER TABLE "settings" ADD COLUMN     "apk_check_hour" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "apk_warn_days" INTEGER NOT NULL DEFAULT 30;
