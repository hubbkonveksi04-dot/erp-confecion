-- DropIndex
DROP INDEX "stock_moves_purchaseItemId_key";

-- CreateTable
CREATE TABLE "supplier_payments" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_payments_date_idx" ON "supplier_payments"("date");

-- CreateIndex
CREATE INDEX "supplier_payments_purchaseId_idx" ON "supplier_payments"("purchaseId");

-- CreateIndex
CREATE INDEX "stock_moves_purchaseItemId_idx" ON "stock_moves"("purchaseItemId");

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: pembelian lama dianggap dibayar lunas pada tanggal pembelian (perilaku sebelum fitur ini),
-- supaya Arus Kas yang kini membaca supplier_payments tetap menghasilkan saldo yang sama.
INSERT INTO "supplier_payments" ("id", "purchaseId", "date", "amount", "notes")
SELECT 'mig_' || p."id", p."id", p."date", t.total, 'Lunas saat pembelian (data sebelum fitur pembayaran supplier)'
FROM "purchases" p
JOIN (SELECT "purchaseId", SUM("total")::INTEGER AS total FROM "purchase_items" GROUP BY "purchaseId") t ON t."purchaseId" = p."id"
WHERE t.total > 0;
