import type { Metadata } from "next";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ActionButton } from "@/components/action-button";
import { EntityDialog } from "@/components/entity-dialog";
import type { FieldDef } from "@/components/fields";
import { PageHeader } from "@/components/page-header";
import { EmptyRow } from "@/components/stat";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatRupiah } from "@/lib/format";
import { customerTier } from "@/lib/labels";
import { saveCustomer, toggleCustomer } from "./actions";

export const metadata: Metadata = { title: "Pelanggan" };

const FIELDS: FieldDef[] = [
  { name: "name", label: "Nama pelanggan / brand", required: true, wide: true },
  { name: "pic", label: "Nama kontak (PIC)" },
  { name: "phone", label: "Nomor telepon" },
  { name: "email", label: "Email", type: "email" },
  { name: "address", label: "Alamat lengkap", type: "textarea", wide: true },
  { name: "notes", label: "Catatan khusus", type: "textarea", wide: true },
];

export default async function CustomersPage() {
  await requireRole("OWNER", "ADMIN");
  const [customers, items] = await Promise.all([
    db.customer.findMany({ orderBy: [{ active: "desc" }, { code: "asc" }] }),
    db.projectItem.findMany({ select: { qty: true, unitPrice: true, project: { select: { customerId: true } } } }),
  ]);
  const omzet = new Map<string, number>();
  for (const i of items) omzet.set(i.project.customerId, (omzet.get(i.project.customerId) ?? 0) + i.qty * i.unitPrice);

  return (
    <>
      <PageHeader
        title="Pelanggan"
        description="Omzet = total nilai proyek pelanggan. Tier: Bronze < Rp10 jt ≤ Silver < Rp100 jt ≤ Gold."
        actions={<EntityDialog title="Tambah pelanggan" trigger="Tambah pelanggan" fields={FIELDS} action={saveCustomer} />}
      />
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Kode</TableHead>
              <TableHead>Nama / Brand</TableHead>
              <TableHead>PIC</TableHead>
              <TableHead>Telepon</TableHead>
              <TableHead className="text-right">Omzet</TableHead>
              <TableHead>Tier</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {customers.length === 0 && <EmptyRow colSpan={7}>Belum ada pelanggan.</EmptyRow>}
            {customers.map((c) => {
              // archivedRevenue: omzet proyek yang sudah dihapus permanen lewat Arsip Data.
              const total = (omzet.get(c.id) ?? 0) + c.archivedRevenue;
              return (
                <TableRow key={c.id} className={c.active ? undefined : "text-muted-foreground"}>
                  <TableCell className="font-mono text-xs">{c.code}</TableCell>
                  <TableCell className="font-medium">
                    {c.name}
                    {!c.active && (
                      <Badge variant="outline" className="ml-2">
                        Nonaktif
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{c.pic ?? "–"}</TableCell>
                  <TableCell>{c.phone ?? "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupiah(total)}</TableCell>
                  <TableCell>{customerTier(total)}</TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <EntityDialog
                        title={`Ubah ${c.code}`}
                        trigger="Ubah"
                        triggerVariant="ghost"
                        fields={FIELDS}
                        hidden={{ id: c.id }}
                        values={{
                          name: c.name,
                          pic: c.pic ?? "",
                          phone: c.phone ?? "",
                          email: c.email ?? "",
                          address: c.address ?? "",
                          notes: c.notes ?? "",
                        }}
                        action={saveCustomer}
                      />
                      <ActionButton action={toggleCustomer.bind(null, c.id)}>
                        {c.active ? "Nonaktifkan" : "Aktifkan"}
                      </ActionButton>
                    </div>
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
