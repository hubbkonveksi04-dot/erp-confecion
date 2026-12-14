import type { Metadata } from "next";
import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { EmptyRow, Stat } from "@/components/stat";
import { ARCHIVE_IDLE_DAYS, PURGE_MIN_AGE_MONTHS, archiveCandidates, cutoffError, cutoffOf, latestCutoff } from "@/lib/archive";
import { requireRole } from "@/lib/dal";
import { BULAN, formatDate, readMonthParams, toInputDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { formatRupiah } from "@/lib/format";
import { type ArchiveSummary, TABLE_KEYS, TABLE_LABEL, buildPurgeSet } from "@/lib/purge";
import { getSettings } from "@/lib/settings";
import { archiveAllCandidates, purgeArchive } from "./actions";
import { DownloadButton } from "./download-button";

export const metadata: Metadata = { title: "Arsip Data" };

const when = (d: Date) => d.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" });

export default async function ArchivePage({ searchParams }: PageProps<"/pengaturan/arsip">) {
  await requireRole("OWNER");
  const sp = await searchParams;
  const settings = await getSettings();

  // Tanpa pilihan, tampilkan bulan paling baru yang boleh dihapus.
  const latest = latestCutoff();
  const picked = typeof sp.bulan === "string" && typeof sp.tahun === "string";
  const { month, year } = picked ? readMonthParams(sp) : { month: latest.getUTCMonth() + 1, year: latest.getUTCFullYear() };
  const cutoff = cutoffOf(year, month);
  const invalid = cutoffError(cutoff, settings.purgedUntil);

  const [candidates, archivedCount, logs, set] = await Promise.all([
    archiveCandidates(),
    db.project.count({ where: { archivedAt: { not: null } } }),
    db.archiveLog.findMany({ orderBy: { downloadedAt: "desc" }, take: 30 }),
    invalid ? null : buildPurgeSet(db, cutoff),
  ]);
  const download = logs.find((l) => !l.purgedAt && toInputDate(l.cutoff) === toInputDate(cutoff));
  const history = logs.filter((l) => l.purgedAt);
  const blocked = !set || set.blockers.length > 0 || set.total === 0;
  const ready = !blocked && download?.fingerprint === set.fingerprint;

  return (
    <>
      <PageHeader
        title="Arsip Data"
        description="Sembunyikan proyek yang sudah tuntas, lalu hapus permanen data lama setelah diunduh."
      />

      <Card className="mb-6 gap-0 py-0">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 py-4">
          <div>
            <CardTitle className="text-base">1. Arsipkan proyek tuntas</CardTitle>
            <CardDescription>
              Proyek berstatus Dikirim, sudah dikirim dan ditagih penuh, lunas, gajinya sudah dibayar, dan tidak ada transaksi
              selama {ARCHIVE_IDLE_DAYS} hari terakhir. Proyek lain bisa diarsipkan satu per satu dari halaman proyeknya.
            </CardDescription>
          </div>
          <ActionButton
            action={archiveAllCandidates}
            confirm={`Arsipkan ${candidates.length} proyek? Proyek disembunyikan dari daftar dan tidak bisa diubah sampai dipulihkan.`}
            variant="default"
            size="default"
            disabled={candidates.length === 0}
          >
            Arsipkan semua ({candidates.length})
          </ActionButton>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project ID</TableHead>
              <TableHead>Pelanggan</TableHead>
              <TableHead>Transaksi terakhir</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Omset</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {candidates.length === 0 && <EmptyRow colSpan={5}>Tidak ada proyek yang siap diarsipkan.</EmptyRow>}
            {candidates.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Link href={`/proyek/${c.id}`} className="font-mono text-xs font-medium text-primary underline-offset-2 hover:underline">
                    {c.code}
                  </Link>
                </TableCell>
                <TableCell>{c.customerName}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(c.lastActivity)}</TableCell>
                <TableCell className="text-right tabular-nums">{c.qty}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(c.omset)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="border-t px-4 py-3 text-sm text-muted-foreground">
          {archivedCount} proyek ada di arsip.{" "}
          <Link href="/proyek?arsip=1" className="text-primary underline-offset-2 hover:underline">
            Lihat arsip
          </Link>
        </p>
      </Card>

      <Card className="mb-6">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">2. Hapus permanen data lama</CardTitle>
            <CardDescription>
              Pilih batasnya: semua data yang sudah tuntas sampai akhir bulan ini akan dihapus. Data {PURGE_MIN_AGE_MONTHS} bulan
              terakhir tidak bisa dihapus.
            </CardDescription>
          </div>
          <MonthFilter month={month} year={year} />
        </CardHeader>
        <CardContent className="space-y-4">
          {invalid && (
            <Alert>
              <AlertDescription>{invalid}</AlertDescription>
            </Alert>
          )}

          {set && (
            <>
              {set.blockers.length > 0 && (
                <Alert variant="destructive">
                  <AlertDescription>
                    <p className="font-medium">Belum bisa dihapus. Bereskan dulu:</p>
                    <ul className="list-disc pl-5">
                      {set.blockers.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              {set.total === 0 ? (
                <p className="text-sm text-muted-foreground">Tidak ada data yang bisa dihapus sampai {formatDate(cutoff)}.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <Stat label={`Baris dihapus s.d. ${formatDate(cutoff)}`} value={set.total.toLocaleString("id-ID")} />
                    <Stat label="Proyek dihapus" value={set.counts.projects} hint={`${set.held.length} proyek arsip ditahan`} />
                    <Stat label="Kas yang dibawa" value={formatRupiah(set.carry.cash)} hint="saldo kas sekarang tidak berubah" />
                    <Stat
                      label="Stok & omzet yang dibawa"
                      value={`${set.carry.stock.length} bahan`}
                      hint={`${set.carry.revenue.length} pelanggan`}
                    />
                  </div>
                  <div className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    {TABLE_KEYS.filter((k) => set.counts[k] > 0).map((k) => (
                      <div key={k} className="flex justify-between border-b py-1">
                        <span>{TABLE_LABEL[k]}</span>
                        <span className="tabular-nums">{set.counts[k].toLocaleString("id-ID")}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {set.detachedLogs > 0 && (
                <p className="text-sm text-muted-foreground">
                  {set.detachedLogs} laporan kerja milik proyek yang dihapus tetap disimpan tanpa proyek, karena gajinya juga
                  membayar proyek yang masih ditahan. Rincian slip gajinya tidak berubah.
                </p>
              )}
              {set.activeLeft > 0 && (
                <p className="text-sm text-muted-foreground">
                  {set.activeLeft} proyek yang masuk sebelum tanggal ini belum diarsipkan, jadi tidak ikut dihapus.
                </p>
              )}

              {set.held.length > 0 && (
                <div>
                  <p className="mb-1 text-sm font-medium">Proyek arsip yang ditahan (tidak ikut dihapus)</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Project ID</TableHead>
                        <TableHead>Pelanggan</TableHead>
                        <TableHead>Alasan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {set.held.map((h) => (
                        <TableRow key={h.code}>
                          <TableCell className="font-mono text-xs">{h.code}</TableCell>
                          <TableCell>{h.customer}</TableCell>
                          <TableCell className="whitespace-normal">{h.reason}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {set.heldPurchases.length > 0 && (
                <div>
                  <p className="mb-1 text-sm font-medium">Pembelian yang ditahan (tidak ikut dihapus)</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>No. PO</TableHead>
                        <TableHead>Supplier</TableHead>
                        <TableHead>Alasan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {set.heldPurchases.map((h) => (
                        <TableRow key={h.code}>
                          <TableCell className="font-mono text-xs">{h.code}</TableCell>
                          <TableCell>{h.supplier}</TableCell>
                          <TableCell className="whitespace-normal">{h.reason}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {set.total > 0 && (
                <Alert>
                  <AlertDescription>
                    <p>
                      Aplikasi tidak menyimpan salinan. File Excel yang Anda unduh menjadi satu-satunya catatan data ini, dan
                      penghapusan tidak bisa dibatalkan.
                    </p>
                    <p>
                      Aturan pajak (UU KUP Pasal 28 ayat 11) mewajibkan catatan pembukuan disimpan 10 tahun. Simpan filenya di
                      lebih dari satu tempat.
                    </p>
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <DownloadButton href={`/api/arsip/unduh?bulan=${month}&tahun=${year}`} disabled={blocked} />
                {ready ? (
                  <EntityDialog
                    title={`Hapus permanen data sampai ${formatDate(cutoff)}`}
                    description={`${set.total.toLocaleString("id-ID")} baris akan dihapus dari aplikasi dan tidak bisa dikembalikan. Pastikan file arsip sudah tersimpan.`}
                    trigger="Hapus permanen"
                    triggerVariant="destructive"
                    fields={[{ name: "confirm", label: "Ketik HAPUS untuk melanjutkan", required: true, wide: true, placeholder: "HAPUS" }]}
                    hidden={{ logId: download.id }}
                    action={purgeArchive}
                    submitLabel="Hapus permanen"
                  />
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {blocked
                      ? "Tidak ada yang bisa diunduh atau dihapus."
                      : download
                        ? "Data berubah sejak arsip diunduh. Unduh ulang sebelum menghapus."
                        : "Unduh arsipnya dulu; tombol Hapus permanen muncul setelah itu."}
                  </span>
                )}
              </div>
              {ready && (
                <p className="text-sm text-muted-foreground">
                  Arsip diunduh {when(download.downloadedAt)} oleh {download.downloadedBy}. Isinya masih sama dengan data sekarang.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card className="gap-0 py-0">
        <CardHeader className="py-4">
          <CardTitle className="text-base">Riwayat penghapusan</CardTitle>
          <CardDescription>
            {settings.purgedUntil
              ? `Data sampai ${formatDate(settings.purgedUntil)} sudah dihapus permanen.`
              : "Belum pernah ada data yang dihapus permanen."}
          </CardDescription>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Data sampai</TableHead>
              <TableHead>Dihapus</TableHead>
              <TableHead>Oleh</TableHead>
              <TableHead className="text-right">Baris</TableHead>
              <TableHead className="text-right">Kas dibawa</TableHead>
              <TableHead>Ringkasan per bulan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.length === 0 && <EmptyRow colSpan={6}>Belum ada riwayat.</EmptyRow>}
            {history.map((l) => {
              const s = l.summary as unknown as ArchiveSummary;
              return (
                <TableRow key={l.id} className="align-top">
                  <TableCell className="whitespace-nowrap">{formatDate(l.cutoff)}</TableCell>
                  <TableCell className="whitespace-nowrap">{when(l.purgedAt!)}</TableCell>
                  <TableCell>{l.purgedBy}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.total.toLocaleString("id-ID")}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(s.carry.cash)}</TableCell>
                  <TableCell>
                    <details>
                      <summary className="cursor-pointer text-primary">{s.monthly.length} bulan</summary>
                      <table className="mt-2 text-xs">
                        <thead>
                          <tr className="text-left text-muted-foreground">
                            <th className="pr-3 font-normal">Bulan</th>
                            <th className="pr-3 text-right font-normal">Omset</th>
                            <th className="pr-3 text-right font-normal">HPP</th>
                            <th className="pr-3 text-right font-normal">OPEX</th>
                            <th className="pr-3 text-right font-normal">Kas masuk</th>
                            <th className="text-right font-normal">Kas keluar</th>
                          </tr>
                        </thead>
                        <tbody>
                          {s.monthly.map((m) => (
                            <tr key={`${m.year}-${m.month}`} className="tabular-nums">
                              <td className="pr-3">
                                {BULAN[m.month - 1]} {m.year}
                              </td>
                              <td className="pr-3 text-right">{formatRupiah(m.omset)}</td>
                              <td className="pr-3 text-right">{formatRupiah(m.hpp)}</td>
                              <td className="pr-3 text-right">{formatRupiah(m.opex)}</td>
                              <td className="pr-3 text-right">{formatRupiah(m.cashIn)}</td>
                              <td className="text-right">{formatRupiah(m.cashOut)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}
