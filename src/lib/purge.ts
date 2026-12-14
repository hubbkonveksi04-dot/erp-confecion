import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { type ProjectFacts, loadProjectFacts } from "./archive";
import { invoiceTotals } from "./billing";
import { LABOR_IN_HPP_CATEGORY } from "./dashboard";
import { BULAN, formatDate } from "./dates";
import type { DbClient } from "./db";
import {
  COST_LABEL,
  DELIVERY_STATUS_LABEL,
  MOVE_TYPE_LABEL,
  PAYMENT_TYPE_LABEL,
  PROGRESS_LABEL,
  PROJECT_STATUS_LABEL,
  RETURN_ACTION_LABEL,
  RETURN_STATUS_LABEL,
} from "./labels";
import { getProjects } from "./projects";
import { openPurchaseIds } from "./purchases";
import { roundQty, signedQty } from "./stock";

// Hapus permanen data lama (Pengaturan › Arsip Data).
//
// buildPurgeSet() adalah satu-satunya tempat yang menentukan baris mana yang dihapus. Pratinjau, file
// unduhan, dan penghapusan memanggil fungsi yang sama, sehingga ketiganya tidak mungkin berbeda.
// Kondisi `where` untuk mengambil baris dan untuk menghapusnya juga berasal dari selectors() yang sama.

/** Tabel yang barisnya ikut hilang, sekaligus nama sheet di file arsip. */
export const TABLE_LABEL = {
  projects: "Proyek",
  projectItems: "Item Proyek",
  projectCosts: "Biaya Proyek",
  tariffChanges: "Riwayat Tarif",
  cuttings: "Cutting",
  workLogs: "Laporan Kerja",
  attendances: "Absensi",
  returns: "Retur",
  deliveries: "Surat Jalan",
  deliveryItems: "Item Surat Jalan",
  invoices: "Invoice",
  invoiceProjects: "DP Invoice",
  invoiceItems: "Item Invoice",
  payments: "Pembayaran",
  expenses: "Pengeluaran",
  cashAdjustments: "Penyesuaian Kas",
  purchases: "Pembelian",
  purchaseItems: "Item Pembelian",
  supplierPayments: "Pembayaran Supplier",
  stockMoves: "Mutasi Stok",
  payrolls: "Gaji",
  payrollLines: "Rincian Gaji",
  budgets: "Anggaran",
} as const;

export type TableKey = keyof typeof TABLE_LABEL;
export const TABLE_KEYS = Object.keys(TABLE_LABEL) as TableKey[];

export type Cell = string | number | Date | null;
export type Sheet = { key: TableKey; name: string; columns: string[]; rows: Cell[][] };

type PurgeIds = { projects: string[]; payrolls: string[]; invoices: string[]; deliveries: string[]; purchases: string[] };

export type PurgeSet = {
  cutoff: Date;
  /** Hal yang harus dibereskan dulu. Selama ada, unduh dan hapus ditolak. */
  blockers: string[];
  /** Proyek arsip yang tidak ikut dihapus, beserta alasannya. */
  held: { code: string; customer: string; reason: string }[];
  /** Pembelian sampai tanggal batas yang tidak ikut dihapus (belum selesai, atau dibayar/diterima setelah batas). */
  heldPurchases: { code: string; supplier: string; reason: string }[];
  /** Proyek yang masuk sebelum batas tetapi belum diarsipkan (tidak disentuh). */
  activeLeft: number;
  ids: PurgeIds;
  /** Laporan kerja milik proyek yang dihapus, tetapi gajinya ditahan: dilepas dari proyek, tidak dihapus. */
  detachedLogs: number;
  /** Baris saldo stok dari penghapusan sebelumnya yang digulirkan ke baris baru (bukan data asli, tidak dihitung). */
  rolledCarry: number;
  sheets: Sheet[];
  counts: Record<TableKey, number>;
  total: number;
  /** Saldo yang dibawa supaya angka sekarang tidak berubah. */
  carry: {
    cash: number;
    stock: { materialId: string; name: string; unit: string; qty: number }[];
    revenue: { customerId: string; name: string; amount: number }[];
  };
  /** Ringkasan data yang dihapus, per bulan. */
  monthly: { year: number; month: number; omset: number; hpp: number; opex: number; cashIn: number; cashOut: number }[];
  /** SHA-256 isi semua baris yang dihapus. */
  fingerprint: string;
};

/** Ringkasan yang disimpan di ArchiveLog.summary. */
export type ArchiveSummary = Pick<PurgeSet, "counts" | "total" | "carry" | "monthly" | "detachedLogs"> & { held: number };

export const summarize = (set: PurgeSet): ArchiveSummary => ({
  counts: set.counts,
  total: set.total,
  carry: set.carry,
  monthly: set.monthly,
  detachedLogs: set.detachedLogs,
  held: set.held.length,
});

export class PurgeError extends Error {}

