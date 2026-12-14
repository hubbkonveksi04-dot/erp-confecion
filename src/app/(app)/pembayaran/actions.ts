"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { archivedError } from "@/lib/archive";
import { invoiceInclude, invoiceTotals } from "@/lib/billing";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { parseDate } from "@/lib/dates";
import { type FormState, dateString, failure, fieldError, formValues, invalid, money, optionalText, success } from "@/lib/form";

const schema = z.object({
  date: dateString,
  customerId: z.string().optional(),
  type: z.enum(["DP", "TERMIN", "PELUNASAN", "BONUS", "LAINNYA"]),
  projectId: z.string().optional().transform((v) => v || null),
  invoiceId: z.string().optional().transform((v) => v || null),
  amount: money().refine((n) => n > 0, "Nominal harus lebih dari 0"),
  method: optionalText(50),
  notes: optionalText(300),
});

/** Proyek yang ditagih di sebuah invoice (untuk menolak perubahan pada proyek arsip). */
async function invoiceProjectIds(invoiceId: string | null | undefined) {
  if (!invoiceId) return [];
  const rows = await db.invoiceProject.findMany({ where: { invoiceId }, select: { projectId: true } });
  return rows.map((r) => r.projectId);
}

/** Pemasukan: DP proyek, pembayaran invoice (termin/pelunasan), bonus, pendapatan lain. */
export async function savePayment(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = schema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const d = parsed.data;
  let customerId = d.customerId ?? "";
  const locked = await archivedError({ projectIds: [d.projectId, ...(await invoiceProjectIds(d.invoiceId))] });
  if (locked) return failure(locked, values);

  if (d.invoiceId) {
    const inv = await db.invoice.findUnique({ where: { id: d.invoiceId }, include: invoiceInclude });
    if (!inv) return failure("Invoice tidak ditemukan.", values);
    if (inv.status !== "TERBIT") return failure("Terbitkan invoice dulu sebelum mencatat pembayaran.", values);
    const { remaining } = invoiceTotals(inv);
    if (d.amount > remaining) return fieldError("amount", `Melebihi sisa tagihan (${remaining.toLocaleString("id-ID")})`, values);
    customerId = inv.customerId;
  }
  if (d.projectId) {
    const p = await db.project.findUnique({ where: { id: d.projectId } });
    if (!p) return failure("Proyek tidak ditemukan.", values);
    customerId = p.customerId;
  }
  if (d.type === "DP" && !d.projectId) return fieldError("projectId", "DP harus dicatat untuk proyek tertentu", values);
  if ((d.type === "TERMIN" || d.type === "PELUNASAN") && !d.invoiceId) {
    return fieldError("invoiceId", "Pilih invoice yang dibayar", values);
  }
  if (!customerId) return fieldError("customerId", "Pilih pelanggan", values);

  await db.payment.create({
    data: {
      date: parseDate(d.date),
      customerId,
      type: d.type,
      projectId: d.projectId,
      invoiceId: d.invoiceId,
      amount: d.amount,
      method: d.method,
      notes: d.notes,
    },
  });
  revalidatePath("/pembayaran");
  if (d.invoiceId) revalidatePath(`/invoice/${d.invoiceId}`);
  if (d.projectId) revalidatePath(`/proyek/${d.projectId}`);
  return success("Pembayaran dicatat.");
}

export async function deletePayment(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const p = await db.payment.findUnique({ where: { id } });
  if (!p) return failure("Pembayaran tidak ditemukan.");
  const locked = await archivedError({ projectIds: [p.projectId, ...(await invoiceProjectIds(p.invoiceId))] });
  if (locked) return failure(locked);
  if (p.type === "DP" && p.projectId) {
    // DP yang sudah dipotong di invoice tidak boleh hilang.
    const [dpTotal, deducted] = await Promise.all([
      db.payment.aggregate({ where: { projectId: p.projectId, type: "DP" }, _sum: { amount: true } }),
      db.invoiceProject.aggregate({ where: { projectId: p.projectId }, _sum: { dpDeducted: true } }),
    ]);
    if ((dpTotal._sum.amount ?? 0) - p.amount < (deducted._sum.dpDeducted ?? 0)) {
      return failure("DP ini sudah dipotong di invoice, jadi tidak bisa dihapus.");
    }
  }
  await db.payment.delete({ where: { id } });
  revalidatePath("/pembayaran");
  if (p.invoiceId) revalidatePath(`/invoice/${p.invoiceId}`);
  if (p.projectId) revalidatePath(`/proyek/${p.projectId}`);
  return success("Pembayaran dihapus.");
}
