import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MonthFilter, SelectFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow, Stat } from "@/components/stat";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDate, monthRange, readMonthParams } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { PURCHASE_STATUS_LABEL, openPurchaseIds, purchaseSummary, purchaseSummaryInclude } from "@/lib/purchases";

export const metadata: Metadata = { title: "Pembelian Bahan" };

export default async function PurchasesPage({ searchParams }: PageProps<"/gudang/pembelian">) {
  await requireRole("OWNER", "ADMIN");
  const sp = await searchParams;
  const openOnly = sp.status === "belum";
  const { month, year } = readMonthParams(sp);
  const { start, end } = monthRange(year, month);

  const include = {
    ...purchaseSummaryInclude,
    supplier: { select: { name: true } },
    items: { ...purchaseSummaryInclude.items, select: { ...purchaseSummaryInclude.items.select, material: { select: { name: true } } } },
  };
  const openIds = await openPurchaseIds();
  const [rows, open] = await Promise.all([
    db.purchase.findMany({
      where: openOnly ? { id: { in: openIds } } : { date: { gte: start, lt: end } },
      orderBy: [{ date: "desc" }, { code: "desc" }],
      include,
    }),
    db.purchase.findMany({ where: { id: { in: openIds } }, include: purchaseSummaryInclude }),
  ]);
  const purchases = rows.map((p) => ({ ...p, sum: purchaseSummary(p) }));
  const total = purchases.reduce((s, p) => s + p.sum.total, 0);

  // Ringkasan dari semua pembelian yang belum selesai, tanpa batas bulan.
  let advance = 0;
  let debt = 0;
  for (const p of open) {
    const b = purchaseSummary(p).balance;
    if (b > 0) advance += b;
    else debt -= b;
  }

  return (
    <>
      <PageHeader
        title="Pembelian Bahan"
        description="Pesanan ke supplier. Kas berkurang saat supplier dibayar; stok bertambah saat barang diterima."
        actions={
          <div className="flex flex-wrap gap-2">
            <SelectFilter
              param="status"
              value={openOnly ? "belum" : ""}
              options={[{ value: "belum", label: "Belum selesai" }]}
              emptyOption="Per bulan"
              label="Tampilkan pembelian per bulan atau yang belum selesai"
              className="w-40"
            />
            {!openOnly && <MonthFilter month={month} year={year} />}
            <Button asChild>
              <Link href="/gudang/pembelian/baru">Pembelian baru</Link>
            </Button>
          </div>
        }
      />
      {!openOnly && <PurgedNotice year={year} month={month} />}
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Stat label="Uang muka di supplier" value={formatRupiah(advance)} hint="Sudah dibayar, barang belum datang" />
        <Stat label="Utang ke supplier" value={formatRupiah(debt)} hint="Barang sudah datang, belum dibayar" tone={debt > 0 ? "negative" : undefined} />
        <Stat label="Pembelian belum selesai" value={openIds.length} hint="Menunggu barang atau belum lunas" />
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>No. PO</TableHead>
              <TableHead>Tanggal</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead>Barang</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Sisa</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {purchases.length === 0 && (
              <EmptyRow colSpan={7}>{openOnly ? "Semua pembelian sudah selesai." : "Belum ada pembelian di bulan ini."}</EmptyRow>
            )}
            {purchases.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Link href={`/gudang/pembelian/${p.id}`} className="font-mono text-xs text-primary hover:underline">
                    {p.code}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(p.date)}</TableCell>
                <TableCell>{p.supplier.name}</TableCell>
                <TableCell className="max-w-72 truncate">{p.items.map((i) => i.material.name).join(", ")}</TableCell>
                <TableCell>
                  <Badge variant={p.sum.status === "SELESAI" ? "secondary" : "outline"}>{PURCHASE_STATUS_LABEL[p.sum.status]}</Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(p.sum.total)}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {p.sum.balance > 0 && <div>Uang muka {formatRupiah(p.sum.balance)}</div>}
                  {p.sum.balance < 0 && <div className="text-destructive">Utang {formatRupiah(-p.sum.balance)}</div>}
                  {p.sum.balance === 0 && p.sum.unpaid > 0 && <div>Belum dibayar {formatRupiah(p.sum.unpaid)}</div>}
                  {p.sum.balance === 0 && p.sum.unpaid === 0 && "–"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {purchases.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={5}>{openOnly ? "Total belum selesai" : "Total bulan ini"}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(total)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </Card>
    </>
  );
}
