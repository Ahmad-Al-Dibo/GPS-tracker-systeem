-- CreateTable
CREATE TABLE "maintenance_schedules" (
    "id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "interval_km" DOUBLE PRECISION,
    "interval_days" INTEGER,
    "next_due_km" DOUBLE PRECISION,
    "next_due_at" TIMESTAMP(3),
    "last_done_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "maintenance_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "maintenance_schedules_vehicle_id_idx" ON "maintenance_schedules"("vehicle_id");

-- AddForeignKey
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "ingest_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
