import "server-only";
import type { Prisma } from "@prisma/client";
import { type DbClient, db } from "./db";

/** Tarif jahit yang berlaku untuk item: override item, atau tarif proyek. */
export const effectiveRate = (item: { sewingRate: number | null }, project: { sewingRate: number }) =>
  item.sewingRate ?? project.sewingRate;

/** Jenis pekerjaan yang dihitung sebagai "qty produksi" (barang selesai dijahit). */
export const PRODUCTION_WORK_TYPE = "Jahit";

const projectInclude = {
  customer: { select: { id: true, name: true } },
  items: {
    orderBy: { sortOrder: "asc" },
    include: {
      workLogs: { select: { qty: true, total: true, workType: true, rejectQty: true } },
      cuttings: { select: { qty: true } },
      deliveryItems: { select: { qty: true } },
      invoiceItems: { select: { qty: true, invoice: { select: { status: true } } } },
    },
  },
  costs: { select: { total: true, category: true } },
  payments: { select: { type: true, amount: true } },
  invoiceProjects: { select: { dpDeducted: true } },
} satisfies Prisma.ProjectInclude;

export type ProjectWithRelations = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;

export function summarizeItem(item: ProjectWithRelations["items"][number], project: { sewingRate: number }) {
  const rate = effectiveRate(item, project);
  const laborActual = item.workLogs.reduce((s, l) => s + l.total, 0);
  const produced = item.workLogs.filter((l) => l.workType === PRODUCTION_WORK_TYPE).reduce((s, l) => s + l.qty, 0);
  const remaining = Math.max(item.qty - produced, 0);
  return {
    rate,
    subtotal: item.qty * item.unitPrice,
    cut: item.cuttings.reduce((s, c) => s + c.qty, 0),
    produced,
    shipped: item.deliveryItems.reduce((s, d) => s + d.qty, 0),
    invoiced: item.invoiceItems.reduce((s, i) => s + i.qty, 0),
    /** Upah aktual dari laporan kerja + estimasi (sisa qty belum dijahit × tarif). */
    labor: laborActual + remaining * rate,
    laborIsEstimate: remaining > 0,
  };
}

export function summarizeProject(p: ProjectWithRelations) {
  const items = p.items.map((i) => ({ item: i, ...summarizeItem(i, p) }));
  const qty = items.reduce((s, i) => s + i.item.qty, 0);
  const omset = items.reduce((s, i) => s + i.subtotal, 0);
  const labor = items.reduce((s, i) => s + i.labor, 0);
  const otherCosts = p.costs.reduce((s, c) => s + c.total, 0);
  const hpp = labor + otherCosts;
  const dp = p.payments.filter((x) => x.type === "DP").reduce((s, x) => s + x.amount, 0);
  const directPaid = p.payments.reduce((s, x) => s + x.amount, 0);
  return {
    items,
    qty,
    omset,
    labor,
    laborIsEstimate: items.some((i) => i.laborIsEstimate),
    otherCosts,
    hpp,
    profit: omset - hpp,
    hppPerPcs: qty ? Math.round(hpp / qty) : 0,
    dp,
    dpDeducted: p.invoiceProjects.reduce((s, x) => s + x.dpDeducted, 0),
    directPaid,
    produced: items.reduce((s, i) => s + i.produced, 0),
    shipped: items.reduce((s, i) => s + i.shipped, 0),
    invoiced: items.reduce((s, i) => s + i.invoiced, 0),
    articles: [...new Set(p.items.map((i) => i.name))],
    fabrics: [...new Set(p.items.map((i) => i.fabric).filter(Boolean))] as string[],
  };
}

export type ProjectSummary = ReturnType<typeof summarizeProject>;

export async function getProjects(where: Prisma.ProjectWhereInput = {}, client: DbClient = db) {
  const projects = await client.project.findMany({
    where,
    include: projectInclude,
    orderBy: [{ entryDate: "desc" }, { code: "desc" }],
  });
  return projects.map((p) => ({ project: p, summary: summarizeProject(p) }));
}

export async function getProject(id: string) {
  const p = await db.project.findUnique({ where: { id }, include: projectInclude });
  return p ? { project: p, summary: summarizeProject(p) } : null;
}
