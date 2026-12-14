"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { archivedError } from "@/lib/archive";
import { codes } from "@/lib/codes";
import { db } from "@/lib/db";
import { requireRole, requireUser } from "@/lib/dal";
import { parseDate } from "@/lib/dates";
import { type FormState, dateString, decimal, failure, formValues, invalid, money, optionalText, success } from "@/lib/form";
import { RETURN_ACTION_LABEL } from "@/lib/labels";

const schema = z.object({
  id: z.string().optional(),
  date: dateString,
  projectItemId: z.string().min(1, "Pilih item"),
  qty: money(100_000).refine((n) => n > 0, "Qty minimal 1"),
  reason: optionalText(300),
  action: z.enum(["PERBAIKAN", "GANTI_BARU", "REFUND"]),
  cost: money(),
  materialId: z
    .string()
    .optional()
    .transform((v) => v || null),
  materialQty: z.preprocess((v) => (v === "" || v == null ? null : v), decimal(0).nullable()),
  status: z.enum(["MENUNGGU_BARANG", "PROSES_PERBAIKAN", "SELESAI", "DIKIRIM_KEMBALI"]),
  notes: optionalText(500),
});

/** Retur & Perbaikan: biaya otomatis jadi pengeluaran, bahan terpakai otomatis mengurangi stok. */
export async function saveReturn(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = schema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const { id, date, ...data } = parsed.data;
  if (data.materialId && !data.materialQty) return failure("Isi jumlah bahan yang dipakai.", values);
  const before = id ? await db.return.findUnique({ where: { id }, select: { projectItemId: true } }) : null;
  const locked = await archivedError({ itemIds: [data.projectItemId, before?.projectItemId] });
  if (locked) return failure(locked, values);
  const day = parseDate(date);

  await db.$transaction(async (tx) => {
    const ret = id
      ? await tx.return.update({ where: { id }, data: { ...data, date: day } })
      : await tx.return.create({ data: { ...data, date: day, code: await codes.return(tx, day) } });

    // Sinkron pengeluaran (Status OPEX di Excel lama: "Belum Tercatat" tidak terjadi lagi).
    if (ret.cost > 0) {
      const expense = {
        date: day,
        category: ret.action === "REFUND" ? "Refund" : "Biaya Perbaikan",
        description: `${ret.code} · ${RETURN_ACTION_LABEL[ret.action]} ${ret.qty} pcs${ret.reason ? ` · ${ret.reason}` : ""}`,
        amount: ret.cost,
        source: "RETUR" as const,
      };
      await tx.expense.upsert({ where: { returnId: ret.id }, update: expense, create: { ...expense, returnId: ret.id } });
    } else {
      await tx.expense.deleteMany({ where: { returnId: ret.id } });
    }

    if (ret.materialId && ret.materialQty) {
      const move = { materialId: ret.materialId, date: day, type: "OUT" as const, qty: ret.materialQty, notes: `Retur ${ret.code}` };
      await tx.stockMove.upsert({ where: { returnId: ret.id }, update: move, create: { ...move, returnId: ret.id } });
    } else {
      await tx.stockMove.deleteMany({ where: { returnId: ret.id } });
    }
  });

  revalidatePath("/produksi/retur");
  return success(id ? "Retur diperbarui." : "Retur dicatat.");
}

const statusSchema = z.enum(["MENUNGGU_BARANG", "PROSES_PERBAIKAN", "SELESAI", "DIKIRIM_KEMBALI"]);

/** Retur milik proyek arsip tidak bisa diubah/dihapus sampai proyeknya dipulihkan. */
async function returnLocked(id: string) {
  const r = await db.return.findUnique({ where: { id }, select: { projectItemId: true } });
  return r ? archivedError({ itemIds: [r.projectItemId] }) : "Retur tidak ditemukan.";
}

export async function updateReturnStatus(id: string, status: string): Promise<FormState> {
  await requireUser();
  const parsed = statusSchema.safeParse(status);
  if (!parsed.success) return failure("Status tidak valid.");
  const locked = await returnLocked(id);
  if (locked) return failure(locked);
  await db.return.update({ where: { id }, data: { status: parsed.data } });
  revalidatePath("/produksi/retur");
  return success("Status retur diperbarui.");
}

export async function deleteReturn(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const locked = await returnLocked(id);
  if (locked) return failure(locked);
  const r = await db.return.delete({ where: { id } });
  revalidatePath("/produksi/retur");
  return success(`${r.code} dihapus beserta pengeluaran & pemakaian bahannya.`);
}
