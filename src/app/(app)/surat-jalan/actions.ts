"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { archivedError } from "@/lib/archive";
import { codes } from "@/lib/codes";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { parseDate } from "@/lib/dates";
import { type FormState, dateString, failure, formValues, invalid, optionalText, success } from "@/lib/form";

const headerSchema = z.object({
  customerId: z.string().min(1, "Pilih pelanggan"),
  date: dateString,
  driver: optionalText(100),
  notes: optionalText(500),
});

const lineSchema = z.object({
  projectItemId: z.string().min(1),
  qty: z.coerce.number().int("Qty harus bilangan bulat").min(0, "Qty tidak boleh negatif"),
});

export async function saveDelivery(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const values = formValues(formData);
  const parsed = headerSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);

  let raw: unknown;
  try {
    raw = JSON.parse(values.lines ?? "[]");
  } catch {
    return failure("Data barang tidak valid.", values);
  }
  const lines = z.array(lineSchema).safeParse(raw);
  if (!lines.success) return failure(lines.error.issues[0].message, values);
  const toShip = lines.data.filter((l) => l.qty > 0);
  if (!toShip.length) return failure("Isi qty kirim minimal untuk satu item.", values);
  const locked = await archivedError({ itemIds: toShip.map((l) => l.projectItemId) });
  if (locked) return failure(locked, values);

  // Validasi: item milik pelanggan ini & qty tidak melebihi sisa yang belum dikirim.
  const items = await db.projectItem.findMany({
    where: { id: { in: toShip.map((l) => l.projectItemId) } },
    include: { project: { select: { customerId: true } }, deliveryItems: { select: { qty: true } } },
  });
  for (const l of toShip) {
    const it = items.find((i) => i.id === l.projectItemId);
    if (!it || it.project.customerId !== parsed.data.customerId) return failure("Item tidak sesuai pelanggan.", values);
    const remaining = it.qty - it.deliveryItems.reduce((s, d) => s + d.qty, 0);
    if (l.qty > remaining) {
      return failure(`${it.name} ${it.size ?? ""}: qty kirim ${l.qty} melebihi sisa ${remaining}.`, values);
    }
  }

  const date = parseDate(parsed.data.date);
  const delivery = await db.$transaction(async (tx) =>
    tx.delivery.create({
      data: {
        ...parsed.data,
        date,
        code: await codes.delivery(tx, date),
        items: { create: toShip.map((l) => ({ projectItemId: l.projectItemId, qty: l.qty })) },
      },
    }),
  );
  revalidatePath("/surat-jalan");
  redirect(`/surat-jalan/${delivery.id}`);
}

const receiveSchema = z.object({
  deliveryId: z.string().min(1),
  receivedDate: dateString,
});
const receiveLine = z.object({
  id: z.string().min(1),
  receivedQty: z.coerce.number().int().min(0),
  rejectQty: z.coerce.number().int().min(0),
  photoUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === "" || /^https?:\/\//.test(v), "Link foto harus diawali http:// atau https://")
    .transform((v) => v || null),
});

/** Konfirmasi barang diterima klien (Tracking Pengiriman: qty diterima, reject, lead time). */
export async function confirmReceived(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const values = formValues(formData);
  const parsed = receiveSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  let raw: unknown;
  try {
    raw = JSON.parse(values.lines ?? "[]");
  } catch {
    return failure("Data tidak valid.");
  }
  const lines = z.array(receiveLine).safeParse(raw);
  if (!lines.success) return failure(lines.error.issues[0].message, values);

  const delivery = await db.delivery.findUnique({ where: { id: parsed.data.deliveryId }, include: { items: true } });
  if (!delivery) return failure("Surat jalan tidak ditemukan.");
  const locked = await archivedError({ itemIds: delivery.items.map((i) => i.projectItemId) });
  if (locked) return failure(locked, values);
  const receivedDate = parseDate(parsed.data.receivedDate);
  if (receivedDate < delivery.date) return failure("Tanggal diterima tidak boleh sebelum tanggal kirim.", values);

  await db.$transaction(async (tx) => {
    for (const l of lines.data) {
      const item = delivery.items.find((i) => i.id === l.id);
      if (!item) continue;
      await tx.deliveryItem.update({
        where: { id: l.id },
        data: { receivedQty: Math.min(l.receivedQty, item.qty), rejectQty: l.rejectQty, photoUrl: l.photoUrl },
      });
    }
    await tx.delivery.update({ where: { id: delivery.id }, data: { status: "DITERIMA", receivedDate } });
  });
  revalidatePath(`/surat-jalan/${delivery.id}`);
  revalidatePath("/surat-jalan");
  return success("Penerimaan barang dicatat.");
}

export async function deleteDelivery(id: string): Promise<FormState> {
  await requireUser();
  const d = await db.delivery.findUnique({ where: { id }, include: { items: { select: { projectItemId: true } } } });
  if (!d) return failure("Surat jalan tidak ditemukan.");
  if (d.status === "DITERIMA") return failure("Surat jalan yang sudah diterima tidak bisa dihapus.");
  const locked = await archivedError({ itemIds: d.items.map((i) => i.projectItemId) });
  if (locked) return failure(locked);
  await db.delivery.delete({ where: { id } });
  revalidatePath("/surat-jalan");
  return success(`${d.code} dihapus.`);
}
