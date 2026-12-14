"use client";

import { useActionState, useState } from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FieldError, useFormToast } from "@/components/form-feedback";
import { NativeSelect, type Option } from "@/components/fields";
import type { FormState } from "@/lib/form";
import { formatRupiah } from "@/lib/format";
import { PROJECT_STATUS_LABEL, SERVICE_LABEL, toOptions } from "@/lib/labels";
import { saveProject } from "./actions";

export type ItemRow = {
  key: string;
  id?: string;
  productId: string;
  name: string;
  fabric: string;
  color: string;
  size: string;
  qty: string;
  unitPrice: string;
  sewingRate: string;
};

export type ProjectFormValues = {
  id?: string;
  customerId: string;
  pic: string;
  entryDate: string;
  deadline: string;
  service: string;
  status: string;
  sewingRate: string;
  notes: string;
  items: ItemRow[];
};

type ProductOption = Option & { price: number | null; fabric: string | null };

const newKey = () => Math.random().toString(36).slice(2);
const emptyRow = (): ItemRow => ({
  key: newKey(),
  productId: "",
  name: "",
  fabric: "",
  color: "",
  size: "",
  qty: "",
  unitPrice: "",
  sewingRate: "",
});

export function ProjectForm({
  initial,
  customers,
  products,
  fabrics,
  colors,
  sizes,
}: {
  initial: ProjectFormValues;
  customers: Option[];
  products: ProductOption[];
  fabrics: Option[];
  colors: Option[];
  sizes: Option[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveProject, {});
  const [rows, setRows] = useState<ItemRow[]>(initial.items.length ? initial.items : [emptyRow()]);
  const [projectRate, setProjectRate] = useState(initial.sewingRate);
  useFormToast(state);

  const isEdit = Boolean(initial.id);
  const v = (name: keyof ProjectFormValues) => state.values?.[name] ?? (initial[name] as string);
  const update = (key: string, patch: Partial<ItemRow>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const total = rows.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.unitPrice) || 0), 0);
  const totalQty = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
  const rateChanged =
    isEdit &&
    (projectRate !== initial.sewingRate ||
      rows.some((r) => {
        const old = initial.items.find((i) => i.id === r.id);
        return old && old.sewingRate !== r.sewingRate;
      }));

  const payload = JSON.stringify(
    rows.map((r) => ({
      id: r.id,
      productId: r.productId,
      name: r.name,
      fabric: r.fabric,
      color: r.color,
      size: r.size,
      qty: r.qty,
      unitPrice: r.unitPrice || "0",
      sewingRate: r.sewingRate,
    })),
  );

  const field = (name: keyof ProjectFormValues, label: string, el: React.ReactNode) => (
    <div className="space-y-1.5">
      <Label htmlFor={`p-${name}`}>{label}</Label>
      {el}
      <FieldError state={state} name={name} />
    </div>
  );

  return (
    <form action={action} className="space-y-6">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <input type="hidden" name="items" value={payload} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Data proyek</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            {field(
              "customerId",
              "Pelanggan / brand *",
              <NativeSelect
                id="p-customerId"
                name="customerId"
                defaultValue={v("customerId")}
                options={customers}
                emptyOption="Pilih pelanggan…"
                required
              />,
            )}
          </div>
          {field("pic", "PIC", <Input id="p-pic" name="pic" defaultValue={v("pic")} />)}
          {field(
            "service",
            "Jenis layanan",
            <NativeSelect id="p-service" name="service" defaultValue={v("service")} options={toOptions(SERVICE_LABEL)} />,
          )}
          {field(
            "entryDate",
            "Tanggal masuk *",
            <Input id="p-entryDate" name="entryDate" type="date" defaultValue={v("entryDate")} required />,
          )}
          {field("deadline", "Deadline", <Input id="p-deadline" name="deadline" type="date" defaultValue={v("deadline")} />)}
          {field(
            "status",
            "Status",
            <NativeSelect
              id="p-status"
              name="status"
              defaultValue={v("status")}
              options={toOptions(PROJECT_STATUS_LABEL)}
            />,
          )}
          {field(
            "sewingRate",
            "Tarif jahit default (Rp/pcs)",
            <Input
              id="p-sewingRate"
              name="sewingRate"
              type="number"
              min={0}
              value={projectRate}
              onChange={(e) => setProjectRate(e.target.value)}
            />,
          )}
          <div className="sm:col-span-2 lg:col-span-4">
            {field("notes", "Catatan", <Textarea id="p-notes" name="notes" rows={2} defaultValue={v("notes")} />)}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Item (Detail Proyek)</CardTitle>
          <CardDescription>
            Satu baris per kombinasi artikel × kain × warna × size. Tarif jahit item boleh dikosongkan untuk mengikuti tarif
            proyek.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="hidden grid-cols-[1.2fr_1.6fr_1fr_1fr_0.7fr_0.7fr_1fr_0.9fr_auto] gap-2 text-xs font-medium text-muted-foreground lg:grid">
            <span>Produk</span>
            <span>Nama item *</span>
            <span>Kain</span>
            <span>Warna</span>
            <span>Size</span>
            <span>Qty *</span>
            <span>Harga/pcs</span>
            <span>Tarif jahit</span>
            <span />
          </div>
          {rows.map((r, idx) => (
            <div
              key={r.key}
              className="grid grid-cols-2 gap-2 rounded-md border p-2 lg:grid-cols-[1.2fr_1.6fr_1fr_1fr_0.7fr_0.7fr_1fr_0.9fr_auto] lg:border-0 lg:p-0"
            >
              <NativeSelect
                aria-label={`Produk baris ${idx + 1}`}
                value={r.productId}
                options={products}
                emptyOption="–"
                onChange={(e) => {
                  const p = products.find((x) => x.value === e.target.value);
                  update(r.key, {
                    productId: e.target.value,
                    ...(p && {
                      name: r.name || p.label,
                      fabric: r.fabric || p.fabric || "",
                      unitPrice: r.unitPrice || (p.price != null ? String(p.price) : ""),
                    }),
                  });
                }}
              />
              <Input
                aria-label={`Nama item baris ${idx + 1}`}
                placeholder="mis. Kemeja Halden Navy"
                value={r.name}
                onChange={(e) => update(r.key, { name: e.target.value })}
              />
              <NativeSelect
                aria-label={`Kain baris ${idx + 1}`}
                value={r.fabric}
                options={fabrics}
                emptyOption="Kain"
                onChange={(e) => update(r.key, { fabric: e.target.value })}
              />
              <NativeSelect
                aria-label={`Warna baris ${idx + 1}`}
                value={r.color}
                options={colors}
                emptyOption="Warna"
                onChange={(e) => update(r.key, { color: e.target.value })}
              />
              <NativeSelect
                aria-label={`Size baris ${idx + 1}`}
                value={r.size}
                options={sizes}
                emptyOption="Size"
                onChange={(e) => update(r.key, { size: e.target.value })}
              />
              <Input
                aria-label={`Qty baris ${idx + 1}`}
                type="number"
                min={1}
                placeholder="Qty"
                value={r.qty}
                onChange={(e) => update(r.key, { qty: e.target.value })}
              />
              <Input
                aria-label={`Harga baris ${idx + 1}`}
                type="number"
                min={0}
                placeholder="Harga"
                value={r.unitPrice}
                onChange={(e) => update(r.key, { unitPrice: e.target.value })}
              />
              <Input
                aria-label={`Tarif jahit baris ${idx + 1}`}
                type="number"
                min={0}
                placeholder={projectRate || "Tarif"}
                value={r.sewingRate}
                onChange={(e) => update(r.key, { sewingRate: e.target.value })}
              />
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="Duplikat baris (mis. size lain)"
                  aria-label={`Duplikat baris ${idx + 1}`}
                  onClick={() =>
                    setRows((rs) => {
                      const i = rs.findIndex((x) => x.key === r.key);
                      const copy = { ...r, key: newKey(), id: undefined, size: "", qty: "" };
                      return [...rs.slice(0, i + 1), copy, ...rs.slice(i + 1)];
                    })
                  }
                >
                  <Copy className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="Hapus baris"
                  aria-label={`Hapus baris ${idx + 1}`}
                  disabled={rows.length === 1}
                  onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setRows((rs) => [...rs, emptyRow()])}>
              <Plus className="size-4" /> Tambah item
            </Button>
            <div className="text-sm">
              Total qty <span className="font-semibold tabular-nums">{totalQty}</span> pcs · Omset{" "}
              <span className="font-semibold tabular-nums">{formatRupiah(total)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {rateChanged && (
        <Card className="border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/20">
          <CardHeader>
            <CardTitle className="text-base">Tarif jahit berubah</CardTitle>
            <CardDescription>Perubahan akan dicatat di riwayat tarif proyek.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="p-tariffReason">Alasan perubahan</Label>
              <Input id="p-tariffReason" name="tariffReason" placeholder="mis. kesepakatan baru dengan penjahit" />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="updateLogs" defaultChecked className="mt-1" />
              <span>
                Perbarui juga laporan kerja yang <b>belum dibayar</b> dan masih memakai tarif lama. Laporan kerja yang sudah
                dibayar tidak berubah.
              </span>
            </label>
          </CardContent>
        </Card>
      )}

      <div className="flex justify-end gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Menyimpan…" : isEdit ? "Simpan perubahan" : "Buat proyek"}
        </Button>
      </div>
    </form>
  );
}
