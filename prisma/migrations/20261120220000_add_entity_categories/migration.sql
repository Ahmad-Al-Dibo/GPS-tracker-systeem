CREATE TYPE "CategoryScope" AS ENUM ('vehicle', 'person', 'tracker');

CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "scope" "CategoryScope" NOT NULL,
    "name" TEXT NOT NULL,
    "icon_emoji" TEXT NOT NULL DEFAULT '📁',
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "vehicle_categories" (
    "category_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,

    CONSTRAINT "vehicle_categories_pkey" PRIMARY KEY ("category_id", "vehicle_id")
);

CREATE TABLE "person_categories" (
    "category_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,

    CONSTRAINT "person_categories_pkey" PRIMARY KEY ("category_id", "person_id")
);

CREATE TABLE "tracker_source_categories" (
    "category_id" UUID NOT NULL,
    "tracker_id" UUID NOT NULL,

    CONSTRAINT "tracker_source_categories_pkey" PRIMARY KEY ("category_id", "tracker_id")
);

CREATE TABLE "tracker_device_categories" (
    "category_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,

    CONSTRAINT "tracker_device_categories_pkey" PRIMARY KEY ("category_id", "device_id")
);

CREATE UNIQUE INDEX "categories_owner_user_id_scope_name_key"
    ON "categories"("owner_user_id", "scope", "name");
CREATE INDEX "categories_owner_user_id_scope_idx"
    ON "categories"("owner_user_id", "scope");
CREATE INDEX "vehicle_categories_vehicle_id_idx"
    ON "vehicle_categories"("vehicle_id");
CREATE INDEX "person_categories_person_id_idx"
    ON "person_categories"("person_id");
CREATE INDEX "tracker_source_categories_tracker_id_idx"
    ON "tracker_source_categories"("tracker_id");
CREATE INDEX "tracker_device_categories_device_id_idx"
    ON "tracker_device_categories"("device_id");

ALTER TABLE "categories"
    ADD CONSTRAINT "categories_owner_user_id_fkey"
    FOREIGN KEY ("owner_user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_categories"
    ADD CONSTRAINT "vehicle_categories_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "categories"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_categories"
    ADD CONSTRAINT "vehicle_categories_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "ingest_sources"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "person_categories"
    ADD CONSTRAINT "person_categories_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "categories"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "person_categories"
    ADD CONSTRAINT "person_categories_person_id_fkey"
    FOREIGN KEY ("person_id") REFERENCES "persons"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tracker_source_categories"
    ADD CONSTRAINT "tracker_source_categories_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "categories"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tracker_source_categories"
    ADD CONSTRAINT "tracker_source_categories_tracker_id_fkey"
    FOREIGN KEY ("tracker_id") REFERENCES "ingest_sources"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tracker_device_categories"
    ADD CONSTRAINT "tracker_device_categories_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "categories"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tracker_device_categories"
    ADD CONSTRAINT "tracker_device_categories_device_id_fkey"
    FOREIGN KEY ("device_id") REFERENCES "gps_devices"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
