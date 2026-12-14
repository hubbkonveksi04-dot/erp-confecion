import type { Metadata } from "next";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { BULAN, readMonthParams } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { lookupOptions } from "@/lib/options";
import { cn } from "@/lib/utils";
import { BudgetGrid } from "./budget-grid";

export const metadata: Metadata = { title: "Anggaran" };

export default async function BudgetPage({ searchParams }: PageProps<"/keuangan/anggaran">) {
  await requireRole("OWNER", "ADMIN");
  const { month, year } = readMonthParams(await searchParams);
  const [budgets, expenses] = await Promise.all([
    db.budget.findMany({ where: { year } }),
    db.expense.findMany({
      where: { date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
      select: { date: true, category: true, amount: true },
    }),
  ]);
  const categories = (
    await lookupOptions("KATEGORI_OPEX", [...budgets.map((b) => b.category), ...expenses.map((e) => e.category)])
  ).map((o) => o.value);

  const empty = () => Array<number>(12).fill(0);
  const budget: Record<string, number[]> = {};
  const actual: Record<string, number[]> = {};
  for (const b of budgets) (budget[b.category] ??= empty())[b.month - 1] = b.amount;
  for (const e of expenses) (actual[e.category] ??= empty())[e.date.getUTCMonth()] += e.amount;

  const rows = categories
    .map((c) => ({ c, plan: budget[c]?.[month - 1] ?? 0, real: actual[c]?.[month - 1] ?? 0 }))
    .filter((r) => r.plan || r.real);

  return (
    <>
      <PageHeader
        title="Anggaran Pengeluaran"
        description="Rencana biaya per kategori per bulan, dibandingkan dengan realisasi dari Biaya Operasional (termasuk gaji)."
        actions={<MonthFilter month={month} year={year} />}
      />
      <PurgedNotice year={year} month={month} />

      <Card className="mb-6 gap-0 py-0">
        <CardHeader className="py-4">
          <CardTitle className="text-base">
            Anggaran vs realisasi · {BULAN[month - 1]} {year}
          </CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Kategori</TableHead>
              <TableHead className="text-right">Anggaran</TableHead>
              <TableHead className="text-right">Realisasi</TableHead>
              <TableHead className="w-1/3">Terpakai</TableHead>
              <TableHead className="text-right">Sisa</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && <EmptyRow colSpan={5}>Belum ada anggaran atau realisasi di bulan ini.</EmptyRow>}
            {rows.map((r) => {
              const pct = r.plan ? Math.round((r.real / r.plan) * 100) : r.real ? 100 : 0;
              return (
                <TableRow key={r.c}>
                  <TableCell className="font-medium">{r.c}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(r.plan)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(r.real)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded bg-muted">
                        <div className={cn("h-2 rounded", pct > 100 ? "bg-destructive" : "bg-primary")} style={{ width: `${Math.min(pct, 100)}%` }} />
                      </div>
                      <span className="w-10 text-right text-xs tabular-nums">{r.plan ? `${pct}%` : "–"}</span>
                    </div>
                  </TableCell>
                  <TableCell className={cn("text-right tabular-nums", r.plan - r.real < 0 && "text-destructive")}>{formatRupiah(r.plan - r.real)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <Card className="gap-0 py-0">
        <CardHeader className="py-4">
          <CardTitle className="text-base">Rencana anggaran {year}</CardTitle>
        </CardHeader>
        <BudgetGrid key={year} year={year} categories={categories} budget={budget} actual={actual} />
      </Card>
    </>
  );
}
