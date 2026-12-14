"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { closedError } from "@/lib/archive";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { isoWeek, parseDate, payrollWeek, toInputDate } from "@/lib/dates";
import { type FormState, dateString, failure, formValues, invalid, money, optionalText, success } from "@/lib/form";
import { computePayroll, lineTotal, writeLines } from "@/lib/payroll";
import { getSettings } from "@/lib/settings";

export async function createPayroll(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = z.object({ date: dateString }).safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const settings = await getSettings();
  const { start, end } = payrollWeek(parseDate(parsed.data.date), settings.payrollWeekStart);
  const w = isoWeek(start);
  const code = `GAJI-${w.year}-W${String(w.week).padStart(2, "0")}`;

  const existing = await db.payroll.findUnique({ where: { code } });
  if (existing) redirect(`/sdm/gaji/${existing.id}`);
  const closed = await closedError(end);
  if (closed) return failure(closed, values);

  const payroll = await db.$transaction(async (tx) => {
    const p = await tx.payroll.create({ data: { code, periodStart: start, periodEnd: end } });
    await writeLines(tx, p.id, await computePayroll(tx, end));
    return p;
  });
  revalidatePath("/sdm/gaji");
  redirect(`/sdm/gaji/${payroll.id}`);
}

export async function refreshPayroll(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const p = await db.payroll.findUnique({ where: { id } });
  if (!p) return failure("Data gaji tidak ditemukan.");
  if (p.status !== "DRAFT") return failure("Gaji yang sudah dibayar tidak bisa dihitung ulang.");
  await db.$transaction(async (tx) => writeLines(tx, id, await computePayroll(tx, p.periodEnd)));
  revalidatePath(`/sdm/gaji/${id}`);
  return success("Gaji dihitung ulang dari laporan kerja & absensi terbaru.");
}

const lineSchema = z.object({
  lineId: z.string().min(1),
  allowance: money(100_000_000),
  deduction: money(100_000_000),
  notes: optionalText(200),
});

export async function updatePayrollLine(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = lineSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const line = await db.payrollLine.findUnique({ where: { id: parsed.data.lineId }, include: { payroll: true } });
  if (!line) return failure("Baris gaji tidak ditemukan.");
  if (line.payroll.status !== "DRAFT") return failure("Gaji sudah dibayar, tidak bisa diubah.");
  const { lineId, ...data } = parsed.data;
  await db.payrollLine.update({ where: { id: lineId }, data: { ...data, total: lineTotal({ ...line, ...data }) } });
  revalidatePath(`/sdm/gaji/${line.payrollId}`);
  return success("Tunjangan/potongan disimpan.");
}

/** Tandai dibayar: hitung ulang, kunci laporan kerja & absensi, catat sebagai pengeluaran di Arus Kas. */
export async function payPayroll(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = z.object({ id: z.string().min(1), payDate: dateString }).safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const p = await db.payroll.findUnique({ where: { id: parsed.data.id } });
  if (!p) return failure("Data gaji tidak ditemukan.");
  if (p.status !== "DRAFT") return failure("Gaji ini sudah dibayar.");
  const payDate = parseDate(parsed.data.payDate);

  await db.$transaction(async (tx) => {
    const computed = await computePayroll(tx, p.periodEnd);
    await writeLines(tx, p.id, computed);
    await tx.workLog.updateMany({ where: { id: { in: computed.flatMap((c) => c.workLogIds) } }, data: { payrollId: p.id } });
    await tx.attendance.updateMany({ where: { id: { in: computed.flatMap((c) => c.attendanceIds) } }, data: { payrollId: p.id } });

    const lines = await tx.payrollLine.findMany({ where: { payrollId: p.id }, include: { employee: { select: { wageType: true } } } });
    const buckets = { "Gaji Borongan": 0, "Gaji Harian": 0, "Uang Makan": 0 };
    for (const l of lines) {
      buckets["Gaji Borongan"] += l.pieceAmount;
      buckets["Gaji Harian"] += l.dailyAmount + l.overtimeAmount;
      buckets["Uang Makan"] += l.mealAmount;
      // Tunjangan − potongan masuk ke kategori sesuai sistem gaji karyawan.
      buckets[l.employee.wageType === "BORONGAN" ? "Gaji Borongan" : "Gaji Harian"] += l.allowance - l.deduction;
    }
    for (const [category, amount] of Object.entries(buckets)) {
      if (amount <= 0) continue;
      await tx.expense.create({
        data: { date: payDate, category, amount, description: `${category} ${p.code} (${toInputDate(p.periodStart)} s/d ${toInputDate(p.periodEnd)})`, source: "PAYROLL", payrollId: p.id },
      });
    }
    await tx.payroll.update({ where: { id: p.id }, data: { status: "DIBAYAR", payDate } });
  });
  revalidatePath(`/sdm/gaji/${p.id}`);
  revalidatePath("/sdm/gaji");
  return success(`${p.code} ditandai dibayar dan dicatat di Arus Kas.`);
}

/** Batalkan pembayaran (koreksi): buka kunci laporan kerja/absensi dan hapus pengeluarannya. Khusus Owner. */
export async function unpayPayroll(id: string): Promise<FormState> {
  await requireRole("OWNER");
  const p = await db.payroll.findUnique({ where: { id } });
  if (!p || p.status !== "DIBAYAR") return failure("Gaji ini belum dibayar.");
  await db.$transaction([
    db.workLog.updateMany({ where: { payrollId: id }, data: { payrollId: null } }),
    db.attendance.updateMany({ where: { payrollId: id }, data: { payrollId: null } }),
    db.expense.deleteMany({ where: { payrollId: id } }),
    db.payroll.update({ where: { id }, data: { status: "DRAFT", payDate: null } }),
  ]);
  revalidatePath(`/sdm/gaji/${id}`);
  revalidatePath("/sdm/gaji");
  return success("Pembayaran dibatalkan; gaji kembali menjadi draft.");
}

export async function deletePayroll(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const p = await db.payroll.findUnique({ where: { id } });
  if (!p) return failure("Data gaji tidak ditemukan.");
  if (p.status !== "DRAFT") return failure("Batalkan pembayaran dulu sebelum menghapus.");
  await db.payroll.delete({ where: { id } });
  revalidatePath("/sdm/gaji");
  return success(`${p.code} dihapus.`);
}
