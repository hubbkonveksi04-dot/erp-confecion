import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import type { FieldDef } from "@/components/fields";
import { InlineSelect } from "@/components/inline-select";
import { PageHeader } from "@/components/page-header";
import { EmptyRow, Stat } from "@/components/stat";
import { loadProjectFacts } from "@/lib/archive";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { formatDate, formatDateLong, todayInput } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { COST_LABEL, PROGRESS_LABEL, PROJECT_STATUS_LABEL, SERVICE_LABEL, toOptions } from "@/lib/labels";
import { lookupOptions, materialOptions } from "@/lib/options";
import { getProject } from "@/lib/projects";
import { savePayment } from "../../pembayaran/actions";
import {
  archiveProject,
  deleteCost,
  deleteProject,
  restoreProject,
  saveCost,
  updateItemProgress,
  updateProjectStatus,
} from "../actions";

const DP_FIELDS: FieldDef[] = [
  { name: "date", label: "Tanggal", type: "date", required: true },
  { name: "amount", label: "Nominal DP (Rp)", type: "money", required: true },
  { name: "method", label: "Metode" },
  { name: "notes", label: "Keterangan" },
];

export async function generateMetadata({ params }: PageProps<"/proyek/[id]">): Promise<Metadata> {
  const { id } = await params;
  const p = await db.project.findUnique({ where: { id }, select: { code: true } });
  return { title: p?.code ?? "Proyek" };
}

