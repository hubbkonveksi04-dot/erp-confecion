import "server-only";
import type { Prisma, ProjectStatus } from "@prisma/client";
import { invoiceTotals } from "./billing";
import { type DbClient, db } from "./db";
import { addDays, formatDate, monthRange, today } from "./dates";
import { formatRupiah } from "./format";
import { PROJECT_STATUS_LABEL } from "./labels";
import { getSettings } from "./settings";

/** "Arsipkan semua" hanya mengambil proyek yang sudah diam selama ini. */
export const ARCHIVE_IDLE_DAYS = 30;
/** Hapus permanen paling baru sampai akhir bulan ke-6 sebelum bulan berjalan (tren 6 bulan dashboard tetap utuh). */
export const PURGE_MIN_AGE_MONTHS = 6;

const RUNNING: ProjectStatus[] = ["WAITING_LIST", "PRODUKSI"];

const factsInclude = {
  customer: { select: { id: true, name: true } },
  items: {
    select: {
      id: true,
      qty: true,
      unitPrice: true,
      cuttings: { select: { date: true } },
      workLogs: { select: { date: true, payrollId: true, payroll: { select: { payDate: true, periodEnd: true } } } },
      returns: { select: { date: true, status: true } },
      deliveryItems: { select: { qty: true, delivery: { select: { id: true, date: true, receivedDate: true, status: true } } } },
      invoiceItems: { select: { qty: true, invoice: { select: { status: true } } } },
    },
  },
  costs: { select: { date: true } },
  payments: { select: { date: true, type: true, amount: true } },
  invoiceProjects: {
    select: {
      dpDeducted: true,
      invoice: {
        select: {
          id: true,
          code: true,
          date: true,
          status: true,
          cashback: true,
          items: { select: { total: true } },
          projects: { select: { projectId: true, dpDeducted: true } },
          payments: { select: { amount: true, date: true } },
        },
      },
    },
  },
} satisfies Prisma.ProjectInclude;

type ProjectForFacts = Prisma.ProjectGetPayload<{ include: typeof factsInclude }>;

export type ProjectFacts = {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  status: ProjectStatus;
  archivedAt: Date | null;
  qty: number;
  omset: number;
  /** Tanggal transaksi terakhir yang menyangkut proyek ini (termasuk tanggal bayar gaji & pelunasan invoice). */
  lastActivity: Date;
  /** Syarat wajib yang belum terpenuhi: proyek tidak boleh diarsipkan maupun dihapus. */
  hard: string[];
  /** Peringatan: boleh diarsipkan satu per satu, tapi tidak ikut "Arsipkan semua". */
  soft: string[];
  invoiceIds: string[];
  deliveryIds: string[];
  /** Proyek lain yang berada di invoice yang sama. */
  invoiceMates: string[];
};

function describe(p: ProjectForFacts): ProjectFacts {
  const invoices = p.invoiceProjects.map((ip) => ip.invoice);
  const deliveries = new Map<string, { date: Date; receivedDate: Date | null; status: string }>();
  for (const i of p.items) for (const d of i.deliveryItems) deliveries.set(d.delivery.id, d.delivery);

  const hard: string[] = [];
  if (RUNNING.includes(p.status)) hard.push(`status masih ${PROJECT_STATUS_LABEL[p.status]}`);
  const drafts = invoices.filter((i) => i.status === "DRAFT");
  if (drafts.length) hard.push(`invoice ${drafts.map((i) => i.code).join(", ")} masih draft`);
  for (const inv of invoices) {
    if (inv.status !== "TERBIT") continue;
    const { remaining } = invoiceTotals(inv);
    if (remaining > 0) hard.push(`invoice ${inv.code} belum lunas (sisa ${formatRupiah(remaining)})`);
  }
  const unpaidLogs = p.items.reduce((s, i) => s + i.workLogs.filter((l) => !l.payrollId).length, 0);
  if (unpaidLogs) hard.push(`${unpaidLogs} laporan kerja belum digaji`);

  const qty = p.items.reduce((s, i) => s + i.qty, 0);
  const shipped = p.items.reduce((s, i) => s + i.deliveryItems.reduce((a, d) => a + d.qty, 0), 0);
  const invoiced = p.items.reduce(
    (s, i) => s + i.invoiceItems.filter((x) => x.invoice.status === "TERBIT").reduce((a, x) => a + x.qty, 0),
    0,
  );
  const soft: string[] = [];
  if (p.status !== "NEGOSIASI") {
    if (shipped < qty) soft.push(`baru dikirim ${shipped} dari ${qty} pcs`);
    if (invoiced < shipped) soft.push(`baru ditagih ${invoiced} dari ${shipped} pcs yang dikirim`);
  }
  const dp = p.payments.filter((x) => x.type === "DP").reduce((s, x) => s + x.amount, 0);
  const dpDeducted = p.invoiceProjects.reduce((s, x) => s + x.dpDeducted, 0);
  if (dp > dpDeducted) soft.push(`DP ${formatRupiah(dp - dpDeducted)} belum dipotong di invoice`);
  if (p.items.some((i) => i.returns.some((r) => r.status === "MENUNGGU_BARANG" || r.status === "PROSES_PERBAIKAN"))) {
    soft.push("ada retur yang belum selesai");
  }
  if ([...deliveries.values()].some((d) => d.status === "DIKIRIM")) soft.push("ada surat jalan yang belum dikonfirmasi diterima");

  const dates: (Date | null | undefined)[] = [p.entryDate, ...p.costs.map((c) => c.date), ...p.payments.map((x) => x.date)];
  for (const i of p.items) {
    for (const c of i.cuttings) dates.push(c.date);
    for (const l of i.workLogs) dates.push(l.date, l.payroll?.payDate ?? l.payroll?.periodEnd);
    for (const r of i.returns) dates.push(r.date);
  }
  for (const d of deliveries.values()) dates.push(d.date, d.receivedDate);
  for (const inv of invoices) dates.push(inv.date, ...inv.payments.map((x) => x.date));
  const lastActivity = dates.reduce<Date>((max, d) => (d && d > max ? d : max), p.entryDate);

  return {
    id: p.id,
    code: p.code,
    customerId: p.customerId,
    customerName: p.customer.name,
    status: p.status,
    archivedAt: p.archivedAt,
    qty,
    omset: p.items.reduce((s, i) => s + i.qty * i.unitPrice, 0),
    lastActivity,
    hard,
    soft,
    invoiceIds: invoices.map((i) => i.id),
    deliveryIds: [...deliveries.keys()],
    invoiceMates: [...new Set(invoices.flatMap((i) => i.projects.map((x) => x.projectId)))].filter((id) => id !== p.id),
  };
}

