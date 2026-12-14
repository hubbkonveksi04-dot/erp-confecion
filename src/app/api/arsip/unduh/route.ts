import type { NextRequest } from "next/server";
import { cutoffError, cutoffOf } from "@/lib/archive";
import { getCurrentUser } from "@/lib/dal";
import { toInputDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { buildPurgeSet, summarize } from "@/lib/purge";
import { renderWorkbook } from "@/lib/purge-xlsx";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const refuse = (status: number, error: string) => Response.json({ error }, { status });

/**
 * Unduh arsip (.xlsx) berisi data yang akan dihapus permanen sampai akhir bulan ?bulan=&tahun=. Khusus Owner.
 *
 * File TIDAK disimpan di server. Yang dicatat hanya sidik jari isinya (ArchiveLog), supaya "Hapus permanen"
 * bisa menolak bila data sudah berubah sejak file ini diunduh.
 */
export async function GET(request: NextRequest) {
  // Dipanggil lewat fetch(), jadi jawab dengan JSON, bukan redirect ke halaman login.
  const user = await getCurrentUser();
  if (!user) return refuse(401, "Sesi berakhir. Muat ulang halaman lalu login lagi.");
  if (user.role !== "OWNER") return refuse(403, "Hanya Owner yang boleh mengunduh arsip.");

  const year = Number(request.nextUrl.searchParams.get("tahun"));
  const month = Number(request.nextUrl.searchParams.get("bulan"));
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 2000 || year > 2100) {
    return refuse(400, "Bulan tidak valid.");
  }
  const settings = await getSettings();
  const cutoff = cutoffOf(year, month);
  const invalid = cutoffError(cutoff, settings.purgedUntil);
  if (invalid) return refuse(400, invalid);

  // Satu snapshot untuk semua tabel, supaya isi file konsisten walau ada yang sedang menginput data.
  const set = await db.$transaction((tx) => buildPurgeSet(tx, cutoff), {
    isolationLevel: "RepeatableRead",
    maxWait: 10_000,
    timeout: 60_000,
  });
  if (set.blockers.length) return refuse(409, set.blockers.join(" "));
  if (set.total === 0) return refuse(409, "Tidak ada data yang bisa dihapus sampai tanggal itu.");

  const file = await renderWorkbook(set, { company: settings.companyName, by: user.name, at: new Date() });

  // Hanya unduhan terakhir yang berlaku untuk menghapus.
  await db.$transaction([
    db.archiveLog.deleteMany({ where: { purgedAt: null } }),
    db.archiveLog.create({
      data: { cutoff, fingerprint: set.fingerprint, summary: summarize(set), downloadedBy: user.name },
    }),
  ]);

  return new Response(file, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="arsip-data-sampai-${toInputDate(cutoff)}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
