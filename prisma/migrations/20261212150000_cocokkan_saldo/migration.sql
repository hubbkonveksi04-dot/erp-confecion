-- CreateTable
CREATE TABLE "cash_adjustments" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "recordedBalance" INTEGER NOT NULL,
    "actualBalance" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_adjustments_date_idx" ON "cash_adjustments"("date");
