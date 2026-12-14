import type { Metadata } from "next";
import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow, Stat } from "@/components/stat";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { addDays, formatDate, formatDay, monthRange, readMonthParams, today, toInputDate } from "@/lib/dates";
import { cashBalanceAt, cashEntries } from "@/lib/finance";
import { formatRupiah } from "@/lib/format";
import { deleteCashAdjustment, reconcileCash } from "../actions";

export const metadata: Metadata = { title: "Arus Kas" };

export default async function CashFlowPage({ searchParams }: PageProps<"/keuangan/arus-kas">) {
  await requireRole("OWNER");
  const { month, year } = readMonthParams(await searchParams);
  const { start, end } = monthRange(year, month);
  const { balance: opening, openingDate } = await cashBalanceAt(start);
  // Transaksi sebelum tanggal saldo awal tidak dihitung.
  const entries = (await cashEntries(start, end)).filter((e) => e.date >= openingDate);

  const rows: { e: (typeof entries)[number]; balance: number }[] = [];
  for (const e of entries) {
    const prev = rows.length ? rows[rows.length - 1].balance : opening;
    rows.push({ e, balance: prev + e.amountIn - e.amountOut });
  }
  const totalIn = entries.reduce((s, e) => s + e.amountIn, 0);
  const totalOut = entries.reduce((s, e) => s + e.amountOut, 0);
  const closing = opening + totalIn - totalOut;
  const adjustments = await db.cashAdjustment.findMany({
    where: { date: { gte: start, lt: end } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  // Bawaan tanggal pencocokan: hari ini, atau hari terakhir bulan yang sedang dilihat bila bulan itu sudah lewat.
  const lastDay = addDays(end, -1);
  const reconcileDate = toInputDate(lastDay < today() ? lastDay : today());

  return (
    <>
      <PageHeader
        title="Arus Kas"
        description="Disusun otomatis dari pembayaran masuk, biaya operasional, gaji, pembayaran ke supplier, dan pencocokan saldo."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <MonthFilter month={month} year={year} />
            <EntityDialog
              title="Cocokkan saldo"
              description="Isi total uang yang benar-benar ada (kas tunai + rekening) pada akhir tanggal itu. Selisihnya dengan saldo di aplikasi dicatat sebagai penyesuaian; saldo awal di Pengaturan tidak berubah."
              trigger="Cocokkan saldo"
              triggerVariant="outline"
              fields={[
                { name: "date", label: "Tanggal", type: "date", required: true },
                { name: "actualBalance", label: "Saldo sebenarnya", type: "money", required: true },
                { name: "notes", label: "Catatan", placeholder: "mis. biaya admin bank, belanja tunai tidak tercatat" },
              ]}
              values={{ date: reconcileDate }}
              action={reconcileCash}
            />
          </div>
        }
      />
      <PurgedNotice year={year} month={month} />
      {start < openingDate && (
        <Alert className="mb-4">
          <AlertDescription>
            Saldo awal kas berlaku mulai {formatDate(openingDate)} (atur di Pengaturan). Transaksi sebelum tanggal itu tidak dihitung.
          </AlertDescription>
        </Alert>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Saldo awal bulan" value={formatRupiah(opening)} />
        <Stat label="Pemasukan" value={formatRupiah(totalIn)} tone="positive" />
        <Stat label="Pengeluaran" value={formatRupiah(totalOut)} tone="negative" />
        <Stat label="Saldo akhir" value={formatRupiah(closing)} hint={totalIn >= totalOut ? "💰 arus kas positif" : "⚠️ arus kas negatif"} />
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Jenis</TableHead>
              <TableHead>Referensi</TableHead>
              <TableHead>Keterangan</TableHead>
              <TableHead className="text-right">Masuk</TableHead>
              <TableHead className="text-right">Keluar</TableHead>
              <TableHead className="text-right">Saldo</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow className="bg-muted/30">
              <TableCell colSpan={6} className="font-medium">
                Saldo awal
              </TableCell>
              <TableCell className="text-right font-medium tabular-nums">{formatRupiah(opening)}</TableCell>
            </TableRow>
            {rows.length === 0 && <EmptyRow colSpan={7}>Tidak ada transaksi di bulan ini.</EmptyRow>}
            {rows.map(({ e, balance }) => (
              <TableRow key={`${e.kind}-${e.id}`}>
                <TableCell className="whitespace-nowrap">{formatDay(e.date)}</TableCell>
                <TableCell>{e.kind}</TableCell>
                <TableCell className="max-w-48 truncate">
                  {e.href ? (
                    <Link href={e.href} className="text-primary hover:underline">
                      {e.ref}
                    </Link>
                  ) : (
                    e.ref
                  )}
                </TableCell>
                <TableCell className="max-w-80 truncate" title={e.description}>
                  {e.description}
                </TableCell>
                <TableCell className="text-right tabular-nums text-emerald-700 dark:text-emerald-400">{e.amountIn ? formatRupiah(e.amountIn) : ""}</TableCell>
                <TableCell className="text-right tabular-nums text-destructive">{e.amountOut ? formatRupiah(e.amountOut) : ""}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(balance)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={4}>Total bulan ini</TableCell>
              <TableCell className="text-right tabular-nums">{formatRupiah(totalIn)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatRupiah(totalOut)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatRupiah(closing)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Card>

      {adjustments.length > 0 && (
        <Card className="mt-6 gap-0 pb-0">
          <CardHeader className="pb-4">
            <CardTitle className="text-base">Pencocokan saldo bulan ini</CardTitle>
            <CardDescription>Hapus bila pencocokan salah, lalu cocokkan ulang.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tanggal</TableHead>
                  <TableHead className="text-right">Di aplikasi</TableHead>
                  <TableHead className="text-right">Sebenarnya</TableHead>
                  <TableHead className="text-right">Selisih</TableHead>
                  <TableHead>Catatan</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {adjustments.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="whitespace-nowrap">{formatDate(a.date)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(a.recordedBalance)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(a.actualBalance)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${a.amount < 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"}`}>
                      {a.amount > 0 ? "+" : "−"}
                      {formatRupiah(Math.abs(a.amount))}
                    </TableCell>
                    <TableCell className="max-w-64 truncate" title={a.notes ?? undefined}>
                      {a.notes ?? "–"}
                    </TableCell>
                    <TableCell className="text-right">
                      <ActionButton
                        action={deleteCashAdjustment.bind(null, a.id)}
                        confirm={`Hapus penyesuaian ${formatRupiah(Math.abs(a.amount))} tanggal ${formatDate(a.date)}?`}
                      >
                        Hapus
                      </ActionButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}
