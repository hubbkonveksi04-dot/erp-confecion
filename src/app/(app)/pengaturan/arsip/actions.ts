"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { archiveCandidates, cutoffError } from "@/lib/archive";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDate } from "@/lib/dates";
import { type FormState, failure, fieldError, formValues, invalid, success } from "@/lib/form";
import { PurgeError, assertInvariants, buildPurgeSet, executePurge, snapshotInvariants } from "@/lib/purge";
import { getSettings } from "@/lib/settings";

/** Arsipkan sekaligus semua proyek tuntas tanpa peringatan (lihat archiveCandidates). */
export async function archiveAllCandidates(): Promise<FormState> {
  await requireRole("OWNER");
  const candidates = await archiveCandidates();
  if (!candidates.length) return failure("Tidak ada proyek yang siap diarsipkan.");
  await db.project.updateMany({
    where: { id: { in: candidates.map((c) => c.id) }, archivedAt: null },
    data: { archivedAt: new Date() },
  });
  revalidatePath("/proyek");
  revalidatePath("/pengaturan/arsip");
  return success(`${candidates.length} proyek diarsipkan.`);
}

const purgeSchema = z.object({ logId: z.string().min(1), confirm: z.string().trim() });

/**
 * Hapus permanen data yang arsipnya baru saja diunduh (ArchiveLog `logId`).
 * Semua langkah ada di satu transaksi: kalau data sudah berubah sejak diunduh, atau saldo kas/stok/omzet
 * bergeser setelah menghapus, seluruhnya dibatalkan.
 */
export async function purgeArchive(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireRole("OWNER");
  const values = formValues(formData);
  const parsed = purgeSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);
  if (parsed.data.confirm !== "HAPUS") return fieldError("confirm", "Ketik HAPUS (huruf besar) untuk melanjutkan", values);

  const settings = await getSettings(); // juga memastikan baris pengaturan ada sebelum transaksi
  const log = await db.archiveLog.findUnique({ where: { id: parsed.data.logId } });
  if (!log || log.purgedAt) return failure("Unduh arsipnya dulu sebelum menghapus.", values);
  const invalidCutoff = cutoffError(log.cutoff, settings.purgedUntil);
  if (invalidCutoff) return failure(invalidCutoff, values);

  let total = 0;
  try {
    await db.$transaction(
      async (tx) => {
        const set = await buildPurgeSet(tx, log.cutoff);
        if (set.blockers.length) throw new PurgeError(set.blockers.join(" "));
        if (set.fingerprint !== log.fingerprint) {
          throw new PurgeError("Data berubah sejak arsip diunduh. Unduh ulang arsipnya, lalu hapus lagi.");
        }
        const before = await snapshotInvariants(tx);
        await executePurge(tx, set);
        assertInvariants(before, await snapshotInvariants(tx), set);
        await tx.archiveLog.update({ where: { id: log.id }, data: { purgedAt: new Date(), purgedBy: user.name } });
        total = set.total;
      },
      // Serializable: input bersamaan tidak bisa menyelip di antara pemilihan baris dan penghapusannya.
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 120_000 },
    );
  } catch (e) {
    if (e instanceof PurgeError) return failure(e.message, values);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") {
      return failure("Ada data lain yang sedang disimpan bersamaan, jadi penghapusan dibatalkan. Coba lagi sebentar.", values);
    }
    console.error("purgeArchive gagal", e);
    return failure("Penghapusan gagal dan dibatalkan; tidak ada data yang berubah.", values);
  }

  revalidatePath("/", "layout");
  return success(`${total.toLocaleString("id-ID")} baris data sampai ${formatDate(log.cutoff)} dihapus permanen.`);
}