/** Kondisi baris yang dihapus. Dipakai untuk mengambil isi arsip DAN untuk menghapus. */
function selectors(cutoff: Date, ids: PurgeIds) {
  const { projects: D, payrolls: P, invoices: INV, deliveries: DEL, purchases: PU } = ids;
  const year = cutoff.getUTCFullYear();
  const month = cutoff.getUTCMonth() + 1;
  const returns = { projectItem: { projectId: { in: D } } } satisfies Prisma.ReturnWhereInput;
  // Pembelian dipilih per id di buildPurgeSet (harus sudah selesai dan seluruh pembayaran/penerimaannya ≤ batas).
  const purchases = { id: { in: PU } } satisfies Prisma.PurchaseWhereInput;
  const manualExpenses = { source: "MANUAL", date: { lte: cutoff } } satisfies Prisma.ExpenseWhereInput;
  // Mutasi "lepas" = opname/penyesuaian manual, plus baris saldo arsip dari penghapusan sebelumnya (digulirkan).
  // Mutasi milik biaya proyek atau retur yang ditahan TIDAK dihapus: mengubah datanya nanti akan mengurangi
  // stok dua kali.
  const looseMoves = {
    date: { lte: cutoff },
    purchaseItemId: null,
    projectCostId: null,
    returnId: null,
  } satisfies Prisma.StockMoveWhereInput;
  return {
    projects: { id: { in: D } } satisfies Prisma.ProjectWhereInput,
    payrolls: { id: { in: P } } satisfies Prisma.PayrollWhereInput,
    invoices: { id: { in: INV } } satisfies Prisma.InvoiceWhereInput,
    deliveries: { id: { in: DEL } } satisfies Prisma.DeliveryWhereInput,
    workLogs: { payrollId: { in: P } } satisfies Prisma.WorkLogWhereInput,
    detachLogs: {
      projectItem: { projectId: { in: D } },
      payrollId: { not: null, notIn: P },
    } satisfies Prisma.WorkLogWhereInput,
    attendances: { payrollId: { in: P } } satisfies Prisma.AttendanceWhereInput,
    payments: {
      OR: [{ projectId: { in: D } }, { invoiceId: { in: INV } }, { projectId: null, invoiceId: null, date: { lte: cutoff } }],
    } satisfies Prisma.PaymentWhereInput,
    returns,
    purchases,
    supplierPayments: { purchaseId: { in: PU } } satisfies Prisma.SupplierPaymentWhereInput,
    manualExpenses,
    cashAdjustments: { date: { lte: cutoff } } satisfies Prisma.CashAdjustmentWhereInput,
    looseMoves,
    // Termasuk yang ikut terhapus lewat cascade (pengeluaran gaji & retur).
    expenses: { OR: [manualExpenses, { payrollId: { in: P } }, { return: returns }] } satisfies Prisma.ExpenseWhereInput,
    stockMoves: {
      OR: [looseMoves, { purchaseItem: { purchase: purchases } }, { projectCost: { projectId: { in: D } } }, { return: returns }],
    } satisfies Prisma.StockMoveWhereInput,
    budgets: { OR: [{ year: { lt: year } }, { year, month: { lte: month } }] } satisfies Prisma.BudgetWhereInput,
  };
}

const shortCode = (code: string | null | undefined) => (code ? code.split("/")[0] : "proyek lain");
const itemName = (i: { name: string; color: string | null; size: string | null } | null | undefined) =>
  i ? [i.name, i.color, i.size].filter(Boolean).join(" ") : null;
const unique = <T,>(values: T[]) => [...new Set(values)];

/** Hanya kolom milik baris itu sendiri (tanpa relasi), supaya ganti nama pelanggan tidak mengubah sidik jari. */
function scalars(row: object) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (v instanceof Date) out[k] = v.toISOString();
  }
  return out;
}

