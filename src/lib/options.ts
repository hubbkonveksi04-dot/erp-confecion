import "server-only";
import { db } from "./db";
import type { LookupGroupKey } from "./lookups";

export type Option = { value: string; label: string };

/** Nilai aktif suatu grup daftar pilihan, ditambah nilai yang sedang dipakai (agar data lama tetap tampil). */
export async function lookupOptions(group: LookupGroupKey, current?: (string | null | undefined)[]): Promise<Option[]> {
  const rows = await db.lookup.findMany({
    where: { group, active: true },
    orderBy: [{ sortOrder: "asc" }, { value: "asc" }],
    select: { value: true },
  });
  const values = rows.map((r) => r.value);
  for (const c of current ?? []) if (c && !values.includes(c)) values.push(c);
  return values.map((v) => ({ value: v, label: v }));
}

export async function customerOptions(): Promise<Option[]> {
  const rows = await db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  return rows.map((c) => ({ value: c.id, label: c.name }));
}

export async function supplierOptions(): Promise<Option[]> {
  const rows = await db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  return rows.map((s) => ({ value: s.id, label: `${s.name}${s.category ? ` · ${s.category}` : ""}` }));
}

export async function employeeOptions(): Promise<Option[]> {
  const rows = await db.employee.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  return rows.map((e) => ({ value: e.id, label: `${e.name}${e.position ? ` · ${e.position}` : ""}` }));
}

export async function materialOptions(): Promise<(Option & { unit: string; price: number })[]> {
  const rows = await db.material.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  return rows.map((m) => ({ value: m.id, label: `${m.name} (${m.unit})`, unit: m.unit, price: m.lastPrice }));
}

export type ItemOption = Option & { rate: number; qty: number; projectId: string; customerId: string };

/** Item proyek yang masih berjalan (bukan negosiasi/selesai/dikirim/arsip), ditambah item yang sedang dipakai. */
export async function projectItemOptions(includeIds: string[] = []): Promise<ItemOption[]> {
  const items = await db.projectItem.findMany({
    where: {
      OR: [{ project: { status: { in: ["WAITING_LIST", "PRODUKSI"] }, archivedAt: null } }, { id: { in: includeIds } }],
    },
    include: { project: { select: { id: true, code: true, sewingRate: true, customerId: true } } },
    orderBy: [{ project: { entryDate: "desc" } }, { sortOrder: "asc" }],
  });
  return items.map((i) => ({
    value: i.id,
    label: itemLabel(i, i.project.code),
    rate: i.sewingRate ?? i.project.sewingRate,
    qty: i.qty,
    projectId: i.project.id,
    customerId: i.project.customerId,
  }));
}

/** "HUBB-0003 · Dexter Hitam · Toyobo/Hitam/S (72 pcs)" */
export function itemLabel(
  i: { name: string; fabric: string | null; color: string | null; size: string | null; qty: number },
  projectCode: string,
) {
  const variant = [i.fabric, i.color, i.size].filter(Boolean).join("/");
  return `${projectCode.split("/")[0]} · ${i.name}${variant ? ` · ${variant}` : ""} (${i.qty} pcs)`;
}

export async function productOptions(): Promise<(Option & { price: number | null; fabric: string | null })[]> {
  const rows = await db.product.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  return rows.map((p) => ({ value: p.id, label: p.name, price: p.sellPrice, fabric: p.mainFabric }));
}
