"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { closedError } from "@/lib/archive";
import { codes } from "@/lib/codes";
import { db } from "@/lib/db";
import { requireRole, requireUser } from "@/lib/dal";
import { parseDate } from "@/lib/dates";
import {
  type FormState,
  dateString,
  decimal,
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
import { purchaseSummary } from "@/lib/purchases";
import { getMaterialStock, roundQty } from "@/lib/stock";

// ── Bahan baku ──

const materialSchema = z.object({
  id: z.string().optional(),
  name: requiredText(100),
  category: optionalText(60),
  unit: requiredText(20),
  openingStock: decimal(0),
  minStock: decimal(0),
  lastPrice: money(),
  notes: optionalText(500),
});

export async function saveMaterial(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = materialSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const { id, ...data } = parsed.data;
  if (id) await db.material.update({ where: { id }, data });
  else await db.$transaction(async (tx) => tx.material.create({ data: { ...data, code: await codes.material(tx) } }));
  revalidatePath("/gudang/stok");
  return success(id ? "Bahan diperbarui." : "Bahan ditambahkan.");
}

export async function toggleMaterial(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const m = await db.material.findUnique({ where: { id } });
  if (!m) return failure("Bahan tidak ditemukan.");
  await db.material.update({ where: { id }, data: { active: !m.active } });
  revalidatePath("/gudang/stok");
  return success(m.active ? "Bahan dinonaktifkan." : "Bahan diaktifkan.");
}

// ── Stok opname: catat stok fisik, selisihnya jadi penyesuaian ──

const opnameSchema = z.object({
  materialId: z.string().min(1, "Pilih bahan"),
  date: dateString,
  physical: decimal(0),
  notes: optionalText(200),
});

export async function stockOpname(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const values = formValues(formData);
  const parsed = opnameSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const closed = await closedError(parseDate(parsed.data.date));
  if (closed) return failure(closed, values);
  const current = await getMaterialStock(parsed.data.materialId);
  const diff = roundQty(parsed.data.physical - current);
  if (diff === 0) return success("Stok fisik sama dengan catatan, tidak ada penyesuaian.");
  await db.stockMove.create({
    data: {
      materialId: parsed.data.materialId,
      date: parseDate(parsed.data.date),
      type: "ADJUST",
      qty: diff,
      notes: parsed.data.notes ?? `Stok opname (tercatat ${current}, fisik ${parsed.data.physical})`,
    },
  });
  revalidatePath("/gudang/stok");
  revalidatePath(`/gudang/stok/${parsed.data.materialId}`);
  return success(`Stok disesuaikan ${diff > 0 ? "+" : ""}${diff}.`);
}

export async function deleteAdjustment(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const move = await db.stockMove.findUnique({ where: { id } });
  if (!move || move.type !== "ADJUST") return failure("Hanya penyesuaian stok yang bisa dihapus dari sini.");
  if (move.archiveCarry) return failure("Baris saldo data yang dihapus tidak bisa dihapus, karena stok akan berubah.");
  await db.stockMove.delete({ where: { id } });
  revalidatePath(`/gudang/stok/${move.materialId}`);
  revalidatePath("/gudang/stok");
  return success("Penyesuaian dihapus.");
}

// ── Pembelian bahan ──
// Satu pembelian = pesanan ke supplier. Kas berkurang lewat pembayaran (SupplierPayment), stok bertambah lewat
// penerimaan barang (StockMove IN). Keduanya bisa terjadi di hari pembelian (bawaan) atau belakangan, bertahap.

const purchaseSchema = z.object({
  date: dateString,
  supplierId: z.string().min(1, "Pilih supplier"),
  notes: optionalText(500),
});

const purchaseItemSchema = z.object({
  materialId: z.string().min(1, "Pilih bahan"),
  qty: decimal(0.001),
  unitPrice: money(),
});

const checked = (v: string | undefined) => v === "on" || v === "true";

function revalidatePurchase(id?: string) {
  revalidatePath("/gudang/pembelian");
  revalidatePath("/gudang/stok");
  revalidatePath("/keuangan/arus-kas");
  if (id) revalidatePath(`/gudang/pembelian/${id}`);
}

export async function savePurchase(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = purchaseSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);

  let raw: unknown;
  try {
    raw = JSON.parse(values.items ?? "[]");
  } catch {
    return failure("Data barang tidak valid.", values);
  }
  const items = z.array(purchaseItemSchema).min(1, "Tambahkan minimal satu barang.").safeParse(raw);
  if (!items.success) {
    const issue = items.error.issues[0];
    const row = typeof issue.path[0] === "number" ? `Baris ${issue.path[0] + 1}: ` : "";
    return failure(`${row}${issue.message}`, values);
  }

  const received = checked(values.received);
  const paidInFull = checked(values.paidInFull);
  const total = items.data.reduce((s, it) => s + Math.round(it.qty * it.unitPrice), 0);
  let paidNow = total;
  if (!paidInFull) {
    const pn = money().safeParse(values.paidNow ?? "");
    if (!pn.success) return fieldError("paidNow", pn.error.issues[0].message, values);
    paidNow = pn.data;
    if (paidNow > total) return fieldError("paidNow", `Melebihi total pembelian (${formatRupiah(total)}).`, values);
  }

  const date = parseDate(parsed.data.date);
  const closed = await closedError(date);
  if (closed) return failure(closed, values);

  const purchase = await db.$transaction(async (tx) => {
    const p = await tx.purchase.create({
      data: { ...parsed.data, date, code: await codes.purchase(tx, date) },
    });
    for (const it of items.data) {
      const item = await tx.purchaseItem.create({
        data: { ...it, purchaseId: p.id, total: Math.round(it.qty * it.unitPrice) },
      });
      if (received) {
        // Barang diterima hari ini: stok bertambah dan harga beli terakhir diperbarui.
        await tx.stockMove.create({
          data: { materialId: it.materialId, date, type: "IN", qty: it.qty, unitPrice: it.unitPrice, purchaseItemId: item.id, notes: p.code },
        });
        await tx.material.update({ where: { id: it.materialId }, data: { lastPrice: it.unitPrice } });
      }
    }
    if (paidNow > 0) {
      await tx.supplierPayment.create({
        data: { purchaseId: p.id, date, amount: paidNow, notes: paidNow === total ? "Lunas" : "DP" },
      });
    }
    return p;
  });
  revalidatePurchase();
  redirect(`/gudang/pembelian/${purchase.id}`);
}

