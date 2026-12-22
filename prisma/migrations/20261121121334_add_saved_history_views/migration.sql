-- AlterEnum
ALTER TYPE "CategoryScope" ADD VALUE 'history';

-- CreateTable
CREATE TABLE "saved_history_views" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "category_id" UUID,
    "name" TEXT NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "from_time" TIMESTAMP(3) NOT NULL,
    "to_time" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_history_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_history_views_owner_user_id_idx" ON "saved_history_views"("owner_user_id");

-- CreateIndex
CREATE INDEX "saved_history_views_category_id_idx" ON "saved_history_views"("category_id");

-- AddForeignKey
ALTER TABLE "saved_history_views" ADD CONSTRAINT "saved_history_views_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_history_views" ADD CONSTRAINT "saved_history_views_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
