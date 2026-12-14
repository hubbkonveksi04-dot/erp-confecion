"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { archivedError, loadProjectFacts } from "@/lib/archive";
import { codes } from "@/lib/codes";
import { db } from "@/lib/db";
import { requireRole, requireUser } from "@/lib/dal";
import { parseDate } from "@/lib/dates";
import {
  type FormState,
  dateString,
  decimal,
  failure,
  formValues,
  invalid,
  money,
  optionalDate,
  optionalText,
  requiredText,
  success,
} from "@/lib/form";

const itemSchema = z.object({
  id: z.string().optional(),
  productId: z.string().nullish().transform((v) => v || null),
  name: z.string().trim().min(1, "Nama item wajib diisi").max(120),
  fabric: z.string().trim().max(60).nullish().transform((v) => v || null),
  color: z.string().trim().max(60).nullish().transform((v) => v || null),
  size: z.string().trim().max(30).nullish().transform((v) => v || null),
  qty: z.coerce.number().int("Qty harus bilangan bulat").min(1, "Qty minimal 1").max(1_000_000),
  unitPrice: z.coerce.number().int().min(0, "Harga tidak boleh negatif").max(100_000_000),
  sewingRate: z
    .union([z.literal(""), z.null(), z.coerce.number().int().min(0).max(10_000_000)])
    .transform((v) => (v === "" || v === null ? null : v)),
});

const projectSchema = z.object({
  id: z.string().optional(),
  customerId: z.string().min(1, "Pilih pelanggan"),
  pic: optionalText(100),
  entryDate: dateString,
  deadline: optionalDate,
  service: z.enum(["CMT", "FOB"]),
  status: z.enum(["NEGOSIASI", "WAITING_LIST", "PRODUKSI", "SELESAI", "DIKIRIM"]),
  sewingRate: money(10_000_000),
  notes: optionalText(2000),
  tariffReason: optionalText(300),
  updateLogs: z.string().optional(),
});

type ItemInput = z.infer<typeof itemSchema>;

function parseItems(raw: string | undefined): { items?: ItemInput[]; error?: string } {
  let data: unknown;
  try {
    data = JSON.parse(raw ?? "[]");
  } catch {
    return { error: "Data item tidak valid." };
  }
  const parsed = z.array(itemSchema).min(1, "Tambahkan minimal satu item.").max(200).safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const row = typeof issue.path[0] === "number" ? `Baris ${issue.path[0] + 1}: ` : "";
    return { error: `${row}${issue.message}` };
  }
  return { items: parsed.data };
}

