"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { closedError } from "@/lib/archive";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { addDays, formatDate, parseDate, today } from "@/lib/dates";
import { cashBalanceAt } from "@/lib/finance";
import {
  type FormState,
  dateString,
  failure,
  fieldError,
  formValues,
  invalid,
  money,
  optionalText,
  requiredText,
  success,
} from "@/lib/form";
import { formatRupiah } from "@/lib/format";

const expenseSchema = z.object({
  id: z.string().optional(),
  date: dateString,
  category: requiredText(60),
  description: requiredText(300),
  amount: money().refine((n) => n > 0, "Nominal harus lebih dari 0"),
  projectId: z.string().optional().transform((v) => v || null),
});

/** Biaya operasional / pencatatan pengeluaran harian (makan, sparepart, servis mesin, dll). */
export async function saveExpense(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = expenseSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const { id, date, ...data } = parsed.data;
  if (id) {
    const e = await db.expense.findUnique({ where: { id } });
    if (!e) return failure("Pengeluaran tidak ditemukan.");
    if (e.source !== "MANUAL") return failure("Pengeluaran otomatis (gaji/retur) diubah dari modul asalnya.");
    await db.expense.update({ where: { id }, data: { ...data, date: parseDate(date) } });
  } else {
    await db.expense.create({ data: { ...data, date: parseDate(date) } });
  }
  revalidatePath("/keuangan/opex");
  return success(id ? "Pengeluaran diperbarui." : "Pengeluaran dicatat.");
}

export async function deleteExpense(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const e = await db.expense.findUnique({ where: { id } });
  if (!e) return failure("Pengeluaran tidak ditemukan.");
  if (e.source !== "MANUAL") return failure("Pengeluaran otomatis (gaji/retur) dihapus dari modul asalnya.");
  await db.expense.delete({ where: { id } });
  revalidatePath("/keuangan/opex");
  return success("Pengeluaran dihapus.");
}

/** Simpan anggaran satu tahun: { kategori: [12 nilai bulan] }. */
export async function saveBudget(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const year = z.coerce.number().int().min(2000).max(2100).safeParse(values.year);
  if (!year.success) return failure("Tahun tidak valid.");
  let raw: unknown;
  try {
    raw = JSON.parse(values.budget ?? "{}");
  } catch {
    return failure("Data anggaran tidak valid.");
  }
  const parsed = z
    .record(z.string().min(1).max(60), z.array(z.union([z.literal(""), z.coerce.number().int().min(0).max(2_000_000_000)])).length(12))
    .safeParse(raw);
  if (!parsed.success) return failure("Anggaran harus berupa angka bulat ≥ 0.");

  await db.$transaction(async (tx) => {
    await tx.budget.deleteMany({ where: { year: year.data } });
    const rows = Object.entries(parsed.data).flatMap(([category, months]) =>
      months.flatMap((v, i) => (v === "" || v === 0 ? [] : [{ year: year.data, month: i + 1, category, amount: v }])),
    );
    if (rows.length) await tx.budget.createMany({ data: rows });
  });
  revalidatePath("/keuangan/anggaran");
  return success(`Anggaran ${year.data} disimpan.`);
}

// ── Cocokkan saldo ──

const reconcileSchema = z.object({
  date: dateString,
  actualBalance: money(),
  notes: optionalText(200),
});

/**
 * Bandingkan saldo kas sebenarnya dengan saldo menurut aplikasi pada akhir tanggal itu, lalu catat selisihnya
 * sebagai penyesuaian. Saldo awal di Pengaturan sengaja tidak diubah, supaya selisihnya tetap terlihat di riwayat.
 */
export async function reconcileCash(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = reconcileSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const date = parseDate(parsed.data.date);
  if (date > today()) return fieldError("date", "Tanggal tidak boleh di masa depan.", values);
  const closed = await closedError(date);
  if (closed) return failure(closed, values);

  const { balance: recordedBalance, openingDate } = await cashBalanceAt(addDays(date, 1));
  if (date < openingDate) {
    return fieldError("date", `Tanggal sebelum saldo awal kas (${formatDate(openingDate)}). Ubah saldo awal di Pengaturan.`, values);
  }
  const amount = parsed.data.actualBalance - recordedBalance;
  if (amount === 0) return success(`Saldo sudah cocok (${formatRupiah(recordedBalance)}). Tidak ada penyesuaian.`);

  await db.cashAdjustment.create({
    data: { date, amount, recordedBalance, actualBalance: parsed.data.actualBalance, notes: parsed.data.notes },
  });
  revalidatePath("/keuangan/arus-kas");
  revalidatePath("/");
  return success(`${amount > 0 ? "Kas lebih" : "Kas kurang"} ${formatRupiah(Math.abs(amount))} dicatat sebagai penyesuaian.`);
}

export async function deleteCashAdjustment(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const a = await db.cashAdjustment.findUnique({ where: { id } });
  if (!a) return failure("Penyesuaian tidak ditemukan.");
  const closed = await closedError(a.date);
  if (closed) return failure(closed);
  await db.cashAdjustment.delete({ where: { id } });
  revalidatePath("/keuangan/arus-kas");
  revalidatePath("/");
  return success("Penyesuaian dihapus.");
}
