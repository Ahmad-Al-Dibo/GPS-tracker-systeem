-- CreateTable
CREATE TABLE "task_validations" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "type" TEXT NOT NULL DEFAULT 'location_at_time',
    "at_time" TEXT,
    "address" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "geocode_status" TEXT NOT NULL DEFAULT 'none',
    "geocode_label" TEXT,
    "message" TEXT,
    "radius_m" INTEGER NOT NULL DEFAULT 150,
    "checked_at" TIMESTAMP(3),
    "last_result" TEXT,
    "violated_notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_validations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_validations_enabled_at_time_idx" ON "task_validations"("enabled", "at_time");

-- AddForeignKey
ALTER TABLE "task_validations" ADD CONSTRAINT "task_validations_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
