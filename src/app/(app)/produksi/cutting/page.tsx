import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import type { FieldDef } from "@/components/fields";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { formatDate, monthRange, readMonthParams, todayInput } from "@/lib/dates";
import { itemLabel, projectItemOptions } from "@/lib/options";
import { deleteCutting, saveCutting } from "../actions";

export const metadata: Metadata = { title: "Cutting" };

export default async function CuttingPage({ searchParams }: PageProps<"/produksi/cutting">) {
  await requireUser();
  const { month, year } = readMonthParams(await searchParams);
  const { start, end } = monthRange(year, month);

  const [cuttings, items] = await Promise.all([
    db.cutting.findMany({
      where: { date: { gte: start, lt: end } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      include: {
        projectItem: {
          include: { project: { select: { id: true, code: true } }, cuttings: { select: { qty: true } } },
        },
      },
    }),
    projectItemOptions(),
  ]);

  const fields: FieldDef[] = [
    { name: "date", label: "Tanggal", type: "date", required: true },
    { name: "qty", label: "Qty aktual hasil potong", type: "money", required: true },
    { name: "projectItemId", label: "Item proyek", type: "select", options: items, emptyOption: "Pilih item…", required: true, wide: true },
    { name: "notes", label: "Catatan", wide: true, placeholder: "mis. kain kurang 1 pcs" },
  ];

  return (
    <>
      <PageHeader
        title="Cutting"
        description="Hasil potong kain per item. Selisih = total qty aktual − qty order (PO)."
        actions={
          <div className="flex flex-wrap gap-2">
            <MonthFilter month={month} year={year} />
            <EntityDialog title="Catat hasil cutting" trigger="Catat cutting" fields={fields} values={{ date: todayInput() }} action={saveCutting} />
          </div>
        }
      />
      <PurgedNotice year={year} month={month} />
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Proyek</TableHead>
              <TableHead>Item</TableHead>
              <TableHead className="text-right">Qty aktual</TableHead>
              <TableHead className="text-right">Qty PO</TableHead>
              <TableHead className="text-right">Total dipotong</TableHead>
              <TableHead className="text-right">Selisih</TableHead>
              <TableHead>Catatan</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {cuttings.length === 0 && <EmptyRow colSpan={9}>Belum ada cutting di bulan ini.</EmptyRow>}
            {cuttings.map((c) => {
              const it = c.projectItem;
              const totalCut = it.cuttings.reduce((s, x) => s + x.qty, 0);
              const diff = totalCut - it.qty;
              return (
                <TableRow key={c.id}>
                  <TableCell className="whitespace-nowrap">{formatDate(c.date)}</TableCell>
                  <TableCell>
                    <Link href={`/proyek/${it.project.id}`} className="font-mono text-xs text-primary hover:underline">
                      {it.project.code.split("/")[0]}
                    </Link>
                  </TableCell>
                  <TableCell>{itemLabel(it, it.project.code).split(" · ").slice(1).join(" · ")}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.qty}</TableCell>
                  <TableCell className="text-right tabular-nums">{it.qty}</TableCell>
                  <TableCell className="text-right tabular-nums">{totalCut}</TableCell>
                  <TableCell className={`text-right tabular-nums ${diff < 0 ? "text-destructive" : ""}`}>
                    {diff > 0 ? `+${diff}` : diff}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{c.notes ?? ""}</TableCell>
                  <TableCell>
                    <ActionButton action={deleteCutting.bind(null, c.id)} confirm="Hapus catatan cutting ini?">
                      Hapus
                    </ActionButton>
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