export async function saveProject(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = projectSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const { items, error } = parseItems(values.items);
  if (error || !items) return failure(error ?? "Item tidak valid.", values);

  const { id, tariffReason, updateLogs, entryDate, deadline, ...rest } = parsed.data;
  const data = { ...rest, entryDate: parseDate(entryDate), deadline: deadline ? parseDate(deadline) : null };

  if (!id) {
    const created = await db.$transaction(async (tx) =>
      tx.project.create({
        data: {
          ...data,
          code: await codes.project(tx, data.entryDate),
          items: { create: items.map((i, idx) => ({ ...i, id: undefined, sortOrder: idx })) },
        },
      }),
    );
    revalidatePath("/proyek");
    redirect(`/proyek/${created.id}`);
  }

  const locked = await archivedError({ projectIds: [id] });
  if (locked) return failure(locked, values);

  const existing = await db.project.findUnique({
    where: { id },
    include: {
      items: {
        include: {
          _count: { select: { workLogs: true, cuttings: true, deliveryItems: true, invoiceItems: true, returns: true } },
        },
      },
      _count: { select: { invoiceProjects: true } },
    },
  });
  if (!existing) return failure("Proyek tidak ditemukan.");

  if (existing.customerId !== data.customerId && existing._count.invoiceProjects > 0) {
    return failure("Pelanggan tidak bisa diganti karena proyek sudah masuk invoice.", values);
  }

  const keptIds = new Set(items.map((i) => i.id).filter(Boolean));
  const removed = existing.items.filter((i) => !keptIds.has(i.id));
  const blocked = removed.filter((i) => Object.values(i._count).some((n) => n > 0));
  if (blocked.length) {
    return failure(
      `Item tidak bisa dihapus karena sudah punya data produksi/pengiriman/invoice: ${blocked
        .map((i) => `${i.name} ${i.size ?? ""}`.trim())
        .join(", ")}.`,
      values,
    );
  }

  // Deteksi perubahan tarif jahit (proyek dan/atau override per item).
  const changes: { projectItemId: string | null; oldRate: number | null; newRate: number | null }[] = [];
  if (existing.sewingRate !== data.sewingRate) {
    changes.push({ projectItemId: null, oldRate: existing.sewingRate, newRate: data.sewingRate });
  }
  const rateUpdates: { itemId: string; oldRate: number; newRate: number }[] = [];
  for (const input of items) {
    const old = existing.items.find((i) => i.id === input.id);
    if (!old) continue;
    if (old.sewingRate !== input.sewingRate) {
      changes.push({ projectItemId: old.id, oldRate: old.sewingRate, newRate: input.sewingRate });
    }
    const oldEff = old.sewingRate ?? existing.sewingRate;
    const newEff = input.sewingRate ?? data.sewingRate;
    if (oldEff !== newEff) rateUpdates.push({ itemId: old.id, oldRate: oldEff, newRate: newEff });
  }

  let updatedLogs = 0;
  await db.$transaction(async (tx) => {
    await tx.project.update({ where: { id }, data });
    for (const [idx, { id: itemId, ...item }] of items.entries()) {
      if (itemId && existing.items.some((i) => i.id === itemId)) {
        await tx.projectItem.update({ where: { id: itemId }, data: { ...item, sortOrder: idx } });
      } else {
        await tx.projectItem.create({ data: { ...item, projectId: id, sortOrder: idx } });
      }
    }
    if (removed.length) await tx.projectItem.deleteMany({ where: { id: { in: removed.map((i) => i.id) } } });

    // Laporan kerja yang belum dibayar & masih memakai tarif lama ikut diperbarui (bila dicentang).
    if (updateLogs === "on") {
      for (const u of rateUpdates) {
        const logs = await tx.workLog.findMany({
          where: { projectItemId: u.itemId, payrollId: null, rate: u.oldRate },
          select: { id: true, qty: true },
        });
        for (const log of logs) {
          await tx.workLog.update({ where: { id: log.id }, data: { rate: u.newRate, total: log.qty * u.newRate } });
        }
        updatedLogs += logs.length;
      }
    }

    for (const [idx, c] of changes.entries()) {
      await tx.tariffChange.create({
        data: {
          projectId: id,
          ...c,
          userId: user.id,
          reason: tariffReason,
          updatedLogs: idx === 0 ? updatedLogs : 0,
        },
      });
    }
  });

  revalidatePath("/proyek");
  revalidatePath(`/proyek/${id}`);
  redirect(`/proyek/${id}?disimpan=${updatedLogs > 0 ? `tarif-${updatedLogs}` : "1"}`);
}

export async function deleteProject(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const p = await db.project.findUnique({
    where: { id },
    include: {
      _count: { select: { payments: true, invoiceProjects: true } },
      items: { select: { _count: { select: { workLogs: true, deliveryItems: true, returns: true } } } },
    },
  });
  if (!p) return failure("Proyek tidak ditemukan.");
  if (p.archivedAt) return failure("Proyek arsip tidak bisa dihapus dari sini. Pulihkan dulu, atau hapus lewat Pengaturan › Arsip Data.");
  const used =
    p._count.payments + p._count.invoiceProjects + p.items.reduce((s, i) => s + Object.values(i._count).reduce((a, b) => a + b, 0), 0);
  if (used > 0) return failure("Proyek sudah punya laporan kerja, pengiriman, invoice, atau pembayaran, jadi tidak bisa dihapus.");
  await db.project.delete({ where: { id } });
  revalidatePath("/proyek");
  return success(`Proyek ${p.code} dihapus.`);
}

const statusSchema = z.enum(["NEGOSIASI", "WAITING_LIST", "PRODUKSI", "SELESAI", "DIKIRIM"]);