export default async function ProjectDetailPage({ params, searchParams }: PageProps<"/proyek/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const { disimpan } = await searchParams;
  const data = await getProject(id);
  if (!data) notFound();
  const { project: p, summary: s } = data;
  const canEdit = user.role !== "PRODUKSI";
  // Proyek arsip hanya bisa dilihat; semua tombol ubah disembunyikan sampai dipulihkan.
  const archived = Boolean(p.archivedAt);
  const canChange = canEdit && !archived;
  const canArchive = canChange && p.status !== "WAITING_LIST" && p.status !== "PRODUKSI";
  const [facts] = canArchive ? await loadProjectFacts({ id }) : [];
  const archiveConfirm =
    `Arsipkan ${p.code}? Proyek disembunyikan dari daftar dan tidak bisa diubah sampai dipulihkan.` +
    (facts?.soft.length ? `

Perhatian: ${facts.soft.join("; ")}.` : "");

  const [costs, tariffChanges, units, materials] = await Promise.all([
    db.projectCost.findMany({ where: { projectId: id }, orderBy: { date: "asc" }, include: { material: true } }),
    db.tariffChange.findMany({
      where: { projectId: id },
      orderBy: { createdAt: "desc" },
      include: { user: { select: { name: true } }, projectItem: { select: { name: true, size: true } } },
    }),
    lookupOptions("SATUAN"),
    materialOptions(),
  ]);

  const costFields: FieldDef[] = [
    { name: "date", label: "Tanggal", type: "date", required: true },
    { name: "category", label: "Kategori biaya", type: "select", options: toOptions(COST_LABEL), required: true },
    {
      name: "materialId",
      label: "Ambil dari stok gudang",
      type: "select",
      options: materials,
      emptyOption: "– tidak (biaya lain) –",
      help: "Bila dipilih, stok bahan otomatis berkurang.",
      wide: true,
    },
    { name: "description", label: "Deskripsi jasa / bahan", required: true, wide: true, placeholder: "mis. Kancing" },
    { name: "qty", label: "Jumlah", type: "number", required: true },
    { name: "unit", label: "Satuan", type: "select", options: units, emptyOption: "–" },
    { name: "unitPrice", label: "Harga satuan (Rp)", type: "money", required: true, wide: true },
  ];

  return (
    <>
      <PageHeader
        title={p.code}
        description={`${p.customer.name} · ${SERVICE_LABEL[p.service]} · masuk ${formatDateLong(p.entryDate)}${
          p.deadline ? ` · deadline ${formatDateLong(p.deadline)}` : ""
        }`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InlineSelect
              label="Status proyek"
              value={p.status}
              options={toOptions(PROJECT_STATUS_LABEL)}
              action={updateProjectStatus.bind(null, p.id)}
              className="h-9 w-40"
              disabled={archived}
            />
            {canEdit && archived && (
              <ActionButton action={restoreProject.bind(null, p.id)} variant="outline" size="default">
                Pulihkan
              </ActionButton>
            )}
            {canChange && (
              <>
                <EntityDialog
                  title={`Catat DP ${p.code.split("/")[0]}`}
                  trigger="Catat DP"
                  triggerVariant="outline"
                  fields={DP_FIELDS}
                  hidden={{ projectId: p.id, type: "DP" }}
                  values={{ date: todayInput(), method: "Transfer" }}
                  action={savePayment}
                />
                <Button variant="outline" asChild>
                  <Link href={`/proyek/${p.id}/ubah`}>Ubah</Link>
                </Button>
                {canArchive && (
                  <ActionButton action={archiveProject.bind(null, p.id)} confirm={archiveConfirm} variant="outline" size="default">
                    Arsipkan
                  </ActionButton>
                )}
                <ActionButton
                  action={deleteProject.bind(null, p.id)}
                  confirm={`Hapus proyek ${p.code}? Tindakan ini tidak bisa dibatalkan.`}
                  redirectTo="/proyek"
                  variant="ghost"
                  size="default"
                >
                  Hapus
                </ActionButton>
              </>
            )}
          </div>
        }
      />

      {archived && (
        <Alert className="mb-4">
          <AlertDescription>
            Proyek ini diarsipkan pada{" "}
            {p.archivedAt!.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "long" })}. Datanya hanya bisa
            dilihat{canEdit ? "; klik Pulihkan untuk mengubahnya lagi." : "."}
          </AlertDescription>
        </Alert>
      )}

      {typeof disimpan === "string" && (
        <Alert className="mb-4">
          <AlertDescription>
            Proyek disimpan.
            {disimpan.startsWith("tarif-") &&
              ` ${disimpan.slice(6)} laporan kerja yang belum dibayar ikut diperbarui ke tarif baru.`}
          </AlertDescription>
        </Alert>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Stat label="Qty order" value={`${s.qty} pcs`} hint={`Diproduksi ${s.produced} · Dikirim ${s.shipped}`} />
        {canEdit ? (
          <>
            <Stat label="Omset" value={formatRupiah(s.omset)} />
            <Stat label="HPP" value={formatRupiah(s.hpp)} hint={s.laborIsEstimate ? "termasuk estimasi sisa jahitan" : "aktual"} />
            <Stat label="Profit" value={formatRupiah(s.profit)} tone={s.profit >= 0 ? "positive" : "negative"} />
            <Stat label="HPP / pcs" value={formatRupiah(s.hppPerPcs)} />
            <Stat label="DP diterima" value={formatRupiah(s.dp)} hint={`Ditagih ${s.invoiced} pcs`} />
          </>
        ) : (
          <Stat label="Tarif jahit default" value={formatRupiah(p.sewingRate)} />
        )}
      </div>

      <Card className="mb-6 gap-0 py-0">
        <CardHeader className="py-4">
          <CardTitle className="text-base">Detail Proyek</CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead>Kain</TableHead>
              <TableHead>Warna</TableHead>
              <TableHead>Size</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              {canEdit && <TableHead className="text-right">Harga</TableHead>}
              {canEdit && <TableHead className="text-right">Subtotal</TableHead>}
              <TableHead className="text-right">Tarif jahit</TableHead>
              <TableHead className="text-right">Cutting</TableHead>
              <TableHead className="text-right">Produksi</TableHead>
              <TableHead className="text-right">Terkirim</TableHead>
              <TableHead className="text-right">Ditagih</TableHead>
              <TableHead>Progres</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.items.map(({ item, ...i }) => (
              <TableRow key={item.id}>
                <TableCell className="font-medium">{item.name}</TableCell>
                <TableCell>{item.fabric ?? "–"}</TableCell>
                <TableCell>{item.color ?? "–"}</TableCell>
                <TableCell>{item.size ?? "–"}</TableCell>
                <TableCell className="text-right tabular-nums">{item.qty}</TableCell>
                {canEdit && <TableCell className="text-right tabular-nums">{formatRupiah(item.unitPrice)}</TableCell>}
                {canEdit && <TableCell className="text-right tabular-nums">{formatRupiah(i.subtotal)}</TableCell>}
                <TableCell className="text-right tabular-nums">
                  {formatRupiah(i.rate)}
                  {item.sewingRate != null && <span className="ml-1 text-xs text-muted-foreground">(item)</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{i.cut}</TableCell>
                <TableCell className="text-right tabular-nums">{i.produced}</TableCell>
                <TableCell className="text-right tabular-nums">{i.shipped}</TableCell>
                <TableCell className="text-right tabular-nums">{i.invoiced}</TableCell>
                <TableCell>
                  <InlineSelect
                    label={`Progres ${item.name}`}
                    value={item.progress}
                    options={toOptions(PROGRESS_LABEL)}
                    action={updateItemProgress.bind(null, item.id)}
                    className="h-8 w-36"
                    disabled={archived}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      {canEdit && (
        <Card className="mb-6 gap-0 py-0">
          <CardHeader className="flex flex-row items-center justify-between gap-2 py-4">
            <div>
              <CardTitle className="text-base">Produksi & HPP</CardTitle>
              <CardDescription>
                Upah jahit dihitung otomatis dari laporan kerja (sama dengan yang dibayar di gaji). Tambahkan biaya lain di sini.
              </CardDescription>
            </div>
            {canChange && (
              <EntityDialog
                title="Tambah biaya HPP"
                trigger="Tambah biaya"
                fields={costFields}
                hidden={{ projectId: p.id }}
                values={{ date: todayInput(), category: "OTHER", qty: "1" }}
                action={saveCost}
              />
            )}
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tanggal</TableHead>
                <TableHead>Kategori</TableHead>
                <TableHead>Deskripsi</TableHead>
                <TableHead className="text-right">Jumlah</TableHead>
                <TableHead className="text-right">Harga</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="bg-muted/30">
                <TableCell>–</TableCell>
                <TableCell>Labor Cost</TableCell>
                <TableCell>
                  Upah jahit {s.laborIsEstimate && <Badge variant="outline">termasuk estimasi sisa qty × tarif</Badge>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{s.qty} pcs</TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums">{formatRupiah(s.labor)}</TableCell>
                <TableCell />
              </TableRow>
              {costs.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="whitespace-nowrap">{formatDate(c.date)}</TableCell>
                  <TableCell>{COST_LABEL[c.category]}</TableCell>
                  <TableCell>
                    {c.description}
                    {c.material && <span className="ml-1 text-xs text-muted-foreground">(stok {c.material.code})</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.qty} {c.unit ?? ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(c.unitPrice)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(c.total)}</TableCell>
                  <TableCell>
                    {canChange && (
                      <ActionButton action={deleteCost.bind(null, c.id)} confirm={`Hapus biaya "${c.description}"?`}>
                        Hapus
                      </ActionButton>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={5}>Total HPP</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(s.hpp)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </Card>
      )}

      {canEdit && (
        <Card className="gap-0 py-0">
          <CardHeader className="py-4">
            <CardTitle className="text-base">Riwayat tarif jahit</CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Waktu</TableHead>
                <TableHead>Berlaku untuk</TableHead>
                <TableHead className="text-right">Tarif lama</TableHead>
                <TableHead className="text-right">Tarif baru</TableHead>
                <TableHead>Oleh</TableHead>
                <TableHead>Alasan</TableHead>
                <TableHead className="text-right">Laporan diperbarui</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tariffChanges.length === 0 && <EmptyRow colSpan={7}>Belum ada perubahan tarif.</EmptyRow>}
              {tariffChanges.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="whitespace-nowrap">
                    {t.createdAt.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" })}
                  </TableCell>
                  <TableCell>{t.projectItem ? `${t.projectItem.name} ${t.projectItem.size ?? ""}` : "Proyek (default)"}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.oldRate != null ? formatRupiah(t.oldRate) : "ikut proyek"}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.newRate != null ? formatRupiah(t.newRate) : "ikut proyek"}</TableCell>
                  <TableCell>{t.user?.name ?? "–"}</TableCell>
                  <TableCell>{t.reason ?? "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.updatedLogs}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      {p.notes && (
        <p className="mt-6 whitespace-pre-line text-sm text-muted-foreground">
          <b>Catatan:</b> {p.notes}
        </p>
      )}
    </>
  );
}
