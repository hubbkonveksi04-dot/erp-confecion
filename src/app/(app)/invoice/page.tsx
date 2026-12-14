import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow } from "@/components/stat";
import { PAYMENT_STATUS_LABEL, invoiceInclude, invoiceTotals } from "@/lib/billing";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDate, monthRange, readMonthParams, today } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicesPage({ searchParams }: PageProps<"/invoice">) {
  await requireRole("OWNER", "ADMIN");
  const { month, year } = readMonthParams(await searchParams);
  const { start, end } = monthRange(year, month);
  const invoices = await db.invoice.findMany({
    where: { date: { gte: start, lt: end } },
    orderBy: [{ date: "desc" }, { code: "desc" }],
    include: invoiceInclude,
  });
  const rows = invoices.map((inv) => ({ inv, t: invoiceTotals(inv) }));
  const now = today();
  const sum = (k: "total" | "paid" | "remaining") => rows.filter((r) => r.inv.status === "TERBIT").reduce((s, r) => s + r.t[k], 0);

  return (
    <>
      <PageHeader
        title="Invoice"
        description="Draft bisa dihapus; setelah diterbitkan invoice dikunci dan hanya pembayarannya yang bertambah."
        actions={
          <div className="flex flex-wrap gap-2">
            <MonthFilter month={month} year={year} />
            <Button asChild>
              <Link href="/invoice/baru">Invoice baru</Link>
            </Button>
          </div>
        }
      />
      <PurgedNotice year={year} month={month} />
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>No. Invoice</TableHead>
              <TableHead>Tanggal</TableHead>
              <TableHead>Jatuh tempo</TableHead>
              <TableHead>Pelanggan</TableHead>
              <TableHead>Proyek</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Dibayar</TableHead>
              <TableHead className="text-right">Sisa</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && <EmptyRow colSpan={9}>Belum ada invoice di bulan ini.</EmptyRow>}
            {rows.map(({ inv, t }) => {
              const overdue = inv.status === "TERBIT" && t.remaining > 0 && inv.dueDate && inv.dueDate < now;
              return (
                <TableRow key={inv.id}>
                  <TableCell>
                    <Link href={`/invoice/${inv.id}`} className="font-mono text-xs text-primary hover:underline">
                      {inv.code}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(inv.date)}</TableCell>
                  <TableCell className={`whitespace-nowrap ${overdue ? "font-medium text-destructive" : ""}`}>{formatDate(inv.dueDate)}</TableCell>
                  <TableCell>{inv.customer.name}</TableCell>
                  <TableCell className="font-mono text-xs">{inv.projects.map((p) => p.project.code.split("/")[0]).join(", ")}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(t.total)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(t.paid)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(t.remaining)}</TableCell>
                  <TableCell>
                    {inv.status === "DRAFT" ? (
                      <Badge variant="outline">Draft</Badge>
                    ) : (
                      <Badge variant={t.status === "LUNAS" ? "secondary" : overdue ? "destructive" : "default"}>
                        {overdue ? "Lewat jatuh tempo" : PAYMENT_STATUS_LABEL[t.status]}
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          {rows.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={5}>Total invoice terbit</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(sum("total"))}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(sum("paid"))}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(sum("remaining"))}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </Card>
    </>
  );
}
