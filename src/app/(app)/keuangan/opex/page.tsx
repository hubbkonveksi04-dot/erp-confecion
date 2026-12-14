import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import type { FieldDef } from "@/components/fields";
import { MonthFilter, SelectFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDay, monthRange, readMonthParams, toInputDate, todayInput } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { lookupOptions } from "@/lib/options";
import { deleteExpense, saveExpense } from "../actions";

export const metadata: Metadata = { title: "Biaya Operasional" };

const SOURCE_LABEL = { MANUAL: "", PAYROLL: "Gaji", RETUR: "Retur" } as const;

export default async function ExpensesPage({ searchParams }: PageProps<"/keuangan/opex">) {
  await requireRole("OWNER", "ADMIN");
  const sp = await searchParams;
  const { month, year } = readMonthParams(sp);
  const category = typeof sp.kategori === "string" ? sp.kategori : "";
  const { start, end } = monthRange(year, month);

  const [expenses, projects] = await Promise.all([
    db.expense.findMany({
      where: { date: { gte: start, lt: end }, ...(category && { category }) },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      include: { project: { select: { id: true, code: true } }, payroll: { select: { id: true, code: true } } },
    }),
    db.project.findMany({ where: { status: { in: ["WAITING_LIST", "PRODUKSI"] }, archivedAt: null }, orderBy: { entryDate: "desc" }, include: { customer: { select: { name: true } } } }),
  ]);
  const categories = await lookupOptions(
    "KATEGORI_OPEX",
    expenses.map((e) => e.category),
  );
  const fields: FieldDef[] = [
    { name: "date", label: "Tanggal", type: "date", required: true },
    { name: "category", label: "Kategori", type: "select", options: categories, required: true },
    { name: "description", label: "Keterangan", required: true, wide: true, placeholder: "mis. Makan 8 orang, servis mesin lubang" },
    { name: "amount", label: "Nominal (Rp)", type: "money", required: true },
    {
      name: "projectId",
      label: "Terkait proyek (opsional)",
      type: "select",
      options: projects.map((p) => ({ value: p.id, label: `${p.code.split("/")[0]} · ${p.customer.name}` })),
      emptyOption: "–",
    },
  ];

  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const byCategory = new Map<string, number>();
  for (const e of expenses) byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount);

  return (
    <>
      <PageHeader
        title="Biaya Operasional"
        description="Pengeluaran harian & OPEX. Gaji dan biaya retur tercatat otomatis dari modulnya."
        actions={
          <div className="flex flex-wrap gap-2">
            <MonthFilter month={month} year={year} />
            <EntityDialog title="Catat pengeluaran" trigger="Catat pengeluaran" fields={fields} values={{ date: todayInput(), category: "Lain-lain" }} action={saveExpense} />
          </div>
        }
      />
      <PurgedNotice year={year} month={month} />
      <div className="mb-4">
        <SelectFilter param="kategori" value={category} options={categories} emptyOption="Semua kategori" label="Filter kategori" />
      </div>

      {byCategory.size > 1 && (
        <Card className="mb-6 gap-0 py-0">
          <CardHeader className="py-4">
            <CardTitle className="text-base">Per kategori</CardTitle>
          </CardHeader>
          <Table>
            <TableBody>
              {[...byCategory.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([c, v]) => (
                  <TableRow key={c}>
                    <TableCell>{c}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(v)}</TableCell>
                    <TableCell className="w-1/2">
                      <div className="h-2 rounded bg-muted">
                        <div className="h-2 rounded bg-primary" style={{ width: `${Math.round((v / total) * 100)}%` }} />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Kategori</TableHead>
              <TableHead>Keterangan</TableHead>
              <TableHead className="text-right">Nominal</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {expenses.length === 0 && <EmptyRow colSpan={5}>Belum ada pengeluaran di bulan ini.</EmptyRow>}
            {expenses.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap">{formatDay(e.date)}</TableCell>
                <TableCell>
                  {e.category}
                  {e.source !== "MANUAL" && (
                    <Badge variant="outline" className="ml-2">
                      {SOURCE_LABEL[e.source]}
                    </Badge>
                  )}
                </TableCell>
                <TableCell>
                  {e.payroll ? (
                    <Link href={`/sdm/gaji/${e.payroll.id}`} className="text-primary hover:underline">
                      {e.description}
                    </Link>
                  ) : (
                    e.description
                  )}
                  {e.project && <div className="font-mono text-xs text-muted-foreground">{e.project.code}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(e.amount)}</TableCell>
                <TableCell>
                  {e.source === "MANUAL" && (
                    <div className="flex justify-end">
                      <EntityDialog
                        title="Ubah pengeluaran"
                        trigger="Ubah"
                        triggerVariant="ghost"
                        fields={fields}
                        hidden={{ id: e.id }}
                        values={{ date: toInputDate(e.date), category: e.category, description: e.description, amount: String(e.amount), projectId: e.projectId ?? "" }}
                        action={saveExpense}
                      />
                      <ActionButton action={deleteExpense.bind(null, e.id)} confirm="Hapus pengeluaran ini?">
                        Hapus
                      </ActionButton>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {expenses.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={3}>Total</TableCell>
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
