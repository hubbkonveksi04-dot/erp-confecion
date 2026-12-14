import "server-only";
import { db } from "./db";
import { formatRupiah } from "./format";
import { PAYMENT_TYPE_LABEL } from "./labels";
import { getSettings } from "./settings";

export type CashEntry = {
  id: string;
  date: Date;
  kind: "Pemasukan" | "Pengeluaran" | "Pembelian" | "Penyesuaian";
  ref: string;
  description: string;
  amountIn: number;
  amountOut: number;
  href?: string;
};

/** Semua transaksi kas pada [from, to): pembayaran masuk, pengeluaran, pembayaran ke supplier, penyesuaian (cocokkan saldo). */
export async function cashEntries(from: Date, to: Date): Promise<CashEntry[]> {
  const range = { gte: from, lt: to };
  const [payments, expenses, purchases, adjustments] = await Promise.all([
    db.payment.findMany({
      where: { date: range },
      include: { customer: { select: { name: true } }, invoice: { select: { id: true, code: true } }, project: { select: { id: true, code: true } } },
    }),
    db.expense.findMany({ where: { date: range } }),
    db.supplierPayment.findMany({
      where: { date: range },
      include: { purchase: { select: { id: true, code: true, supplier: { select: { name: true } } } } },
    }),
    db.cashAdjustment.findMany({ where: { date: range } }),
  ]);
  const entries: CashEntry[] = [
    ...payments.map((p) => ({
      id: p.id,
      date: p.date,
      kind: "Pemasukan" as const,
      ref: p.invoice?.code ?? p.project?.code ?? PAYMENT_TYPE_LABEL[p.type],
      description: `${PAYMENT_TYPE_LABEL[p.type]} · ${p.customer.name}${p.notes ? ` · ${p.notes}` : ""}`,
      amountIn: p.amount,
      amountOut: 0,
      href: p.invoice ? `/invoice/${p.invoice.id}` : p.project ? `/proyek/${p.project.id}` : undefined,
    })),
    ...expenses.map((e) => ({
      id: e.id,
      date: e.date,
      kind: "Pengeluaran" as const,
      ref: e.category,
      description: e.description,
      amountIn: 0,
      amountOut: e.amount,
      href: e.payrollId ? `/sdm/gaji/${e.payrollId}` : undefined,
    })),
    ...purchases.map((sp) => ({
      id: sp.id,
      date: sp.date,
      kind: "Pembelian" as const,
      ref: sp.purchase.code,
      description: `Bayar supplier · ${sp.purchase.supplier.name}${sp.notes ? ` · ${sp.notes}` : ""}`,
      amountIn: 0,
      amountOut: sp.amount,
      href: `/gudang/pembelian/${sp.purchase.id}`,
    })),
    ...adjustments.map((a) => ({
      id: a.id,
      date: a.date,
      kind: "Penyesuaian" as const,
      ref: "Cocokkan saldo",
      description: adjustmentDescription(a),
      amountIn: Math.max(a.amount, 0),
      amountOut: Math.max(-a.amount, 0),
    })),
  ];
  return entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.kind.localeCompare(b.kind));
}

export function adjustmentDescription(a: { amount: number; recordedBalance: number; actualBalance: number; notes: string | null }) {
  const what = a.amount > 0 ? "Kas lebih" : "Kas kurang";
  return `${what} · saldo sebenarnya ${formatRupiah(a.actualBalance)}, di aplikasi ${formatRupiah(a.recordedBalance)}${a.notes ? ` · ${a.notes}` : ""}`;
}

/**
 * Saldo kas pada awal tanggal `at` = saldo awal (Pengaturan) + semua transaksi sejak tanggal saldo awal
 * + archivedCashNet (transaksi sejak tanggal saldo awal yang sudah dihapus permanen lewat Arsip Data).
 */
export async function cashBalanceAt(at: Date): Promise<{ balance: number; openingDate: Date }> {
  const s = await getSettings();
  if (at <= s.openingCashDate) return { balance: s.openingCashBalance, openingDate: s.openingCashDate };
  const entries = await cashEntries(s.openingCashDate, at);
  const net = entries.reduce((sum, e) => sum + e.amountIn - e.amountOut, 0);
  return { balance: s.openingCashBalance + s.archivedCashNet + net, openingDate: s.openingCashDate };
}
