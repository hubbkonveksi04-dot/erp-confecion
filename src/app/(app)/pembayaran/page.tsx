import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import type { FieldDef } from "@/components/fields";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDate, monthRange, readMonthParams, todayInput } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { PAYMENT_TYPE_LABEL } from "@/lib/labels";
import { customerOptions } from "@/lib/options";
import { deletePayment, savePayment } from "./actions";

export const metadata: Metadata = { title: "Pembayaran" };

export default async function PaymentsPage({ searchParams }: PageProps<"/pembayaran">) {
  await requireRole("OWNER", "ADMIN");
  const { month, year } = readMonthParams(await searchParams);
  const { start, end } = monthRange(year, month);
  const [payments, customers, projects] = await Promise.all([
    db.payment.findMany({
      where: { date: { gte: start, lt: end } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      include: {
        customer: { select: { name: true } },
        project: { select: { id: true, code: true } },
        invoice: { select: { id: true, code: true } },
      },
    }),
    customerOptions(),
    db.project.findMany({
      where: { status: { not: "DIKIRIM" }, archivedAt: null },
      orderBy: { entryDate: "desc" },
      include: { customer: { select: { name: true } } },
    }),
  ]);
  const total = payments.reduce((s, p) => s + p.amount, 0);

  const fields: FieldDef[] = [
    { name: "date", label: "Tanggal", type: "date", required: true },
    {
      name: "type",
      label: "Jenis pemasukan",
      type: "select",
      options: [
        { value: "DP", label: "DP proyek" },
        { value: "BONUS", label: "Bonus" },
        { value: "LAINNYA", label: "Pendapatan lainnya" },
      ],
      required: true,
    },
    {
      name: "projectId",
      label: "Proyek (wajib untuk DP)",
      type: "select",
      options: projects.map((p) => ({ value: p.id, label: `${p.code.split("/")[0]} · ${p.customer.name}` })),
      emptyOption: "–",
      wide: true,
    },
    { name: "customerId", label: "Pelanggan (bila tanpa proyek)", type: "select", options: customers, emptyOption: "–", wide: true },
    { name: "amount", label: "Nominal (Rp)", type: "money", required: true },
    { name: "method", label: "Metode", placeholder: "Transfer / Tunai" },
    { name: "notes", label: "Keterangan", wide: true },
  ];

  return (
    <>
      <PageHeader
        title="Pembayaran"
        description="Semua uang masuk: DP proyek, pembayaran invoice (dicatat dari halaman invoice), bonus, dan pendapatan lain."
        actions={
          <div className="flex flex-wrap gap-2">
            <MonthFilter month={month} year={year} />
            <EntityDialog title="Catat pemasukan" trigger="Catat pemasukan" fields={fields} values={{ date: todayInput(), type: "DP", method: "Transfer" }} action={savePayment} />
          </div>
        }
      />
      <PurgedNotice year={year} month={month} />
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Pelanggan</TableHead>
              <TableHead>Jenis</TableHead>
              <TableHead>Untuk</TableHead>
              <TableHead>Metode</TableHead>
              <TableHead className="text-right">Nominal</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {payments.length === 0 && <EmptyRow colSpan={7}>Belum ada pemasukan di bulan ini.</EmptyRow>}
            {payments.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="whitespace-nowrap">{formatDate(p.date)}</TableCell>
                <TableCell>{p.customer.name}</TableCell>
                <TableCell>{PAYMENT_TYPE_LABEL[p.type]}</TableCell>
                <TableCell>
                  {p.invoice ? (
                    <Link href={`/invoice/${p.invoice.id}`} className="font-mono text-xs text-primary hover:underline">
                      {p.invoice.code}
                    </Link>
                  ) : p.project ? (
                    <Link href={`/proyek/${p.project.id}`} className="font-mono text-xs text-primary hover:underline">
                      {p.project.code}
                    </Link>
                  ) : (
                    "–"
                  )}
                  {p.notes && <div className="text-xs text-muted-foreground">{p.notes}</div>}
                </TableCell>
                <TableCell>{p.method ?? "–"}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(p.amount)}</TableCell>
                <TableCell>
                  <ActionButton action={deletePayment.bind(null, p.id)} confirm="Hapus pembayaran ini?">
                    Hapus
                  </ActionButton>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {payments.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={5}>Total pemasukan bulan ini</TableCell>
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
