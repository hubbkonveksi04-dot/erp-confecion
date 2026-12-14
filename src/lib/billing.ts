import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";

export const invoiceInclude = {
  customer: true,
  items: {
    include: { projectItem: { include: { project: { select: { id: true, code: true } } } } },
    orderBy: { id: "asc" },
  },
  projects: { include: { project: { select: { id: true, code: true } } } },
  payments: { orderBy: { date: "asc" } },
} satisfies Prisma.InvoiceInclude;

export type InvoiceFull = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

export type PaymentStatus = "BELUM_BAYAR" | "SEBAGIAN" | "LUNAS";
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  BELUM_BAYAR: "Belum bayar",
  SEBAGIAN: "Dibayar sebagian",
  LUNAS: "Lunas",
};

/** Subtotal − DP dipotong − cashback = total tagihan; sisa = total − pembayaran. */
export function invoiceTotals(inv: {
  items: { total: number }[];
  projects: { dpDeducted: number }[];
  payments: { amount: number }[];
  cashback: number;
}) {
  const subtotal = inv.items.reduce((s, i) => s + i.total, 0);
  const dp = inv.projects.reduce((s, p) => s + p.dpDeducted, 0);
  const total = Math.max(subtotal - dp - inv.cashback, 0);
  const paid = inv.payments.reduce((s, p) => s + p.amount, 0);
  const remaining = total - paid;
  const status: PaymentStatus = paid <= 0 ? (total === 0 ? "LUNAS" : "BELUM_BAYAR") : remaining <= 0 ? "LUNAS" : "SEBAGIAN";
  return { subtotal, dp, total, paid, remaining, status };
}

/** DP yang sudah diterima untuk proyek tapi belum dipotong di invoice mana pun (kecuali `excludeInvoiceId`). */
export async function availableDp(projectIds: string[], excludeInvoiceId?: string) {
  const [dps, deducted] = await Promise.all([
    db.payment.groupBy({ by: ["projectId"], where: { projectId: { in: projectIds }, type: "DP" }, _sum: { amount: true } }),
    db.invoiceProject.groupBy({
      by: ["projectId"],
      where: { projectId: { in: projectIds }, ...(excludeInvoiceId && { invoiceId: { not: excludeInvoiceId } }) },
      _sum: { dpDeducted: true },
    }),
  ]);
  const map = new Map<string, number>();
  for (const id of projectIds) {
    const received = dps.find((d) => d.projectId === id)?._sum.amount ?? 0;
    const used = deducted.find((d) => d.projectId === id)?._sum.dpDeducted ?? 0;
    map.set(id, Math.max(received - used, 0));
  }
  return map;
}

/** Item proyek milik pelanggan (selain negosiasi & arsip) beserta qty terkirim dan sudah ditagih. */
export async function customerItems(customerId: string) {
  const items = await db.projectItem.findMany({
    where: { project: { customerId, status: { not: "NEGOSIASI" }, archivedAt: null } },
    include: {
      project: { select: { id: true, code: true, entryDate: true } },
      deliveryItems: { select: { qty: true } },
      invoiceItems: { select: { qty: true } },
      workLogs: { where: { workType: "Jahit" }, select: { qty: true } },
    },
    orderBy: [{ project: { entryDate: "asc" } }, { sortOrder: "asc" }],
  });
  return items.map((i) => ({
    item: i,
    produced: i.workLogs.reduce((s, x) => s + x.qty, 0),
    shipped: i.deliveryItems.reduce((s, x) => s + x.qty, 0),
    invoiced: i.invoiceItems.reduce((s, x) => s + x.qty, 0),
  }));
}
