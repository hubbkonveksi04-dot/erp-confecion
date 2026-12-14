import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import type { FieldDef } from "@/components/fields";
import { PageHeader } from "@/components/page-header";
import { EmptyRow, Stat } from "@/components/stat";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDate, formatDateLong, todayInput } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { PURCHASE_STATUS_LABEL, purchaseSummary } from "@/lib/purchases";
import { roundQty } from "@/lib/stock";
import { deletePurchase, deleteReceipt, deleteSupplierPayment, receivePurchase, recordSupplierPayment } from "../../actions";

export const metadata: Metadata = { title: "Detail pembelian" };

export default async function PurchaseDetailPage({ params }: PageProps<"/gudang/pembelian/[id]">) {
  await requireRole("OWNER", "ADMIN");
  const { id } = await params;
  const p = await db.purchase.findUnique({
    where: { id },
    include: {
      supplier: true,
      payments: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] },
      items: { include: { material: true, stockMoves: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] } } },
    },
  });
  if (!p) notFound();
  const sum = purchaseSummary(p);
  const receipts = p.items
    .flatMap((i) => i.stockMoves.map((m) => ({ ...m, material: i.material })))
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.createdAt.getTime() - b.createdAt.getTime());
  const waitingItems = p.items.filter((i) => sum.remaining[i.id] > 0);
  const today = todayInput();

  const receiveFields: FieldDef[] = [
    { name: "date", label: "Tanggal diterima", type: "date", required: true },
    { name: "notes", label: "Catatan", placeholder: "mis. No. surat jalan supplier" },
    ...waitingItems.map(
      (i): FieldDef => ({
        name: `qty_${i.id}`,
        label: `${i.material.name} (${i.material.unit})`,
        type: "number",
        min: 0,
        help: `Sisa pesanan ${sum.remaining[i.id]} ${i.material.unit}. Kosongkan bila belum datang.`,
      }),
    ),
  ];
  const receiveValues = Object.fromEntries([
    ["date", today],
    ...waitingItems.map((i) => [`qty_${i.id}`, String(sum.remaining[i.id])]),
  ]);

  return (
    <>
      <PageHeader
        title={p.code}
        description={`${p.supplier.name} · ${formatDateLong(p.date)}${p.notes ? ` · ${p.notes}` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {sum.unpaid > 0 && (
              <EntityDialog
                title="Catat pembayaran ke supplier"
                description={`Sisa tagihan ${formatRupiah(sum.unpaid)}. Pembayaran masuk ke Arus Kas pada tanggalnya.`}
                trigger="Catat pembayaran"
                fields={[
                  { name: "date", label: "Tanggal bayar", type: "date", required: true },
                  { name: "amount", label: "Jumlah", type: "money", required: true },
                  { name: "method", label: "Cara bayar", placeholder: "Transfer / Tunai" },
                  { name: "notes", label: "Catatan", placeholder: "mis. Cicilan 2" },
                ]}
                values={{ date: today, amount: String(sum.unpaid) }}
                hidden={{ purchaseId: p.id }}
                action={recordSupplierPayment}
              />
            )}
            {waitingItems.length > 0 && (
              <EntityDialog
                title="Terima barang"
                description="Isi jumlah yang benar-benar datang. Boleh sebagian; sisanya bisa diterima lain kali."
                trigger="Terima barang"
                triggerVariant={sum.unpaid > 0 ? "outline" : "default"}
                fields={receiveFields}
                values={receiveValues}
                hidden={{ purchaseId: p.id }}
                action={receivePurchase}
              />
            )}
            <ActionButton
              action={deletePurchase.bind(null, p.id)}
              confirm={`Hapus ${p.code}? Semua pembayaran dan stok masuk dari pembelian ini ikut dibatalkan.`}
              redirectTo="/gudang/pembelian"
              variant="outline"
              size="default"
            >
              Hapus pembelian
            </ActionButton>
          </div>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Status"
          value={<Badge variant={sum.status === "SELESAI" ? "secondary" : "outline"}>{PURCHASE_STATUS_LABEL[sum.status]}</Badge>}
        />
        <Stat label="Total pesanan" value={formatRupiah(sum.total)} />
        <Stat label="Sudah dibayar" value={formatRupiah(sum.paid)} hint={sum.unpaid > 0 ? `Sisa ${formatRupiah(sum.unpaid)}` : "Lunas"} />
        <Stat
          label={sum.balance >= 0 ? "Uang muka di supplier" : "Utang ke supplier"}
          value={formatRupiah(Math.abs(sum.balance))}
          hint={`Barang diterima senilai ${formatRupiah(sum.receivedValue)}`}
          tone={sum.balance < 0 ? "negative" : undefined}
        />
      </div>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Kode</TableHead>
              <TableHead>Bahan</TableHead>
              <TableHead className="text-right">Dipesan</TableHead>
              <TableHead className="text-right">Diterima</TableHead>
              <TableHead className="text-right">Harga satuan</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {p.items.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="font-mono text-xs">{i.material.code}</TableCell>
                <TableCell className="font-medium">{i.material.name}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {i.qty} {i.material.unit}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {roundQty(i.qty - sum.remaining[i.id])} {i.material.unit}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(i.unitPrice)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(i.total)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={5}>Total</TableCell>
              <TableCell className="text-right tabular-nums">{formatRupiah(sum.total)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="gap-0 pb-0">
          <CardHeader className="pb-4">
            <CardTitle className="text-base">Pembayaran ke supplier</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>Keterangan</TableHead>
                  <TableHead className="text-right">Jumlah</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {p.payments.length === 0 && <EmptyRow colSpan={4}>Belum ada pembayaran.</EmptyRow>}
                {p.payments.map((sp) => (
                  <TableRow key={sp.id}>
                    <TableCell className="whitespace-nowrap">{formatDate(sp.date)}</TableCell>
                    <TableCell>{[sp.method, sp.notes].filter(Boolean).join(" · ") || "–"}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(sp.amount)}</TableCell>
                    <TableCell className="text-right">
                      <ActionButton
                        action={deleteSupplierPayment.bind(null, sp.id)}
                        confirm={`Hapus pembayaran ${formatRupiah(sp.amount)} tanggal ${formatDate(sp.date)}?`}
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

        <Card className="gap-0 pb-0">
          <CardHeader className="pb-4">
            <CardTitle className="text-base">Penerimaan barang</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>Bahan</TableHead>
                  <TableHead className="text-right">Jumlah</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {receipts.length === 0 && <EmptyRow colSpan={4}>Barang belum diterima.</EmptyRow>}
                {receipts.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="whitespace-nowrap">{formatDate(m.date)}</TableCell>
                    <TableCell>{m.material.name}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.qty} {m.material.unit}
                    </TableCell>
                    <TableCell className="text-right">
                      <ActionButton
                        action={deleteReceipt.bind(null, m.id)}
                        confirm={`Batalkan penerimaan ${m.qty} ${m.material.unit} ${m.material.name}? Stoknya ikut berkurang.`}
                      >
                        Batalkan
                      </ActionButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
