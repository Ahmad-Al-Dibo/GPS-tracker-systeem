-- Additieve migratie: sla het laatst ontvangen AVL-record per GPS-apparaat op.
-- Kolom is nullable: bestaande rijen blijven ongewijzigd, geen dataverlies.
ALTER TABLE "gps_devices" ADD COLUMN "last_record" JSONB;
