-- AlterTable
ALTER TABLE "ingest_sources" ADD COLUMN     "last_trip_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "trips" (
    "id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "distance_m" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "duration_s" INTEGER,
    "max_speed_kmh" DOUBLE PRECISION,
    "start_lat" DOUBLE PRECISION,
    "start_lon" DOUBLE PRECISION,
    "end_lat" DOUBLE PRECISION,
    "end_lon" DOUBLE PRECISION,
    "last_moving_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trips_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trips_vehicle_id_started_at_idx" ON "trips"("vehicle_id", "started_at");

-- CreateIndex
CREATE INDEX "trips_ended_at_idx" ON "trips"("ended_at");

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "ingest_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
