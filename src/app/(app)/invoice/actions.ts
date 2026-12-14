"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { archivedError } from "@/lib/archive";
import { availableDp } from "@/lib/billing";
import { codes } from "@/lib/codes";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { parseDate } from "@/lib/dates";
import {
  type FormState,
  dateString,
  failure,
  formValues,
  invalid,
  money,
  optionalDate,
  optionalText,
  success,
} from "@/lib/form";

const headerSchema = z.object({
  customerId: z.string().min(1, "Pilih pelanggan"),
  date: dateString,
  dueDate: optionalDate,
  cashback: money(),
  notes: optionalText(1000),
});

const lineSchema = z.object({
  projectItemId: z.string().min(1),
  qty: z.coerce.number().int("Qty harus bilangan bulat").min(0),
  unitPrice: z.coerce.number().int().min(0),
});
const dpSchema = z.object({ projectId: z.string().min(1), dpDeducted: z.coerce.number().int().min(0) });

/** Buat invoice (draft) yang boleh berisi item dari beberapa proyek milik satu pelanggan. */
export async function saveInvoice(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = headerSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);

  let rawLines: unknown, rawDp: unknown;
  try {
    rawLines = JSON.parse(values.lines ?? "[]");
    rawDp = JSON.parse(values.dp ?? "[]");
  } catch {
    return failure("Data invoice tidak valid.", values);
  }
  const lines = z.array(lineSchema).safeParse(rawLines);
  const dps = z.array(dpSchema).safeParse(rawDp);
  if (!lines.success || !dps.success) return failure("Data invoice tidak valid.", values);
  const billed = lines.data.filter((l) => l.qty > 0);
  if (!billed.length) return failure("Isi qty yang ditagih minimal untuk satu item.", values);
  const locked = await archivedError({ itemIds: billed.map((l) => l.projectItemId) });
  if (locked) return failure(locked, values);

  const items = await db.projectItem.findMany({
    where: { id: { in: billed.map((l) => l.projectItemId) } },
    include: { project: { select: { id: true, customerId: true } }, invoiceItems: { select: { qty: true } } },
  });
  for (const l of billed) {
    const it = items.find((i) => i.id === l.projectItemId);
    if (!it || it.project.customerId !== parsed.data.customerId) return failure("Semua item harus milik pelanggan yang sama.", values);
    const remaining = it.qty - it.invoiceItems.reduce((s, x) => s + x.qty, 0);
    if (l.qty > remaining) return failure(`${it.name} ${it.size ?? ""}: qty ditagih ${l.qty} melebihi sisa ${remaining}.`, values);
  }

  const projectIds = [...new Set(items.map((i) => i.project.id))];
  const avail = await availableDp(projectIds);
  for (const d of dps.data) {
    if (!projectIds.includes(d.projectId)) continue;
    if (d.dpDeducted > (avail.get(d.projectId) ?? 0)) return failure("Potongan DP melebihi DP yang tersedia.", values);
  }

  const date = parseDate(parsed.data.date);
  const invoice = await db.$transaction(async (tx) =>
    tx.invoice.create({
      data: {
        ...parsed.data,
        date,
        dueDate: parsed.data.dueDate ? parseDate(parsed.data.dueDate) : null,
        code: await codes.invoice(tx, date),
        items: {
          create: billed.map((l) => ({ projectItemId: l.projectItemId, qty: l.qty, unitPrice: l.unitPrice, total: l.qty * l.unitPrice })),
        },
        projects: {
          create: projectIds.map((projectId) => ({
            projectId,
            dpDeducted: dps.data.find((d) => d.projectId === projectId)?.dpDeducted ?? 0,
          })),
        },
      },
    }),
  );
  revalidatePath("/invoice");
  redirect(`/invoice/${invoice.id}`);
}

/** Terbitkan: invoice dikunci (item & harga tidak bisa diubah), siap dikirim & dibayar. */
export async function publishInvoice(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const inv = await db.invoice.findUnique({ where: { id } });
  if (!inv) return failure("Invoice tidak ditemukan.");
  if (inv.status === "TERBIT") return failure("Invoice sudah terbit.");
  await db.invoice.update({ where: { id }, data: { status: "TERBIT" } });
  revalidatePath(`/invoice/${id}`);
  revalidatePath("/invoice");
  return success(`${inv.code} diterbitkan dan dikunci.`);
}

export async function deleteInvoice(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const inv = await db.invoice.findUnique({ where: { id } });
  if (!inv) return failure("Invoice tidak ditemukan.");
  if (inv.status === "TERBIT") return failure("Invoice yang sudah terbit tidak bisa dihapus.");
  await db.invoice.delete({ where: { id } });
  revalidatePath("/invoice");
  return success(`Draft ${inv.code} dihapus.`);
}
