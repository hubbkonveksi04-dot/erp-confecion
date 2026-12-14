import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { daysBetween, formatDate, monthRange, readMonthParams } from "@/lib/dates";
import { DELIVERY_STATUS_LABEL } from "@/lib/labels";

export const metadata: Metadata = { title: "Surat Jalan" };

export default async function DeliveriesPage({ searchParams }: PageProps<"/surat-jalan">) {
  await requireUser();
  const { month, year } = readMonthParams(await searchParams);
  const { start, end } = monthRange(year, month);
  const deliveries = await db.delivery.findMany({
    where: { date: { gte: start, lt: end } },
    orderBy: [{ date: "desc" }, { code: "desc" }],
    include: {
      customer: { select: { name: true } },
      items: { include: { projectItem: { select: { name: true } } } },
    },
  });

  return (
    <>
      <PageHeader
        title="Surat Jalan"
        description="Pengiriman barang ke pelanggan, termasuk qty diterima, selisih, dan lead time."
        actions={
          <div className="flex flex-wrap gap-2">
            <MonthFilter month={month} year={year} />
            <Button asChild>
              <Link href="/surat-jalan/baru">Surat jalan baru</Link>
            </Button>
          </div>
        }
      />
      <PurgedNotice year={year} month={month} />
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>No. Surat Jalan</TableHead>
              <TableHead>Tgl kirim</TableHead>
              <TableHead>Pelanggan</TableHead>
              <TableHead>Artikel</TableHead>
              <TableHead className="text-right">Qty kirim</TableHead>
              <TableHead className="text-right">Diterima</TableHead>
              <TableHead className="text-right">Selisih</TableHead>
              <TableHead>Tgl diterima</TableHead>
              <TableHead className="text-right">Lead time</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {deliveries.length === 0 && <EmptyRow colSpan={10}>Belum ada surat jalan di bulan ini.</EmptyRow>}
            {deliveries.map((d) => {
              const sent = d.items.reduce((s, i) => s + i.qty, 0);
              const received = d.status === "DITERIMA" ? d.items.reduce((s, i) => s + (i.receivedQty ?? 0), 0) : null;
              return (
                <TableRow key={d.id}>
                  <TableCell>
                    <Link href={`/surat-jalan/${d.id}`} className="font-mono text-xs text-primary hover:underline">
                      {d.code}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(d.date)}</TableCell>
                  <TableCell>{d.customer.name}</TableCell>
                  <TableCell className="max-w-56 truncate">{[...new Set(d.items.map((i) => i.projectItem.name))].join(", ")}</TableCell>
                  <TableCell className="text-right tabular-nums">{sent}</TableCell>
                  <TableCell className="text-right tabular-nums">{received ?? "–"}</TableCell>
                  <TableCell className={`text-right tabular-nums ${received != null && received < sent ? "text-destructive" : ""}`}>
                    {received != null ? received - sent : "–"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(d.receivedDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{d.receivedDate ? `${daysBetween(d.date, d.receivedDate)} hari` : "–"}</TableCell>
                  <TableCell>
                    <Badge variant={d.status === "DITERIMA" ? "secondary" : "outline"}>{DELIVERY_STATUS_LABEL[d.status]}</Badge>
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
