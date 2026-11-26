-- DropIndex
DROP INDEX "sessions_user_id_key";

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");
