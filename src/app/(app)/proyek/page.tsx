import type { Metadata } from "next";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { EmptyRow } from "@/components/stat";
import { ProjectStatusBadge } from "@/components/status-badge";
import { requireUser } from "@/lib/dal";
import { formatDate } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { PROJECT_STATUS_LABEL, toOptions } from "@/lib/labels";
import { customerOptions } from "@/lib/options";
import { getProjects } from "@/lib/projects";

export const metadata: Metadata = { title: "List Proyek" };

export default async function ProjectsPage({ searchParams }: PageProps<"/proyek">) {
  const user = await requireUser();
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "";
  const customer = typeof sp.pelanggan === "string" ? sp.pelanggan : "";
  const archived = sp.arsip === "1";

  // Filter arsip dipasang di sini, bukan di getProjects, karena getProjects juga dipakai dashboard
  // (proyek arsip tetap dihitung di laporan bulan lamanya).
  const where: Prisma.ProjectWhereInput = { archivedAt: archived ? { not: null } : null };
  if (status && status in PROJECT_STATUS_LABEL) where.status = status as keyof typeof PROJECT_STATUS_LABEL;
  if (customer) where.customerId = customer;

  const [rows, customers] = await Promise.all([getProjects(where), customerOptions()]);
  const canSeeMoney = user.role !== "PRODUKSI";
  const totals = rows.reduce(
    (t, r) => ({ qty: t.qty + r.summary.qty, omset: t.omset + r.summary.omset, hpp: t.hpp + r.summary.hpp }),
    { qty: 0, omset: 0, hpp: 0 },
  );

  return (
    <>
      <PageHeader
        title="List Proyek"
        description={
          archived
            ? "Arsip: proyek tuntas yang disembunyikan dari daftar kerja. Buka proyeknya untuk memulihkan."
            : "Omset, HPP, dan profit dihitung otomatis dari item, biaya, dan laporan kerja."
        }
        actions={
          user.role !== "PRODUKSI" && (
            <Button asChild>
              <Link href="/proyek/baru">Proyek baru</Link>
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <SelectFilter
          param="arsip"
          value={archived ? "1" : ""}
          options={[{ value: "1", label: "Arsip" }]}
          emptyOption="Proyek aktif"
          label="Tampilkan proyek aktif atau arsip"
          className="w-36"
        />
        <SelectFilter
          param="status"
          value={status}
          options={toOptions(PROJECT_STATUS_LABEL)}
          emptyOption="Semua status"
          label="Filter status"
        />
        <SelectFilter
          param="pelanggan"
          value={customer}
          options={customers}
          emptyOption="Semua pelanggan"
          label="Filter pelanggan"
        />
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project ID</TableHead>
              <TableHead>Masuk</TableHead>
              <TableHead>Deadline</TableHead>
              <TableHead>Brand</TableHead>
              <TableHead>Artikel</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Produksi</TableHead>
              {canSeeMoney && (
                <>
                  <TableHead className="text-right">Omset</TableHead>
                  <TableHead className="text-right">HPP</TableHead>
                  <TableHead className="text-right">Profit</TableHead>
                </>
              )}
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={canSeeMoney ? 11 : 8}>{archived ? "Belum ada proyek di arsip." : "Belum ada proyek."}</EmptyRow>
            )}
            {rows.map(({ project: p, summary: s }) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Link href={`/proyek/${p.id}`} className="font-mono text-xs font-medium text-primary underline-offset-2 hover:underline">
                    {p.code}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(p.entryDate)}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(p.deadline)}</TableCell>
                <TableCell>{p.customer.name}</TableCell>
                <TableCell className="max-w-56 truncate" title={s.articles.join(", ")}>
                  {s.articles.join(", ") || "–"}
                </TableCell>
                <TableCell className="text-right tabular-nums">{s.qty}</TableCell>
                <TableCell className="text-right tabular-nums">{s.produced}</TableCell>
                {canSeeMoney && (
                  <>
                    <TableCell className="text-right tabular-nums">{formatRupiah(s.omset)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatRupiah(s.hpp)}
                      {s.laborIsEstimate && <span className="text-muted-foreground">*</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(s.profit)}</TableCell>
                  </>
                )}
                <TableCell>
                  <ProjectStatusBadge status={p.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {rows.length > 0 && canSeeMoney && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={5}>Total ({rows.length} proyek)</TableCell>
                <TableCell className="text-right tabular-nums">{totals.qty}</TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums">{formatRupiah(totals.omset)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(totals.hpp)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupiah(totals.omset - totals.hpp)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </Card>
      {canSeeMoney && (
        <p className="mt-2 text-xs text-muted-foreground">* HPP masih memuat estimasi upah jahit untuk qty yang belum dijahit (sisa qty × tarif).</p>
      )}
    </>
  );
}