/** Kondisi tiap proyek yang menentukan boleh-tidaknya diarsipkan / dihapus. */
export async function loadProjectFacts(where: Prisma.ProjectWhereInput, client: DbClient = db): Promise<ProjectFacts[]> {
  const projects = await client.project.findMany({ where, include: factsInclude, orderBy: [{ entryDate: "asc" }, { code: "asc" }] });
  return projects.map(describe);
}

/** Proyek yang aman diarsipkan sekaligus: sudah Dikirim, tanpa peringatan, dan diam ≥ ARCHIVE_IDLE_DAYS hari. */
export async function archiveCandidates(client: DbClient = db): Promise<ProjectFacts[]> {
  const idleBefore = addDays(today(), -ARCHIVE_IDLE_DAYS);
  const facts = await loadProjectFacts({ archivedAt: null, status: "DIKIRIM" }, client);
  return facts.filter((f) => f.hard.length === 0 && f.soft.length === 0 && f.lastActivity <= idleBefore);
}

/**
 * Pesan penolakan bila salah satu proyek (langsung atau lewat item-nya) sudah diarsipkan; null bila tidak ada.
 * Dipanggil di awal setiap server action yang menambah/mengubah/menghapus data proyek.
 */
export async function archivedError(
  ref: { projectIds?: (string | null | undefined)[]; itemIds?: (string | null | undefined)[] },
  client: DbClient = db,
): Promise<string | null> {
  const projectIds = (ref.projectIds ?? []).filter((v): v is string => Boolean(v));
  const itemIds = (ref.itemIds ?? []).filter((v): v is string => Boolean(v));
  if (!projectIds.length && !itemIds.length) return null;
  const rows = await client.project.findMany({
    where: {
      archivedAt: { not: null },
      OR: [{ id: { in: projectIds } }, { items: { some: { id: { in: itemIds } } } }],
    },
    select: { code: true },
    take: 3,
  });
  if (!rows.length) return null;
  return `Proyek ${rows.map((r) => r.code.split("/")[0]).join(", ")} sudah diarsipkan. Pulihkan dulu dari List Proyek › Arsip untuk mengubahnya.`;
}

/**
 * Pesan penolakan bila ada tanggal yang jatuh di periode yang sudah dihapus permanen; null bila aman.
 * Perlu karena bukti "sudah digaji" (absensi & laporan kerja lama) ikut terhapus: tanpa penjaga ini,
 * menyimpan ulang absensi di tanggal lama akan membuat hari itu dibayar dua kali.
 */
export async function closedError(...dates: (Date | null | undefined)[]): Promise<string | null> {
  const { purgedUntil } = await getSettings();
  if (!purgedUntil) return null;
  if (!dates.some((d) => d && d <= purgedUntil)) return null;
  return `Data sampai ${formatDate(purgedUntil)} sudah dihapus permanen, jadi tanggal di periode itu tidak bisa dipakai lagi.`;
}

/** Batas hapus (akhir bulan) untuk bulan tertentu. month: 1–12. */
export const cutoffOf = (year: number, month: number) => addDays(monthRange(year, month).end, -1);

/** Batas hapus paling baru yang diizinkan hari ini. */
export function latestCutoff(now: Date = today()): Date {
  return addDays(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - PURGE_MIN_AGE_MONTHS + 1, 1)), -1);
}

export function cutoffError(cutoff: Date, purgedUntil: Date | null): string | null {
  const latest = latestCutoff();
  if (cutoff > latest) {
    return `Batas paling baru yang diizinkan adalah ${formatDate(latest)} (data ${PURGE_MIN_AGE_MONTHS} bulan terakhir tidak bisa dihapus).`;
  }
  if (purgedUntil && cutoff <= purgedUntil) {
    return `Data sampai ${formatDate(purgedUntil)} sudah pernah dihapus. Pilih bulan setelahnya.`;
  }
  return null;
}
