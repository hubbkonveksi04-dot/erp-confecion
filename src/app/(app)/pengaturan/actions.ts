"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDate, parseDate } from "@/lib/dates";
import {
  type FormState,
  dateString,
  fieldError,
  formValues,
  invalid,
  money,
  optionalText,
  requiredText,
  success,
} from "@/lib/form";
import { LOGO_MAX_CHARS, LOGO_PATTERN } from "@/lib/logo";
import { getSettings } from "@/lib/settings";

const day = z.coerce.number().int().min(0).max(6);

const schema = z.object({
  companyName: requiredText(100),
  address: optionalText(200),
  district: optionalText(100),
  phone: optionalText(50),
  email: optionalText(100),
  ownerName: optionalText(100),
  bankName: optionalText(100),
  bankAccountName: optionalText(100),
  bankAccountNumber: optionalText(50),
  invoiceTerms: optionalText(3000),
  openingCashBalance: money(),
  openingCashDate: dateString,
  payrollWeekStart: day,
  payrollPayDay: day,
  logo: z
    .string()
    .max(LOGO_MAX_CHARS, "Logo terlalu besar")
    .refine((v) => v === "" || LOGO_PATTERN.test(v), "Format logo harus PNG, JPG, atau WEBP")
    .transform((v) => (v === "" ? null : v)),
});

export async function saveSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = schema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);

  const data = { ...parsed.data, openingCashDate: parseDate(parsed.data.openingCashDate) };

  // Setelah ada data yang dihapus permanen, tanggal saldo awal kas hanya boleh pindah ke SETELAH batas hapus:
  // transaksi sebelum itu sudah tidak ada, jadi Arus Kas tidak bisa dihitung ulang dari tanggal yang lebih awal.
  // Saat tanggalnya pindah, saldo arsip di-nol-kan karena saldo awal yang baru sudah mencakup semuanya.
  const current = await getSettings();
  const dateMoved = data.openingCashDate.getTime() !== current.openingCashDate.getTime();
  if (current.purgedUntil && dateMoved && data.openingCashDate <= current.purgedUntil) {
    return fieldError(
      "openingCashDate",
      `Harus setelah ${formatDate(current.purgedUntil)}, karena data sampai tanggal itu sudah dihapus permanen`,
      values,
    );
  }
  const update = current.purgedUntil && dateMoved ? { ...data, archivedCashNet: 0 } : data;
  await db.setting.upsert({ where: { id: 1 }, update, create: { id: 1, ...data } });
  revalidatePath("/", "layout");
  return success("Pengaturan disimpan.");
}