export async function deletePurchase(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const p = await db.purchase.delete({ where: { id } });
  revalidatePurchase();
  return success(`Pembelian ${p.code} dihapus beserta pembayaran dan stok masuknya.`);
}

async function loadPurchase(id: string) {
  return db.purchase.findUnique({
    where: { id },
    include: {
      payments: { select: { amount: true } },
      items: {
        select: { id: true, qty: true, unitPrice: true, total: true, materialId: true, material: { select: { name: true, unit: true } }, stockMoves: { select: { qty: true } } },
      },
    },
  });
}

const supplierPaymentSchema = z.object({
  purchaseId: z.string().min(1),
  date: dateString,
  amount: money(),
  method: optionalText(60),
  notes: optionalText(200),
});

export async function recordSupplierPayment(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = supplierPaymentSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const p = await loadPurchase(parsed.data.purchaseId);
  if (!p) return failure("Pembelian tidak ditemukan.");
  const { unpaid } = purchaseSummary(p);
  if (parsed.data.amount <= 0) return fieldError("amount", "Jumlah harus lebih dari 0.", values);
  if (parsed.data.amount > unpaid) return fieldError("amount", `Melebihi sisa tagihan (${formatRupiah(unpaid)}).`, values);
  const date = parseDate(parsed.data.date);
  const closed = await closedError(date);
  if (closed) return failure(closed, values);
  await db.supplierPayment.create({ data: { ...parsed.data, date } });
  revalidatePurchase(p.id);
  return success(`Pembayaran ${formatRupiah(parsed.data.amount)} dicatat.`);
}

export async function deleteSupplierPayment(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const sp = await db.supplierPayment.findUnique({ where: { id } });
  if (!sp) return failure("Pembayaran tidak ditemukan.");
  const closed = await closedError(sp.date);
  if (closed) return failure(closed);
  await db.supplierPayment.delete({ where: { id } });
  revalidatePurchase(sp.purchaseId);
  return success("Pembayaran dihapus.");
}

/** Terima barang: field qty_<idItem> per item, boleh sebagian. */
export async function receivePurchase(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const values = formValues(formData);
  const parsed = z.object({ purchaseId: z.string().min(1), date: dateString, notes: optionalText(200) }).safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  const p = await loadPurchase(parsed.data.purchaseId);
  if (!p) return failure("Pembelian tidak ditemukan.");
  const { remaining } = purchaseSummary(p);

  const lines: { item: (typeof p.items)[number]; qty: number }[] = [];
  for (const item of p.items) {
    const key = `qty_${item.id}`;
    const rawQty = (values[key] ?? "").trim();
    if (rawQty === "") continue;
    const q = decimal(0).safeParse(rawQty);
    if (!q.success) return fieldError(key, q.error.issues[0].message, values);
    const qty = roundQty(q.data);
    if (qty === 0) continue;
    if (qty > remaining[item.id]) {
      return fieldError(key, `Melebihi sisa pesanan (${remaining[item.id]} ${item.material.unit}).`, values);
    }
    lines.push({ item, qty });
  }
  if (lines.length === 0) return failure("Isi jumlah barang yang diterima, minimal satu bahan.", values);

  const date = parseDate(parsed.data.date);
  const closed = await closedError(date);
  if (closed) return failure(closed, values);
  await db.$transaction(async (tx) => {
    for (const { item, qty } of lines) {
      await tx.stockMove.create({
        data: {
          materialId: item.materialId,
          date,
          type: "IN",
          qty,
          unitPrice: item.unitPrice,
          purchaseItemId: item.id,
          notes: parsed.data.notes ? `${p.code} · ${parsed.data.notes}` : p.code,
        },
      });
      await tx.material.update({ where: { id: item.materialId }, data: { lastPrice: item.unitPrice } });
    }
  });
  revalidatePurchase(p.id);
  return success(`Penerimaan ${lines.length} bahan dicatat, stok bertambah.`);
}

/** Batalkan satu penerimaan barang (koreksi): stoknya ikut berkurang. */
export async function deleteReceipt(id: string): Promise<FormState> {
  await requireRole("OWNER", "ADMIN");
  const move = await db.stockMove.findUnique({ where: { id }, include: { purchaseItem: { select: { purchaseId: true } } } });
  if (!move?.purchaseItem) return failure("Penerimaan tidak ditemukan.");
  const closed = await closedError(move.date);
  if (closed) return failure(closed);
  await db.stockMove.delete({ where: { id } });
  revalidatePurchase(move.purchaseItem.purchaseId);
  revalidatePath(`/gudang/stok/${move.materialId}`);
  return success("Penerimaan dibatalkan, stok dikurangi.");
}
