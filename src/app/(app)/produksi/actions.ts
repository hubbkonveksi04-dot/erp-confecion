"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { archivedError, closedError } from "@/lib/archive";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { parseDate } from "@/lib/dates";
import {
  type FormState,
  dateString,
  failure,
  formValues,
  invalid,
  money,
  optionalText,
  requiredText,
  success,
} from "@/lib/form";

// ── Cutting ──

const cuttingSchema = z.object({
  date: dateString,
  projectItemId: z.string().min(1, "Pilih item"),
  qty: money(1_000_000).refine((n) => n > 0, "Qty minimal 1"),
  notes: optionalText(300),
});

export async function saveCutting(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const values = formValues(formData);
  const parsed = cuttingSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const item = await db.projectItem.findUnique({ where: { id: parsed.data.projectItemId } });
  if (!item) return failure("Item tidak ditemukan.", values);
  const locked = await archivedError({ itemIds: [item.id] });
  if (locked) return failure(locked, values);
  await db.cutting.create({ data: { ...parsed.data, date: parseDate(parsed.data.date) } });
  revalidatePath("/produksi/cutting");
  revalidatePath(`/proyek/${item.projectId}`);
  return success("Hasil cutting dicatat.");
}

export async function deleteCutting(id: string): Promise<FormState> {
  await requireUser();
  const cutting = await db.cutting.findUnique({ where: { id }, select: { projectItemId: true } });
  if (!cutting) return failure("Catatan cutting tidak ditemukan.");
  const locked = await archivedError({ itemIds: [cutting.projectItemId] });
  if (locked) return failure(locked);
  await db.cutting.delete({ where: { id } });
  revalidatePath("/produksi/cutting");
  return success("Catatan cutting dihapus.");
}

// ── Laporan Kerja Harian ──

const workLogSchema = z.object({
  id: z.string().optional(),
  date: dateString,
  employeeId: z.string().min(1, "Pilih karyawan"),
  workType: requiredText(60),
  projectItemId: z
    .string()
    .optional()
    .transform((v) => v || null),
  qty: money(100_000).refine((n) => n > 0, "Qty minimal 1"),
  rejectQty: money(100_000),
  rate: money(10_000_000),
  notes: optionalText(300),
});

export async function saveWorkLog(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const values = formValues(formData);
  const parsed = workLogSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const { id, date, ...data } = parsed.data;

  const existing = id ? await db.workLog.findUnique({ where: { id } }) : null;
  if (id) {
    if (!existing) return failure("Laporan tidak ditemukan.");
    if (existing.payrollId) return failure("Laporan sudah masuk gaji yang dibayar, tidak bisa diubah.");
  }
  const blocked =
    (await closedError(parseDate(date), existing?.date)) ??
    (await archivedError({ itemIds: [data.projectItemId, existing?.projectItemId] }));
  if (blocked) return failure(blocked, values);
  const payload = { ...data, date: parseDate(date), total: data.qty * data.rate };
  if (id) await db.workLog.update({ where: { id }, data: payload });
  else await db.workLog.create({ data: payload });

  revalidatePath("/produksi/laporan-kerja");
  return success(id ? "Laporan kerja diperbarui." : "Laporan kerja dicatat.");
}

export async function deleteWorkLog(id: string): Promise<FormState> {
  await requireUser();
  const log = await db.workLog.findUnique({ where: { id } });
  if (!log) return failure("Laporan tidak ditemukan.");
  if (log.payrollId) return failure("Laporan sudah masuk gaji yang dibayar, tidak bisa dihapus.");
  await db.workLog.delete({ where: { id } });
  revalidatePath("/produksi/laporan-kerja");
  return success("Laporan kerja dihapus.");
}

// ── Absensi (karyawan harian) ──

const attendanceRow = z.object({
  employeeId: z.string().min(1),
  days: z.coerce.number().refine((n) => [0, 0.5, 1].includes(n), "Hadir harus 0, ½, atau 1"),
  overtimeHours: z.coerce.number().min(0).max(24),
  mealAllowance: z.coerce.number().int().min(0).max(1_000_000),
  notes: z.string().trim().max(200).optional(),
});

export async function saveAttendance(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const values = formValues(formData);
  const date = dateString.safeParse(values.date);
  if (!date.success) return failure("Tanggal tidak valid.");
  let rows: unknown;
  try {
    rows = JSON.parse(values.rows ?? "[]");
  } catch {
    return failure("Data absensi tidak valid.");
  }
  const parsed = z.array(attendanceRow).safeParse(rows);
  if (!parsed.success) return failure(parsed.error.issues[0].message);
  const day = parseDate(date.data);
  const closed = await closedError(day);
  if (closed) return failure(closed);

  const locked = await db.attendance.findMany({ where: { date: day, payrollId: { not: null } }, select: { employeeId: true } });
  const lockedIds = new Set(locked.map((l) => l.employeeId));

  await db.$transaction(async (tx) => {
    for (const r of parsed.data) {
      if (lockedIds.has(r.employeeId)) continue;
      const empty = r.days === 0 && r.overtimeHours === 0 && r.mealAllowance === 0 && !r.notes;
      if (empty) {
        await tx.attendance.deleteMany({ where: { employeeId: r.employeeId, date: day } });
        continue;
      }
      const data = { days: r.days, overtimeHours: r.overtimeHours, mealAllowance: r.mealAllowance, notes: r.notes || null };
      await tx.attendance.upsert({
        where: { employeeId_date: { employeeId: r.employeeId, date: day } },
        update: data,
        create: { ...data, employeeId: r.employeeId, date: day },
      });
    }
  });
  revalidatePath("/produksi/absensi");
  return success(`Absensi ${date.data} disimpan.`);
}