export async function updateProjectStatus(id: string, status: string): Promise<FormState> {
  await requireUser();
  const parsed = statusSchema.safeParse(status);
  if (!parsed.success) return failure("Status tidak valid.");
  const locked = await archivedError({ projectIds: [id] });
  if (locked) return failure(locked);
  await db.project.update({ where: { id }, data: { status: parsed.data } });
  revalidatePath(`/proyek/${id}`);
  revalidatePath("/proyek");
  return success("Status proyek diperbarui.");
}

const progressSchema = z.enum(["CUTTING", "JAHIT", "OBRAS", "QC", "FINISHING", "SELESAI"]);

export async function updateItemProgress(itemId: string, progress: string): Promise<FormState> {
  await requireUser();
  const parsed = progressSchema.safeParse(progress);
  if (!parsed.success) return failure("Progres tidak valid.");
  const locked = await archivedError({ itemIds: [itemId] });
  if (locked) return failure(locked);
  const item = await db.projectItem.update({ where: { id: itemId }, data: { progress: parsed.data } });
  revalidatePath(`/proyek/${item.projectId}`);
  return success("Progres item diperbarui.");
}

// ── Biaya HPP (selain upah jahit, yang dihitung otomatis) ──

const costSchema = z.object({
  projectId: z.string().min(1),
  date: dateString,
  category: z.enum(["MATERIAL", "LABOR", "PACKAGING", "OTHER"]),
  materialId: z.string().optional().transform((v) => v || null),
  description: requiredText(200),
  qty: decimal(0.0001),
  unit: optionalText(20),
  unitPrice: money(),
});

export async function saveCost(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = costSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const { date, ...c } = parsed.data;
  const locked = await archivedError({ projectIds: [c.projectId] });
  if (locked) return failure(locked, values);
  const day = parseDate(date);
  const total = Math.round(c.qty * c.unitPrice);

  await db.$transaction(async (tx) => {
    const cost = await tx.projectCost.create({ data: { ...c, date: day, total } });
    // Bahan dari gudang: otomatis tercatat sebagai stok keluar.
    if (c.materialId) {
      await tx.stockMove.create({
        data: {
          materialId: c.materialId,
          date: day,
          type: "OUT",
          qty: c.qty,
          unitPrice: c.unitPrice,
          notes: `Pemakaian proyek: ${c.description}`,
          projectCostId: cost.id,
        },
      });
    }
  });
  revalidatePath(`/proyek/${c.projectId}`);
  return success("Biaya ditambahkan ke HPP.");
}

export async function deleteCost(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const existing = await db.projectCost.findUnique({ where: { id }, select: { projectId: true } });
  if (!existing) return failure("Biaya tidak ditemukan.");
  const locked = await archivedError({ projectIds: [existing.projectId] });
  if (locked) return failure(locked);
  const cost = await db.projectCost.delete({ where: { id } });
  revalidatePath(`/proyek/${cost.projectId}`);
  return success("Biaya dihapus (stok bahan dikembalikan bila ada).");
}

// ── Arsip: proyek tuntas disembunyikan dari daftar & pilihan form, dan dikunci dari perubahan ──

function revalidateArchive(id: string) {
  revalidatePath("/proyek");
  revalidatePath(`/proyek/${id}`);
  revalidatePath("/pengaturan/arsip");
}

export async function archiveProject(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const [facts] = await loadProjectFacts({ id });
  if (!facts) return failure("Proyek tidak ditemukan.");
  if (facts.archivedAt) return failure("Proyek ini sudah diarsipkan.");
  if (facts.hard.length) return failure(`Belum bisa diarsipkan: ${facts.hard.join("; ")}.`);
  await db.project.update({ where: { id }, data: { archivedAt: new Date() } });
  revalidateArchive(id);
  return success(`${facts.code} diarsipkan.`);
}

export async function restoreProject(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const p = await db.project.findUnique({ where: { id }, select: { code: true, archivedAt: true } });
  if (!p) return failure("Proyek tidak ditemukan.");
  if (!p.archivedAt) return failure("Proyek ini tidak sedang diarsipkan.");
  await db.project.update({ where: { id }, data: { archivedAt: null } });
  revalidateArchive(id);
  return success(`${p.code} dipulihkan ke daftar proyek aktif.`);
}
