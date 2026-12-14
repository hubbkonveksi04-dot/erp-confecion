-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "archivedRevenue" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "settings" ADD COLUMN     "archivedCashNet" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "purgedUntil" DATE;

-- CreateTable
CREATE TABLE "archive_logs" (
    "id" TEXT NOT NULL,
    "cutoff" DATE NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "downloadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "downloadedBy" TEXT NOT NULL,
    "purgedAt" TIMESTAMP(3),
    "purgedBy" TEXT,

    CONSTRAINT "archive_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "archive_logs_cutoff_idx" ON "archive_logs"("cutoff");

-- CreateIndex
CREATE INDEX "projects_archivedAt_idx" ON "projects"("archivedAt");

