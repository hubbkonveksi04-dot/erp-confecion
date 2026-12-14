"use client";

import { useActionState, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FieldError, useFormToast } from "@/components/form-feedback";
import type { FormState } from "@/lib/form";
import { HARI } from "@/lib/format";
import { LOGO_MAX_BYTES } from "@/lib/logo";
import { saveSettings } from "./actions";

export type SettingsValues = {
  companyName: string;
  address: string;
  district: string;
  phone: string;
  email: string;
  ownerName: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  invoiceTerms: string;
  openingCashBalance: string;
  openingCashDate: string;
  payrollWeekStart: string;
  payrollPayDay: string;
  logo: string;
};

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function SettingsForm({ initial, cashNote }: { initial: SettingsValues; cashNote?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSettings, {});
  const [logo, setLogo] = useState(initial.logo);
  const fileRef = useRef<HTMLInputElement>(null);
  useFormToast(state);

  // Setelah gagal validasi, tampilkan lagi isian terakhir pengguna.
  const v = (name: keyof SettingsValues) => state.values?.[name] ?? initial[name];

  function onLogoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      toast.error("Logo harus PNG, JPG, atau WEBP.");
      e.target.value = "";
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      toast.error(`Ukuran logo maksimal ${LOGO_MAX_BYTES / 1024} KB.`);
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setLogo(String(reader.result));
    reader.readAsDataURL(file);
  }

  const text = (name: keyof SettingsValues, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} defaultValue={v(name)} {...props} />
      <FieldError state={state} name={name} />
    </div>
  );

  return (
    <form action={action} className="max-w-3xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Profil perusahaan</CardTitle>
          <CardDescription>Alamat kop surat masih akan didiskusikan; bisa diubah kapan saja di sini.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">{text("companyName", "Nama perusahaan", { required: true })}</div>
          <div className="sm:col-span-2">{text("address", "Alamat")}</div>
          {text("district", "Kecamatan / Kota")}
          {text("phone", "Nomor telepon")}
          {text("email", "Email", { type: "email" })}
          {text("ownerName", "Owner")}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Logo</CardTitle>
          <CardDescription>PNG/JPG/WEBP, maksimal {LOGO_MAX_BYTES / 1024} KB. Disimpan di database (tanpa Storage).</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4">
          <input type="hidden" name="logo" value={logo} />
          <div className="flex size-20 items-center justify-center overflow-hidden rounded-md border bg-muted/40">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="Logo" className="size-full object-contain" />
            ) : (
              <span className="text-xs text-muted-foreground">Belum ada</span>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
              Pilih gambar
            </Button>
            {logo && (
              <Button type="button" variant="ghost" onClick={() => setLogo("")}>
                Hapus
              </Button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onLogoChange} />
          <FieldError state={state} name="logo" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rekening pembayaran</CardTitle>
          <CardDescription>Ditampilkan di Invoice.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          {text("bankName", "Bank")}
          {text("bankAccountNumber", "Nomor rekening", { inputMode: "numeric" })}
          {text("bankAccountName", "Atas nama")}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Syarat & ketentuan invoice</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          <Textarea name="invoiceTerms" rows={6} defaultValue={v("invoiceTerms")} aria-label="Syarat dan ketentuan" />
          <FieldError state={state} name="invoiceTerms" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Keuangan & gaji</CardTitle>
          <CardDescription>Gaji dihitung per minggu, mulai hari yang dipilih.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {text("openingCashBalance", "Saldo awal kas (Rp)", { type: "number", min: 0, step: 1 })}
          {text("openingCashDate", "Saldo awal per tanggal", { type: "date", required: true })}
          {cashNote && <p className="text-xs text-muted-foreground sm:col-span-2">{cashNote}</p>}
          {(["payrollWeekStart", "payrollPayDay"] as const).map((name) => (
            <div key={name} className="space-y-1.5">
              <Label htmlFor={name}>{name === "payrollWeekStart" ? "Minggu gaji dimulai" : "Hari gajian"}</Label>
              <select id={name} name={name} defaultValue={v(name)} className={selectClass}>
                {HARI.map((h, i) => (
                  <option key={h} value={i}>
                    {h}
                  </option>
                ))}
              </select>
              <FieldError state={state} name={name} />
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Menyimpan…" : "Simpan pengaturan"}
        </Button>
      </div>
    </form>
  );
}
