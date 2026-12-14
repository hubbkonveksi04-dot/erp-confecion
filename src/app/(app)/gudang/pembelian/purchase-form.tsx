"use client";

import { startTransition, useActionState, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError, useFormToast } from "@/components/form-feedback";
import { NativeSelect, type Option } from "@/components/fields";
import type { FormState } from "@/lib/form";
import { formatRupiah } from "@/lib/format";
import { savePurchase } from "../actions";

type MaterialOption = Option & { unit: string; price: number };
type Row = { key: string; materialId: string; qty: string; unitPrice: string };

const newRow = (): Row => ({ key: Math.random().toString(36).slice(2), materialId: "", qty: "", unitPrice: "" });

export function PurchaseForm({
  today,
  suppliers,
  materials,
}: {
  today: string;
  suppliers: Option[];
  materials: MaterialOption[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(savePurchase, {});
  const [rows, setRows] = useState<Row[]>([newRow()]);
  const [received, setReceived] = useState(state.values ? state.values.received === "on" : true);
  const [paidInFull, setPaidInFull] = useState(state.values ? state.values.paidInFull === "on" : true);
  useFormToast(state);
  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const total = rows.reduce((s, r) => s + Math.round((Number(r.qty) || 0) * (Number(r.unitPrice) || 0)), 0);

  return (
    // Dikirim lewat onSubmit, bukan prop `action`: dengan `action`, React mengosongkan form setelah server menolak,
    // sehingga supplier hilang dan centang kembali tercentang padahal state-nya tidak (simpan ulang jadi salah).
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="space-y-6"
    >
      <input type="hidden" name="items" value={JSON.stringify(rows.map(({ key: _k, ...r }) => r))} />
      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="pb-date">Tanggal *</Label>
            <Input id="pb-date" name="date" type="date" defaultValue={state.values?.date ?? today} required />
            <FieldError state={state} name="date" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="pb-supplier">Supplier *</Label>
            <NativeSelect id="pb-supplier" name="supplierId" defaultValue={state.values?.supplierId ?? ""} options={suppliers} emptyOption="Pilih supplier…" required />
            <FieldError state={state} name="supplierId" />
          </div>
          <div className="space-y-1.5 sm:col-span-3">
            <Label htmlFor="pb-notes">Catatan</Label>
            <Input id="pb-notes" name="notes" defaultValue={state.values?.notes ?? ""} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Barang</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {rows.map((r, idx) => {
            const m = materials.find((x) => x.value === r.materialId);
            return (
              <div key={r.key} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                <NativeSelect
                  aria-label={`Bahan baris ${idx + 1}`}
                  className="col-span-2 sm:col-span-1"
                  value={r.materialId}
                  options={materials}
                  emptyOption="Pilih bahan…"
                  onChange={(e) => {
                    const mm = materials.find((x) => x.value === e.target.value);
                    update(r.key, { materialId: e.target.value, unitPrice: r.unitPrice || (mm?.price ? String(mm.price) : "") });
                  }}
                />
                <Input aria-label={`Jumlah baris ${idx + 1}`} type="number" step="any" min={0} placeholder={m ? `Jumlah (${m.unit})` : "Jumlah"} value={r.qty} onChange={(e) => update(r.key, { qty: e.target.value })} />
                <Input aria-label={`Harga baris ${idx + 1}`} type="number" min={0} placeholder="Harga satuan" value={r.unitPrice} onChange={(e) => update(r.key, { unitPrice: e.target.value })} />
                <div className="text-right text-sm tabular-nums">{formatRupiah(Math.round((Number(r.qty) || 0) * (Number(r.unitPrice) || 0)))}</div>
                <Button type="button" variant="ghost" size="icon" aria-label={`Hapus baris ${idx + 1}`} disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            );
          })}
          <div className="flex items-center justify-between pt-2">
            <Button type="button" variant="outline" onClick={() => setRows((rs) => [...rs, newRow()])}>
              <Plus className="size-4" /> Tambah barang
            </Button>
            <div className="text-sm">
              Total <span className="font-semibold tabular-nums">{formatRupiah(total)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Penerimaan & pembayaran</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" name="received" checked={received} onChange={(e) => setReceived(e.target.checked)} className="mt-1" />
            <span>
              <span className="font-medium">Barang sudah diterima di tanggal ini</span>
              <span className="block text-muted-foreground">
                Hapus centang bila barang datang belakangan (bayar di muka). Stok baru bertambah saat penerimaan dicatat.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="paidInFull" checked={paidInFull} onChange={(e) => setPaidInFull(e.target.checked)} className="mt-1" />
            <span>
              <span className="font-medium">Sudah dibayar lunas di tanggal ini</span>
              <span className="block text-muted-foreground">Hapus centang untuk DP, cicilan, atau bayar belakangan.</span>
            </span>
          </label>
          {!paidInFull && (
            <div className="max-w-xs space-y-1.5 pl-6">
              <Label htmlFor="pb-paid">Dibayar sekarang (DP)</Label>
              <Input id="pb-paid" name="paidNow" type="number" min={0} step={1} inputMode="numeric" defaultValue={state.values?.paidNow ?? "0"} />
              <p className="text-xs text-muted-foreground">Boleh 0. Sisa pembayaran dicatat dari halaman detail pembelian.</p>
              <FieldError state={state} name="paidNow" />
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Menyimpan…" : "Simpan pembelian"}
        </Button>
      </div>
    </form>
  );
}
