import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/page-header";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { formatDate } from "@/lib/dates";
import { MOVE_TYPE_LABEL } from "@/lib/labels";
import { roundQty, signedQty } from "@/lib/stock";
import { deleteAdjustment } from "../../actions";

export const metadata: Metadata = { title: "Kartu Stok" };

export default async function StockCardPage({ params }: PageProps<"/gudang/stok/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const m = await db.material.findUnique({
    where: { id },
    include: {
      moves: {
        orderBy: [{ date: "asc" }, { createdAt: "asc" }],
        include: {
          purchaseItem: { include: { purchase: { select: { id: true, code: true } } } },
          projectCost: { include: { project: { select: { id: true, code: true } } } },
          return: { select: { code: true } },
        },
      },
    },
  });
  if (!m) notFound();

  const rows: { mv: (typeof m.moves)[number]; balance: number }[] = [];
  for (const mv of m.moves) {
    const prev = rows.length ? rows[rows.length - 1].balance : m.openingStock;
    rows.push({ mv, balance: roundQty(prev + signedQty(mv)) });
  }
  const balance = rows.length ? rows[rows.length - 1].balance : m.openingStock;

  return (
    <>
      <PageHeader title={`Kartu stok · ${m.name}`} description={`${m.code} · stok awal ${m.openingStock} ${m.unit} · stok sekarang ${balance} ${m.unit}`} />
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Jenis</TableHead>
              <TableHead>Referensi</TableHead>
              <TableHead className="text-right">Masuk</TableHead>
              <TableHead className="text-right">Keluar</TableHead>
              <TableHead className="text-right">Saldo</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && <EmptyRow colSpan={7}>Belum ada mutasi stok.</EmptyRow>}
            {rows.map(({ mv, balance: b }) => {
              const q = signedQty(mv);
              return (
                <TableRow key={mv.id}>
                  <TableCell className="whitespace-nowrap">{formatDate(mv.date)}</TableCell>
                  <TableCell>{MOVE_TYPE_LABEL[mv.type]}</TableCell>
                  <TableCell>
                    {mv.purchaseItem ? (
                      <Link href={`/gudang/pembelian/${mv.purchaseItem.purchase.id}`} className="text-primary hover:underline">
                        {mv.purchaseItem.purchase.code}
                      </Link>
                    ) : mv.projectCost ? (
                      <Link href={`/proyek/${mv.projectCost.project.id}`} className="text-primary hover:underline">
                        {mv.projectCost.project.code}
                      </Link>
                    ) : mv.return ? (
                      mv.return.code
                    ) : null}
                    {mv.notes && <div className="text-xs text-muted-foreground">{mv.notes}</div>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{q > 0 ? roundQty(q) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{q < 0 ? roundQty(-q) : ""}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{b}</TableCell>
                  <TableCell>
                    {mv.type === "ADJUST" && !mv.archiveCarry && user.role !== "PRODUKSI" && (
                      <ActionButton action={deleteAdjustment.bind(null, mv.id)} confirm="Hapus penyesuaian stok ini?">
                        Hapus
                      </ActionButton>
                    )}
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
