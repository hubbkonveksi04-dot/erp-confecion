import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { toInputDate } from "@/lib/dates";
import { projectFormOptions } from "../../form-options";
import { ProjectForm } from "../../project-form";

export const metadata: Metadata = { title: "Ubah proyek" };

export default async function EditProjectPage({ params }: PageProps<"/proyek/[id]/ubah">) {
  await requireRole("OWNER", "ADMIN");
  const { id } = await params;
  const p = await db.project.findUnique({ where: { id }, include: { items: { orderBy: { sortOrder: "asc" } } } });
  if (!p) notFound();
  // Proyek arsip hanya bisa dilihat; pulihkan dulu dari halaman detailnya.
  if (p.archivedAt) redirect(`/proyek/${id}`);
  const options = await projectFormOptions(p.items);

  return (
    <>
      <PageHeader title={`Ubah ${p.code}`} />
      <ProjectForm
        initial={{
          id: p.id,
          customerId: p.customerId,
          pic: p.pic ?? "",
          entryDate: toInputDate(p.entryDate),
          deadline: toInputDate(p.deadline),
          service: p.service,
          status: p.status,
          sewingRate: String(p.sewingRate),
          notes: p.notes ?? "",
          items: p.items.map((i) => ({
            key: i.id,
            id: i.id,
            productId: i.productId ?? "",
            name: i.name,
            fabric: i.fabric ?? "",
            color: i.color ?? "",
            size: i.size ?? "",
            qty: String(i.qty),
            unitPrice: String(i.unitPrice),
            sewingRate: i.sewingRate?.toString() ?? "",
          })),
        }}
        {...options}
      />
    </>
  );
}
