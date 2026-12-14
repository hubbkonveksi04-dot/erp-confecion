import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import type { FieldDef } from "@/components/fields";
import { InlineSelect } from "@/components/inline-select";
import { MonthFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { formatDate, monthRange, readMonthParams, toInputDate, todayInput } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { RETURN_ACTION_LABEL, RETURN_STATUS_LABEL, toOptions } from "@/lib/labels";
import { itemLabel, materialOptions } from "@/lib/options";
import { deleteReturn, saveReturn, updateReturnStatus } from "./actions";

export const metadata: Metadata = { title: "Retur & Perbaikan" };

export default async function ReturnsPage({ searchParams }: PageProps<"/produksi/retur">) {
  const user = await requireUser();
  const canEdit = user.role !== "PRODUKSI";
  const { month, year } = readMonthParams(await searchParams);
  const { start, end } = monthRange(year, month);

  const returns = await db.return.findMany({
    where: { date: { gte: start, lt: end } },
    orderBy: [{ date: "desc" }, { code: "desc" }],
    include: {
      projectItem: { include: { project: { select: { code: true, customer: { select: { name: true } } } } } },
      material: { select: { name: true, unit: true } },
      expense: { select: { id: true } },
    },
  });

  // Item yang bisa diretur: yang sudah pernah dikirim (proyek arsip harus dipulihkan dulu).
  const [shippedItems, materials] = await Promise.all([
    db.projectItem.findMany({
      where: { deliveryItems: { some: {} }, project: { archivedAt: null } },
      include: { project: { select: { code: true, customer: { select: { name: true } } } } },
      orderBy: { project: { entryDate: "desc" } },
    }),
    materialOptions(),
  ]);
  const itemOptions = shippedItems.map((i) => ({ value: i.id, label: `${itemLabel(i, i.project.code)} · ${i.project.customer.name}` }));

  const fields: FieldDef[] = [
    { name: "date", label: "Tanggal retur", type: "date", required: true },
    { name: "qty", label: "Qty retur", type: "money", required: true },
    { name: "projectItemId", label: "Item (yang sudah dikirim)", type: "select", options: itemOptions, emptyOption: "Pilih item…", required: true, wide: true },
    { name: "reason", label: "Alasan retur", wide: true, placeholder: "mis. jahitan lepas, salah ukuran" },
    { name: "action", label: "Tindakan", type: "select", options: toOptions(RETURN_ACTION_LABEL), required: true },
    { name: "status", label: "Status", type: "select", options: toOptions(RETURN_STATUS_LABEL), required: true },
    { name: "cost", label: "Biaya / nominal (Rp)", type: "money", help: "Otomatis tercatat sebagai pengeluaran." },
    { name: "materialId", label: "Bahan terpakai", type: "select", options: materials, emptyOption: "–" },
    { name: "materialQty", label: "Jumlah bahan", type: "number", help: "Mengurangi stok bahan." },
    { name: "notes", label: "Catatan", wide: true },
  ];

  const totalCost = returns.reduce((s, r) => s + r.cost, 0);

  return (
    <>
      <PageHeader
        title="Retur & Perbaikan"
        description="Barang dikembalikan pelanggan. Biaya perbaikan/refund otomatis masuk pengeluaran dan laba bersih."
        actions={
          <div className="flex flex-wrap gap-2">
            <MonthFilter month={month} year={year} />
            {canEdit && (
              <EntityDialog
                title="Catat retur"
                trigger="Catat retur"
                fields={fields}
                values={{ date: todayInput(), action: "PERBAIKAN", status: "MENUNGGU_BARANG", cost: "0" }}
                action={saveReturn}
                wide
              />
            )}
          </div>
        }
      />
      <PurgedNotice year={year} month={month} />
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID Retur</TableHead>
              <TableHead>Tanggal</TableHead>
              <TableHead>Pelanggan</TableHead>
              <TableHead>Item</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead>Alasan</TableHead>
              <TableHead>Tindakan</TableHead>
              <TableHead className="text-right">Nominal</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {returns.length === 0 && <EmptyRow colSpan={10}>Tidak ada retur di bulan ini.</EmptyRow>}
            {returns.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-mono text-xs">{r.code}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(r.date)}</TableCell>
                <TableCell>{r.projectItem.project.customer.name}</TableCell>
                <TableCell className="max-w-64">
                  {itemLabel(r.projectItem, r.projectItem.project.code)}
                  {r.material && (
                    <div className="text-xs text-muted-foreground">
                      Bahan: {r.material.name} {r.materialQty} {r.material.unit}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.qty}</TableCell>
                <TableCell>{r.reason ?? "–"}</TableCell>
                <TableCell>{RETURN_ACTION_LABEL[r.action]}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.cost ? formatRupiah(r.cost) : "–"}
                  {r.expense && <div className="text-xs text-muted-foreground">✓ tercatat</div>}
                </TableCell>
                <TableCell>
                  <InlineSelect
                    label={`Status ${r.code}`}
                    value={r.status}
                    options={toOptions(RETURN_STATUS_LABEL)}
                    action={updateReturnStatus.bind(null, r.id)}
                  />
                </TableCell>
                <TableCell>
                  {canEdit && (
                    <div className="flex justify-end">
                      <EntityDialog
                        title={`Ubah ${r.code}`}
                        trigger="Ubah"
                        triggerVariant="ghost"
                        fields={fields}
                        hidden={{ id: r.id }}
                        values={{
                          date: toInputDate(r.date),
                          qty: String(r.qty),
                          projectItemId: r.projectItemId,
                          reason: r.reason ?? "",
                          action: r.action,
                          status: r.status,
                          cost: String(r.cost),
                          materialId: r.materialId ?? "",
                          materialQty: r.materialQty?.toString() ?? "",
                          notes: r.notes ?? "",
                        }}
                        action={saveReturn}
                        wide
                      />
                      <ActionButton action={deleteReturn.bind(null, r.id)} confirm={`Hapus ${r.code}?`}>
                        Hapus
                      </ActionButton>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {returns.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={7}>Total biaya retur</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(totalCost)}</TableCell>
                <TableCell colSpan={2} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </Card>
    </>
  );
}
