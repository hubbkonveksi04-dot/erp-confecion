import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { requireRole } from "@/lib/dal";
import { todayInput } from "@/lib/dates";
import { materialOptions, supplierOptions } from "@/lib/options";
import { PurchaseForm } from "../purchase-form";

export const metadata: Metadata = { title: "Pembelian baru" };

export default async function NewPurchasePage() {
  await requireRole("OWNER", "ADMIN");
  const [suppliers, materials] = await Promise.all([supplierOptions(), materialOptions()]);
  return (
    <>
      <PageHeader title="Pembelian bahan baru" description="Stok bertambah saat barang diterima, dan kas berkurang saat supplier dibayar. Keduanya bisa di tanggal pembelian atau belakangan." />
      <PurchaseForm today={todayInput()} suppliers={suppliers} materials={materials} />
    </>
  );
}
