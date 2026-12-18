-- CreateEnum
CREATE TYPE "OperationalStatus" AS ENUM ('in_bedrijf', 'onderhoud', 'stilgezet', 'afgeschreven', 'beschikbaar');

-- AlterTable
ALTER TABLE "ingest_sources" ADD COLUMN     "operational_status" "OperationalStatus" NOT NULL DEFAULT 'in_bedrijf';