export async function buildPurgeSet(client: DbClient, cutoff: Date): Promise<PurgeSet> {
  // ── 1. Penghalang: periode harus beres dulu ──
  const [unpaidLogs, unpaidAttendance, draftPayrolls, setting] = await Promise.all([
    client.workLog.count({ where: { payrollId: null, date: { lte: cutoff } } }),
    client.attendance.count({ where: { payrollId: null, date: { lte: cutoff } } }),
    client.payroll.findMany({ where: { status: "DRAFT", periodEnd: { lte: cutoff } }, select: { code: true } }),
    client.setting.findUnique({ where: { id: 1 } }),
  ]);
  const until = formatDate(cutoff);
  const blockers: string[] = [];
  if (unpaidLogs) blockers.push(`${unpaidLogs} laporan kerja sampai ${until} belum digaji. Gajikan atau hapus dulu.`);
  if (unpaidAttendance) blockers.push(`${unpaidAttendance} absensi sampai ${until} belum digaji. Gajikan atau hapus dulu.`);
  if (draftPayrolls.length) {
    blockers.push(`Gaji ${draftPayrolls.map((p) => p.code).join(", ")} masih draft. Tandai dibayar atau hapus dulu.`);
  }

  // ── 2. Proyek: diarsipkan, masih tuntas, dan seluruh transaksinya sampai tanggal batas ──
  const facts = await loadProjectFacts({ archivedAt: { not: null } }, client);
  const eligible = new Map<string, ProjectFacts>();
  const held: PurgeSet["held"] = [];
  const hold = (f: ProjectFacts, reason: string) => held.push({ code: f.code, customer: f.customerName, reason });
  for (const f of facts) {
    if (f.hard.length) hold(f, f.hard.join("; "));
    else if (f.lastActivity > cutoff) hold(f, `transaksi terakhirnya ${formatDate(f.lastActivity)}, setelah tanggal batas`);
    else eligible.set(f.id, f);
  }

  // Proyek yang terhubung lewat invoice, surat jalan, atau pembayaran harus dihapus bersama atau tidak sama sekali:
  // menghapus sebagian akan merusak dokumen yang masih disimpan.
  const links = new Map<string, Set<string>>();
  const neighbours = (id: string) => links.get(id) ?? links.set(id, new Set()).get(id)!;
  const link = (a: string, b: string) => {
    if (a === b) return;
    neighbours(a).add(b);
    neighbours(b).add(a);
  };
  for (const f of eligible.values()) for (const mate of f.invoiceMates) link(f.id, mate);
  const candidateIds = [...eligible.keys()];
  const [touchedDeliveries, crossPayments] = await Promise.all([
    client.delivery.findMany({
      where: { id: { in: unique([...eligible.values()].flatMap((f) => f.deliveryIds)) } },
      select: { items: { select: { projectItem: { select: { projectId: true } } } } },
    }),
    client.payment.findMany({
      where: {
        projectId: { not: null },
        invoiceId: { not: null },
        OR: [
          { projectId: { in: candidateIds } },
          { invoiceId: { in: unique([...eligible.values()].flatMap((f) => f.invoiceIds)) } },
        ],
      },
      select: { projectId: true, invoice: { select: { projects: { select: { projectId: true } } } } },
    }),
  ]);
  for (const d of touchedDeliveries) {
    const members = unique(d.items.map((i) => i.projectItem.projectId));
    for (const a of members) for (const b of members) link(a, b);
  }
  for (const p of crossPayments) for (const ip of p.invoice?.projects ?? []) link(p.projectId!, ip.projectId);

  const codeOf = new Map(facts.map((f) => [f.id, f.code]));
  const outsiders = unique([...links.values()].flatMap((s) => [...s])).filter((id) => !codeOf.has(id));
  if (outsiders.length) {
    const rows = await client.project.findMany({ where: { id: { in: outsiders } }, select: { id: true, code: true } });
    for (const r of rows) codeOf.set(r.id, r.code);
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, f] of eligible) {
      const blocker = [...(links.get(id) ?? [])].find((n) => !eligible.has(n));
      if (!blocker) continue;
      eligible.delete(id);
      hold(f, `satu invoice atau surat jalan dengan ${shortCode(codeOf.get(blocker))}, yang belum bisa dihapus`);
      changed = true;
    }
  }

  // ── 3. Gaji: sudah dibayar sampai tanggal batas, dan tidak memuat laporan kerja proyek yang ditahan ──
  const D = [...eligible.keys()];
  const payrollRows = await client.payroll.findMany({
    where: {
      status: "DIBAYAR",
      payDate: { lte: cutoff },
      periodEnd: { lte: cutoff },
      workLogs: { none: { projectItem: { projectId: { notIn: D } } } },
    },
    select: { id: true },
  });
  // ── 3b. Pembelian: sudah selesai (lunas & barang lengkap), dan semua pembayaran/penerimaannya sampai batas ──
  const [open, oldPurchases] = await Promise.all([
    openPurchaseIds(client),
    client.purchase.findMany({
      where: { date: { lte: cutoff } },
      select: {
        id: true,
        code: true,
        supplier: { select: { name: true } },
        payments: { where: { date: { gt: cutoff } }, select: { date: true }, take: 1 },
        items: { select: { stockMoves: { where: { date: { gt: cutoff } }, select: { date: true }, take: 1 } } },
      },
      orderBy: { code: "asc" },
    }),
  ]);
  const openSet = new Set(open);
  const heldPurchases: PurgeSet["heldPurchases"] = [];
  const purchaseIds: string[] = [];
  for (const pu of oldPurchases) {
    const later = pu.payments.length > 0 || pu.items.some((i) => i.stockMoves.length > 0);
    if (openSet.has(pu.id)) heldPurchases.push({ code: pu.code, supplier: pu.supplier.name, reason: "belum selesai (menunggu barang atau belum lunas)" });
    else if (later) heldPurchases.push({ code: pu.code, supplier: pu.supplier.name, reason: "ada pembayaran atau penerimaan setelah tanggal batas" });
    else purchaseIds.push(pu.id);
  }

  const ids: PurgeIds = {
    projects: D,
    payrolls: payrollRows.map((p) => p.id),
    invoices: unique([...eligible.values()].flatMap((f) => f.invoiceIds)),
    deliveries: unique([...eligible.values()].flatMap((f) => f.deliveryIds)),
    purchases: purchaseIds,
  };
  const w = selectors(cutoff, ids);

  // ── 4. Isi tiap tabel ──
  const itemInfo = { select: { name: true, color: true, size: true, project: { select: { code: true } } } } as const;
  const projects = (await getProjects(w.projects, client)).reverse();
  const items = await client.projectItem.findMany({
    where: { projectId: { in: D } },
    include: { project: { select: { code: true } } },
    orderBy: [{ projectId: "asc" }, { sortOrder: "asc" }],
  });
  const costs = await client.projectCost.findMany({
    where: { projectId: { in: D } },
    include: { project: { select: { code: true } }, material: { select: { name: true } } },
    orderBy: { date: "asc" },
  });
  const tariffs = await client.tariffChange.findMany({
    where: { projectId: { in: D } },
    include: {
      project: { select: { code: true } },
      projectItem: { select: { name: true, color: true, size: true } },
      user: { select: { name: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  const cuttings = await client.cutting.findMany({
    where: { projectItem: { projectId: { in: D } } },
    include: { projectItem: itemInfo },
    orderBy: { date: "asc" },
  });
  const workLogs = await client.workLog.findMany({
    where: w.workLogs,
    include: { employee: { select: { name: true } }, projectItem: itemInfo, payroll: { select: { code: true } } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const detach = await client.workLog.findMany({ where: w.detachLogs, select: { id: true }, orderBy: { id: "asc" } });
  const attendances = await client.attendance.findMany({
    where: w.attendances,
    include: { employee: { select: { name: true } }, payroll: { select: { code: true } } },
    orderBy: [{ date: "asc" }, { employeeId: "asc" }],
  });
  const returns = await client.return.findMany({
    where: w.returns,
    include: { projectItem: itemInfo, material: { select: { name: true } } },
    orderBy: { date: "asc" },
  });
  const deliveries = await client.delivery.findMany({
    where: w.deliveries,
    include: { customer: { select: { name: true } } },
    orderBy: [{ date: "asc" }, { code: "asc" }],
  });
  const deliveryItems = await client.deliveryItem.findMany({
    where: { deliveryId: { in: ids.deliveries } },
    include: { delivery: { select: { code: true } }, projectItem: itemInfo },
    orderBy: [{ deliveryId: "asc" }, { id: "asc" }],
  });
  const invoices = await client.invoice.findMany({
    where: w.invoices,
    include: {
      customer: { select: { name: true } },
      items: { select: { total: true } },
      projects: { select: { dpDeducted: true } },
      payments: { select: { amount: true } },
    },
    orderBy: [{ date: "asc" }, { code: "asc" }],
  });
  const invoiceProjects = await client.invoiceProject.findMany({
    where: { invoiceId: { in: ids.invoices } },
    include: { invoice: { select: { code: true } }, project: { select: { code: true } } },
    orderBy: { id: "asc" },
  });
  const invoiceItems = await client.invoiceItem.findMany({
    where: { invoiceId: { in: ids.invoices } },
    include: { invoice: { select: { code: true } }, projectItem: itemInfo },
    orderBy: { id: "asc" },
  });
  const payments = await client.payment.findMany({
    where: w.payments,
    include: { customer: { select: { name: true } }, project: { select: { code: true } }, invoice: { select: { code: true } } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const expenses = await client.expense.findMany({
    where: w.expenses,
    include: { project: { select: { code: true } }, payroll: { select: { code: true } }, return: { select: { code: true } } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const cashAdjustments = await client.cashAdjustment.findMany({
    where: w.cashAdjustments,
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const purchases = await client.purchase.findMany({
    where: w.purchases,
    include: { supplier: { select: { name: true } }, items: { select: { total: true } } },
    orderBy: [{ date: "asc" }, { code: "asc" }],
  });
  const purchaseItems = await client.purchaseItem.findMany({
    where: { purchase: w.purchases },
    include: { purchase: { select: { code: true } }, material: { select: { name: true, unit: true } } },
    orderBy: { id: "asc" },
  });
  const supplierPayments = await client.supplierPayment.findMany({
    where: w.supplierPayments,
    include: { purchase: { select: { code: true, supplier: { select: { name: true } } } } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const stockMoves = await client.stockMove.findMany({
    where: w.stockMoves,
    include: {
      material: { select: { name: true, unit: true } },
      purchaseItem: { select: { purchase: { select: { code: true } } } },
      projectCost: { select: { project: { select: { code: true } } } },
      return: { select: { code: true } },
    },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const payrolls = await client.payroll.findMany({
    where: w.payrolls,
    include: { lines: { select: { total: true } } },
    orderBy: { periodStart: "asc" },
  });
  const payrollLines = await client.payrollLine.findMany({
    where: { payrollId: { in: ids.payrolls } },
    include: { payroll: { select: { code: true } }, employee: { select: { name: true } } },
    orderBy: [{ payrollId: "asc" }, { id: "asc" }],
  });
  const budgets = await client.budget.findMany({
    where: w.budgets,
    orderBy: [{ year: "asc" }, { month: "asc" }, { category: "asc" }],
  });
  const activeLeft = await client.project.count({ where: { archivedAt: null, entryDate: { lte: cutoff } } });
  // Baris saldo arsip lama bukan data asli: tetap dihapus dan dijumlahkan ke saldo baru, tetapi tidak masuk
  // file arsip dan tidak dihitung sebagai "baris yang dihapus".
  const realMoves = stockMoves.filter((m) => !m.archiveCarry);

  // ── 5. Sheet arsip (kolom yang bisa dibaca manusia) ──
  const sheet = (key: TableKey, columns: string[], rows: Cell[][]): Sheet => ({ key, name: TABLE_LABEL[key], columns, rows });
  const sheets: Sheet[] = [
    sheet(
      "projects",
      ["Project ID", "Pelanggan", "PIC", "Tanggal masuk", "Deadline", "Layanan", "Status", "Tarif jahit", "Qty", "Omset", "HPP", "Profit", "Catatan"],
      projects.map(({ project: p, summary: s }) => [
        p.code, p.customer.name, p.pic, p.entryDate, p.deadline, p.service, PROJECT_STATUS_LABEL[p.status], p.sewingRate, s.qty, s.omset, s.hpp, s.profit, p.notes,
      ]),
    ),
    sheet(
      "projectItems",
      ["Project ID", "Item", "Kain", "Warna", "Size", "Qty", "Harga satuan", "Subtotal", "Tarif jahit item", "Progres", "Catatan"],
      items.map((i) => [
        i.project.code, i.name, i.fabric, i.color, i.size, i.qty, i.unitPrice, i.qty * i.unitPrice, i.sewingRate, PROGRESS_LABEL[i.progress], i.notes,
      ]),
    ),
    sheet(
      "projectCosts",
      ["Project ID", "Tanggal", "Kategori", "Bahan gudang", "Deskripsi", "Jumlah", "Satuan", "Harga satuan", "Total"],
      costs.map((c) => [c.project.code, c.date, COST_LABEL[c.category], c.material?.name ?? null, c.description, c.qty, c.unit, c.unitPrice, c.total]),
    ),
    sheet(
      "tariffChanges",
      ["Project ID", "Berlaku untuk", "Tarif lama", "Tarif baru", "Oleh", "Alasan", "Laporan diperbarui", "Waktu"],
      tariffs.map((t) => [
        t.project.code, itemName(t.projectItem) ?? "Proyek (default)", t.oldRate, t.newRate, t.user?.name ?? null, t.reason, t.updatedLogs,
        t.createdAt.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }),
      ]),
    ),
    sheet(
      "cuttings",
      ["Tanggal", "Project ID", "Item", "Qty", "Catatan"],
      cuttings.map((c) => [c.date, c.projectItem.project.code, itemName(c.projectItem), c.qty, c.notes]),
    ),
    sheet(
      "workLogs",
      ["Tanggal", "Karyawan", "Project ID", "Item", "Jenis pekerjaan", "Qty", "Reject", "Tarif", "Total", "Dibayar di gaji", "Catatan"],
      workLogs.map((l) => [
        l.date, l.employee.name, l.projectItem?.project.code ?? null, itemName(l.projectItem), l.workType, l.qty, l.rejectQty, l.rate, l.total, l.payroll?.code ?? null, l.notes,
      ]),
    ),
    sheet(
      "attendances",
      ["Tanggal", "Karyawan", "Hadir (hari)", "Lembur (jam)", "Uang makan", "Dibayar di gaji", "Catatan"],
      attendances.map((a) => [a.date, a.employee.name, a.days, a.overtimeHours, a.mealAllowance, a.payroll?.code ?? null, a.notes]),
    ),
    sheet(
      "returns",
      ["Kode", "Tanggal", "Project ID", "Item", "Qty", "Alasan", "Tindakan", "Biaya", "Bahan dipakai", "Jumlah bahan", "Status", "Catatan"],
      returns.map((r) => [
        r.code, r.date, r.projectItem.project.code, itemName(r.projectItem), r.qty, r.reason, RETURN_ACTION_LABEL[r.action], r.cost, r.material?.name ?? null, r.materialQty, RETURN_STATUS_LABEL[r.status], r.notes,
      ]),
    ),
    sheet(
      "deliveries",
      ["No. Surat Jalan", "Tanggal kirim", "Pelanggan", "Driver", "Status", "Tanggal diterima", "Catatan"],
      deliveries.map((d) => [d.code, d.date, d.customer.name, d.driver, DELIVERY_STATUS_LABEL[d.status], d.receivedDate, d.notes]),
    ),
    sheet(
      "deliveryItems",
      ["No. Surat Jalan", "Project ID", "Item", "Qty kirim", "Qty diterima", "Reject", "Link foto"],
      deliveryItems.map((d) => [d.delivery.code, d.projectItem.project.code, itemName(d.projectItem), d.qty, d.receivedQty, d.rejectQty, d.photoUrl]),
    ),
    sheet(
      "invoices",
      ["No. Invoice", "Tanggal", "Jatuh tempo", "Pelanggan", "Status", "Subtotal", "DP dipotong", "Cashback", "Total tagihan", "Dibayar", "Catatan"],
      invoices.map((inv) => {
        const t = invoiceTotals(inv);
        return [inv.code, inv.date, inv.dueDate, inv.customer.name, inv.status === "TERBIT" ? "Terbit" : "Draft", t.subtotal, t.dp, inv.cashback, t.total, t.paid, inv.notes];
      }),
    ),
    sheet(
      "invoiceProjects",
      ["No. Invoice", "Project ID", "DP dipotong"],
      invoiceProjects.map((ip) => [ip.invoice.code, ip.project.code, ip.dpDeducted]),
    ),
    sheet(
      "invoiceItems",
      ["No. Invoice", "Project ID", "Item", "Qty", "Harga satuan", "Total"],
      invoiceItems.map((ii) => [ii.invoice.code, ii.projectItem.project.code, itemName(ii.projectItem), ii.qty, ii.unitPrice, ii.total]),
    ),
    sheet(
      "payments",
      ["Tanggal", "Pelanggan", "Jenis", "Project ID", "No. Invoice", "Nominal", "Metode", "Catatan"],
      payments.map((p) => [p.date, p.customer.name, PAYMENT_TYPE_LABEL[p.type], p.project?.code ?? null, p.invoice?.code ?? null, p.amount, p.method, p.notes]),
    ),
    sheet(
      "expenses",
      ["Tanggal", "Kategori", "Deskripsi", "Nominal", "Sumber", "Project ID", "Gaji", "Retur"],
      expenses.map((e) => [
        e.date, e.category, e.description, e.amount, e.source === "MANUAL" ? "Manual" : e.source === "PAYROLL" ? "Gaji" : "Retur", e.project?.code ?? null, e.payroll?.code ?? null, e.return?.code ?? null,
      ]),
    ),
    sheet(
      "cashAdjustments",
      ["Tanggal", "Saldo di aplikasi", "Saldo sebenarnya", "Selisih", "Catatan"],
      cashAdjustments.map((a) => [a.date, a.recordedBalance, a.actualBalance, a.amount, a.notes]),
    ),
    sheet(
      "purchases",
      ["No. Pembelian", "Tanggal", "Supplier", "Total", "Catatan"],
      purchases.map((p) => [p.code, p.date, p.supplier.name, p.items.reduce((s, i) => s + i.total, 0), p.notes]),
    ),
    sheet(
      "purchaseItems",
      ["No. Pembelian", "Bahan", "Jumlah", "Satuan", "Harga satuan", "Total"],
      purchaseItems.map((i) => [i.purchase.code, i.material.name, i.qty, i.material.unit, i.unitPrice, i.total]),
    ),
    sheet(
      "supplierPayments",
      ["No. Pembelian", "Supplier", "Tanggal bayar", "Jumlah", "Cara bayar", "Catatan"],
      supplierPayments.map((sp) => [sp.purchase.code, sp.purchase.supplier.name, sp.date, sp.amount, sp.method, sp.notes]),
    ),
    sheet(
      "stockMoves",
      ["Tanggal", "Bahan", "Satuan", "Jenis", "Jumlah", "Harga satuan", "Sumber", "Catatan"],
      realMoves.map((m) => [
        m.date, m.material.name, m.material.unit, MOVE_TYPE_LABEL[m.type], m.qty, m.unitPrice,
        m.purchaseItem?.purchase.code ?? m.projectCost?.project.code ?? m.return?.code ?? "Opname / penyesuaian", m.notes,
      ]),
    ),
    sheet(
      "payrolls",
      ["Kode gaji", "Periode mulai", "Periode selesai", "Tanggal bayar", "Total dibayar", "Catatan"],
      payrolls.map((p) => [p.code, p.periodStart, p.periodEnd, p.payDate, p.lines.reduce((s, l) => s + l.total, 0), p.notes]),
    ),
    sheet(
      "payrollLines",
      ["Kode gaji", "Karyawan", "Qty borongan", "Upah borongan", "Hari hadir", "Upah harian", "Jam lembur", "Upah lembur", "Uang makan", "Tunjangan", "Potongan", "Total", "Catatan"],
      payrollLines.map((l) => [
        l.payroll.code, l.employee.name, l.pieceQty, l.pieceAmount, l.days, l.dailyAmount, l.overtimeHours, l.overtimeAmount, l.mealAmount, l.allowance, l.deduction, l.total, l.notes,
      ]),
    ),
    sheet(
      "budgets",
      ["Tahun", "Bulan", "Kategori", "Anggaran"],
      budgets.map((b) => [b.year, BULAN[b.month - 1] ?? b.month, b.category, b.amount]),
    ),
  ];
  const counts = Object.fromEntries(sheets.map((s) => [s.key, s.rows.length])) as Record<TableKey, number>;

  // ── 6. Saldo yang dibawa ──
  // Kas: hanya transaksi yang memang dihitung Arus Kas (sejak tanggal saldo awal).
  const openingDate = setting?.openingCashDate ?? null;
  const inLedger = (d: Date) => openingDate !== null && d >= openingDate;
  const cash =
    payments.filter((p) => inLedger(p.date)).reduce((s, p) => s + p.amount, 0) -
    expenses.filter((e) => inLedger(e.date)).reduce((s, e) => s + e.amount, 0) -
    supplierPayments.filter((sp) => inLedger(sp.date)).reduce((s, sp) => s + sp.amount, 0) +
    cashAdjustments.filter((a) => inLedger(a.date)).reduce((s, a) => s + a.amount, 0);

  const stockByMaterial = new Map<string, { materialId: string; name: string; unit: string; qty: number }>();
  for (const m of stockMoves) {
    const row = stockByMaterial.get(m.materialId) ?? { materialId: m.materialId, name: m.material.name, unit: m.material.unit, qty: 0 };
    row.qty += signedQty(m);
    stockByMaterial.set(m.materialId, row);
  }
  const stock = [...stockByMaterial.values()]
    .map((s) => ({ ...s, qty: roundQty(s.qty) }))
    .filter((s) => s.qty !== 0)
    .sort((a, b) => (a.materialId < b.materialId ? -1 : 1));

  const revenueByCustomer = new Map<string, { customerId: string; name: string; amount: number }>();
  for (const { project: p, summary: s } of projects) {
    const row = revenueByCustomer.get(p.customerId) ?? { customerId: p.customerId, name: p.customer.name, amount: 0 };
    row.amount += s.omset;
    revenueByCustomer.set(p.customerId, row);
  }
  const revenue = [...revenueByCustomer.values()].filter((r) => r.amount !== 0).sort((a, b) => (a.customerId < b.customerId ? -1 : 1));

  // ── 7. Ringkasan per bulan dari data yang dihapus ──
  const months = new Map<string, PurgeSet["monthly"][number]>();
  const monthOf = (d: Date) => {
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const row = months.get(key) ?? { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, omset: 0, hpp: 0, opex: 0, cashIn: 0, cashOut: 0 };
    months.set(key, row);
    return row;
  };
  for (const { project: p, summary: s } of projects) {
    const m = monthOf(p.entryDate);
    m.omset += s.omset;
    m.hpp += s.hpp;
  }
  for (const e of expenses) {
    const m = monthOf(e.date);
    m.cashOut += e.amount;
    if (e.category !== LABOR_IN_HPP_CATEGORY) m.opex += e.amount;
  }
  for (const p of payments) monthOf(p.date).cashIn += p.amount;
  for (const sp of supplierPayments) monthOf(sp.date).cashOut += sp.amount;
  for (const a of cashAdjustments) {
    if (a.amount > 0) monthOf(a.date).cashIn += a.amount;
    else monthOf(a.date).cashOut -= a.amount;
  }
  const monthly = [...months.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v);

  // ── 8. Sidik jari isi ──
  const raw: Record<TableKey, object[]> = {
    projects: projects.map((p) => p.project),
    projectItems: items,
    projectCosts: costs,
    tariffChanges: tariffs,
    cuttings,
    workLogs,
    attendances,
    returns,
    deliveries,
    deliveryItems,
    invoices,
    invoiceProjects,
    invoiceItems,
    payments,
    expenses,
    cashAdjustments,
    purchases,
    purchaseItems,
    supplierPayments,
    stockMoves,
    payrolls,
    payrollLines,
    budgets,
  };
  const hash = createHash("sha256");
  hash.update(cutoff.toISOString());
  for (const key of TABLE_KEYS) {
    const rows = raw[key].map(scalars).sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
    hash.update(`\n${key}:${JSON.stringify(rows)}`);
  }
  hash.update(`\ndetach:${JSON.stringify(detach.map((d) => d.id))}`);
  hash.update(`\ncarry:${JSON.stringify({ cash, stock, revenue })}`);

  return {
    cutoff,
    blockers,
    held: held.sort((a, b) => (a.code < b.code ? -1 : 1)),
    heldPurchases,
    activeLeft,
    ids,
    detachedLogs: detach.length,
    rolledCarry: stockMoves.length - realMoves.length,
    sheets,
    counts,
    total: Object.values(counts).reduce((s, n) => s + n, 0),
    carry: { cash, stock, revenue },
    monthly,
    fingerprint: hash.digest("hex"),
  };
}

// ───────────────────────────── Penghapusan ─────────────────────────────

/** Angka yang TIDAK boleh berubah karena penghapusan, plus jumlah baris tiap tabel. */
export type Invariants = {
  counts: Record<TableKey, number>;
  cash: number;
  stock: Map<string, number>;
  revenue: Map<string, number>;
  unpaidLogs: { count: number; total: number };
  unpaidAttendance: number;
};

export async function snapshotInvariants(tx: DbClient): Promise<Invariants> {
  const counts: Record<TableKey, number> = {
    projects: await tx.project.count(),
    projectItems: await tx.projectItem.count(),
    projectCosts: await tx.projectCost.count(),
    tariffChanges: await tx.tariffChange.count(),
    cuttings: await tx.cutting.count(),
    workLogs: await tx.workLog.count(),
    attendances: await tx.attendance.count(),
    returns: await tx.return.count(),
    deliveries: await tx.delivery.count(),
    deliveryItems: await tx.deliveryItem.count(),
    invoices: await tx.invoice.count(),
    invoiceProjects: await tx.invoiceProject.count(),
    invoiceItems: await tx.invoiceItem.count(),
    payments: await tx.payment.count(),
    expenses: await tx.expense.count(),
    cashAdjustments: await tx.cashAdjustment.count(),
    purchases: await tx.purchase.count(),
    purchaseItems: await tx.purchaseItem.count(),
    supplierPayments: await tx.supplierPayment.count(),
    stockMoves: await tx.stockMove.count(),
    payrolls: await tx.payroll.count(),
    payrollLines: await tx.payrollLine.count(),
    budgets: await tx.budget.count(),
  };

  // Saldo kas keseluruhan, dihitung seperti cashBalanceAt() tetapi lewat client transaksi.
  const s = await tx.setting.findUnique({ where: { id: 1 } });
  let cash = (s?.openingCashBalance ?? 0) + (s?.archivedCashNet ?? 0);
  if (s) {
    const since = { gte: s.openingCashDate };
    const [cashIn, expense, purchase, adjustment] = await Promise.all([
      tx.payment.aggregate({ where: { date: since }, _sum: { amount: true } }),
      tx.expense.aggregate({ where: { date: since }, _sum: { amount: true } }),
      tx.supplierPayment.aggregate({ where: { date: since }, _sum: { amount: true } }),
      tx.cashAdjustment.aggregate({ where: { date: since }, _sum: { amount: true } }),
    ]);
    cash +=
      (cashIn._sum.amount ?? 0) - (expense._sum.amount ?? 0) - (purchase._sum.amount ?? 0) + (adjustment._sum.amount ?? 0);
  }

  const [materials, moveSums, customers, itemRows, logs, unpaidAttendance] = await Promise.all([
    tx.material.findMany({ select: { id: true, openingStock: true } }),
    tx.stockMove.groupBy({ by: ["materialId", "type"], _sum: { qty: true } }),
    tx.customer.findMany({ select: { id: true, archivedRevenue: true } }),
    tx.projectItem.findMany({ select: { qty: true, unitPrice: true, project: { select: { customerId: true } } } }),
    tx.workLog.aggregate({ where: { payrollId: null }, _count: true, _sum: { total: true } }),
    tx.attendance.count({ where: { payrollId: null } }),
  ]);
  const stock = new Map(materials.map((m) => [m.id, m.openingStock]));
  for (const g of moveSums) stock.set(g.materialId, (stock.get(g.materialId) ?? 0) + signedQty({ type: g.type, qty: g._sum.qty ?? 0 }));
  for (const [id, qty] of stock) stock.set(id, roundQty(qty));
  const revenue = new Map(customers.map((c) => [c.id, c.archivedRevenue]));
  for (const i of itemRows) revenue.set(i.project.customerId, (revenue.get(i.project.customerId) ?? 0) + i.qty * i.unitPrice);

  return { counts, cash, stock, revenue, unpaidLogs: { count: logs._count, total: logs._sum.total ?? 0 }, unpaidAttendance };
}

/** Lempar PurgeError bila penghapusan mengubah sesuatu yang seharusnya tetap. Dipanggil sebelum transaksi di-commit. */
export function assertInvariants(before: Invariants, after: Invariants, set: PurgeSet) {
  const problems: string[] = [];
  for (const key of TABLE_KEYS) {
    // Mutasi stok: baris saldo arsip lama ikut terhapus, lalu baris saldo baru ditambahkan.
    const expected = set.counts[key] + (key === "stockMoves" ? set.rolledCarry - set.carry.stock.length : 0);
    const actual = before.counts[key] - after.counts[key];
    if (actual !== expected) problems.push(`${TABLE_LABEL[key]}: seharusnya berkurang ${expected}, ternyata ${actual}`);
  }
  if (before.cash !== after.cash) problems.push(`saldo kas berubah dari ${before.cash} menjadi ${after.cash}`);
  for (const [id, qty] of before.stock) {
    if (Math.abs(qty - (after.stock.get(id) ?? 0)) > 0.0005) problems.push(`stok bahan ${id} berubah dari ${qty} menjadi ${after.stock.get(id)}`);
  }
  for (const [id, amount] of before.revenue) {
    if (amount !== (after.revenue.get(id) ?? 0)) problems.push(`omzet pelanggan ${id} berubah dari ${amount} menjadi ${after.revenue.get(id)}`);
  }
  if (before.unpaidLogs.count !== after.unpaidLogs.count || before.unpaidLogs.total !== after.unpaidLogs.total) {
    problems.push("laporan kerja yang belum digaji berubah");
  }
  if (before.unpaidAttendance !== after.unpaidAttendance) problems.push("absensi yang belum digaji berubah");
  if (problems.length) throw new PurgeError(`Penghapusan dibatalkan karena hasilnya tidak sesuai: ${problems.join("; ")}.`);
}

/**
 * Hapus semua baris di `set`, lalu catat saldo yang dibawa. WAJIB di dalam transaksi.
 *
 * Urutan tidak boleh diubah sembarangan. Relasi gaji → laporan kerja/absensi dan proyek → pembayaran memakai
 * SET NULL, bukan RESTRICT: kalau induknya dihapus lebih dulu, database tidak menolak, tetapi laporan kerja
 * diam-diam menjadi "belum digaji" dan akan terbayar lagi di gaji berikutnya.
 */
export async function executePurge(tx: Prisma.TransactionClient, set: PurgeSet) {
  const { cutoff, ids } = set;
  const w = selectors(cutoff, ids);
  const label = `Saldo data yang dihapus (arsip s.d. ${formatDate(cutoff)})`;

  // 1. Laporan kerja proyek yang dihapus tetapi gajinya ditahan: lepas dari proyek, nama item pindah ke catatan,
  //    supaya rincian slip gaji lama tetap sama dengan totalnya.
  if (ids.projects.length) {
    const purgedPayrolls = ids.payrolls.length ? ids.payrolls : [""];
    const detached = await tx.$executeRaw`
      UPDATE "work_logs" AS w
      SET "notes" = concat_ws(' · ', '[arsip] ' || split_part(p."code", '/', 1) || ' ' || concat_ws(' ', i."name", i."color", i."size"), w."notes"),
          "projectItemId" = NULL
      FROM "project_items" AS i
      JOIN "projects" AS p ON p."id" = i."projectId"
      WHERE w."projectItemId" = i."id"
        AND p."id" IN (${Prisma.join(ids.projects)})
        AND w."payrollId" IS NOT NULL
        AND w."payrollId" NOT IN (${Prisma.join(purgedPayrolls)})`;
    if (detached !== set.detachedLogs) throw new PurgeError("Data laporan kerja berubah saat menghapus. Unduh ulang arsipnya.");
  }

  // 2. Anak gaji dulu, baru gajinya (lihat catatan urutan di atas).
  await tx.workLog.deleteMany({ where: w.workLogs });
  await tx.attendance.deleteMany({ where: w.attendances });
  await tx.payroll.deleteMany({ where: w.payrolls }); // cascade: baris gaji, pengeluaran gaji

  // 3. Dokumen proyek. Pembayaran dulu (SET NULL ke invoice & proyek).
  await tx.payment.deleteMany({ where: w.payments });
  await tx.invoice.deleteMany({ where: w.invoices }); // cascade: item invoice, DP invoice
  await tx.delivery.deleteMany({ where: w.deliveries }); // cascade: item surat jalan
  await tx.return.deleteMany({ where: w.returns }); // cascade: pengeluaran retur, mutasi stok retur

  // 4. Pengeluaran manual sebelum proyek (SET NULL ke proyek), lalu proyek, pembelian, mutasi lepas.
  await tx.expense.deleteMany({ where: w.manualExpenses });
  await tx.cashAdjustment.deleteMany({ where: w.cashAdjustments });
  await tx.project.deleteMany({ where: w.projects }); // cascade: item, cutting, biaya + mutasinya, riwayat tarif
  await tx.purchase.deleteMany({ where: w.purchases }); // cascade: item pembelian + mutasinya, pembayaran supplier
  await tx.stockMove.deleteMany({ where: w.looseMoves });
  await tx.budget.deleteMany({ where: w.budgets });

  // 5. Saldo yang dibawa. Sengaja TIDAK menulis ke openingCashBalance / openingStock: kedua kolom itu ikut
  //    tersimpan ulang setiap form Pengaturan/Bahan disimpan, dan tidak boleh bernilai negatif.
  if (set.carry.stock.length) {
    await tx.stockMove.createMany({
      data: set.carry.stock.map((s) => ({
        materialId: s.materialId,
        date: cutoff,
        type: "ADJUST" as const,
        qty: s.qty,
        notes: label,
        archiveCarry: true,
      })),
    });
  }
  await tx.setting.update({ where: { id: 1 }, data: { purgedUntil: cutoff, archivedCashNet: { increment: set.carry.cash } } });
  for (const r of set.carry.revenue) {
    await tx.customer.update({ where: { id: r.customerId }, data: { archivedRevenue: { increment: r.amount } } });
  }
}
