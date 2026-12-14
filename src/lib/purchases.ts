import type { Prisma } from "@prisma/client";
import { type DbClient, db } from "./db";
import { roundQty } from "./stock";

/**
 * Status pembelian, dihitung dari pembayaran ke supplier dan barang yang sudah diterima:
 * - MENUNGGU_BARANG: masih ada barang yang belum datang;
 * - BELUM_LUNAS: barang lengkap, pembayaran belum;
 * - SELESAI: barang lengkap dan lunas.
 */
export type PurchaseStatus = "MENUNGGU_BARANG" | "BELUM_LUNAS" | "SELESAI";

export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  MENUNGGU_BARANG: "Menunggu barang",
  BELUM_LUNAS: "Belum lunas",
  SELESAI: "Selesai",
};

/** Include Prisma minimum untuk purchaseSummary(). */
export const purchaseSummaryInclude = {
  items: { select: { id: true, qty: true, unitPrice: true, total: true, stockMoves: { select: { qty: true } } } },
  payments: { select: { amount: true } },
} satisfies Prisma.PurchaseInclude;

type SummaryInput = {
  items: { id: string; qty: number; unitPrice: number; total: number; stockMoves: { qty: number }[] }[];
  payments: { amount: number }[];
};

export type PurchaseSummary = {
  total: number;
  paid: number;
  /** Nilai barang yang sudah diterima (jumlah diterima × harga satuan). */
  receivedValue: number;
  /** Sisa yang harus dibayar ke supplier. */
  unpaid: number;
  /** Positif = uang muka di supplier (dibayar > barang datang); negatif = utang ke supplier. */
  balance: number;
  /** Sisa jumlah yang belum diterima, per id item pembelian. */
  remaining: Record<string, number>;
  status: PurchaseStatus;
};

export function purchaseSummary(p: SummaryInput): PurchaseSummary {
  const total = p.items.reduce((s, i) => s + i.total, 0);
  const paid = p.payments.reduce((s, x) => s + x.amount, 0);
  const remaining: Record<string, number> = {};
  let receivedValue = 0;
  let waiting = false;
  for (const i of p.items) {
    const received = roundQty(i.stockMoves.reduce((s, m) => s + m.qty, 0));
    const left = roundQty(Math.max(0, i.qty - received));
    remaining[i.id] = left;
    if (left > 0) waiting = true;
    // Item yang diterima penuh dihitung sebesar totalnya, supaya pembulatan tidak menyisakan selisih rupiah.
    receivedValue += left === 0 ? i.total : Math.round(received * i.unitPrice);
  }
  const status: PurchaseStatus = waiting ? "MENUNGGU_BARANG" : paid < total ? "BELUM_LUNAS" : "SELESAI";
  return { total, paid, receivedValue, unpaid: Math.max(0, total - paid), balance: paid - receivedValue, remaining, status };
}

export const isSettled = (p: SummaryInput) => purchaseSummary(p).status === "SELESAI";

/**
 * Id pembelian yang belum selesai: masih ada barang yang belum diterima, atau pembayaran < total.
 * Dihitung di SQL supaya tidak perlu memuat seluruh riwayat pembelian. Toleransi 0,0005 sama dengan roundQty.
 */
export async function openPurchaseIds(client: DbClient = db): Promise<string[]> {
  const rows = await client.$queryRaw<{ id: string }[]>`
    SELECT p."id"
    FROM "purchases" p
    WHERE (SELECT COALESCE(SUM(i."total"), 0) FROM "purchase_items" i WHERE i."purchaseId" = p."id")
        > (SELECT COALESCE(SUM(sp."amount"), 0) FROM "supplier_payments" sp WHERE sp."purchaseId" = p."id")
       OR EXISTS (
         SELECT 1 FROM "purchase_items" i
         WHERE i."purchaseId" = p."id"
           AND i."qty" - COALESCE((SELECT SUM(m."qty") FROM "stock_moves" m WHERE m."purchaseItemId" = i."id"), 0) > 0.0005
       )`;
  return rows.map((r) => r.id);
}
