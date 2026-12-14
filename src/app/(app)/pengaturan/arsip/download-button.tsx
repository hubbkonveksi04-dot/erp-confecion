"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * Unduh file arsip lewat fetch (bukan link biasa) supaya halaman bisa dimuat ulang begitu file selesai dibuat:
 * tombol "Hapus permanen" baru muncul setelah unduhan tercatat di server.
 */
export function DownloadButton({ href, disabled }: { href: string; disabled?: boolean }) {
  const [pending, setPending] = useState(false);
  const router = useRouter();

  async function download() {
    setPending(true);
    try {
      const res = await fetch(href, { cache: "no-store" });
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !type.includes("spreadsheetml")) {
        const body = type.includes("json") ? ((await res.json()) as { error?: string }) : null;
        toast.error(body?.error ?? "Arsip gagal dibuat. Muat ulang halaman lalu coba lagi.");
        return;
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "arsip-data.xlsx";
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      toast.success("Arsip diunduh. Simpan filenya di tempat aman sebelum menghapus.");
      router.refresh();
    } catch {
      toast.error("Arsip gagal diunduh. Periksa koneksi lalu coba lagi.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Button type="button" variant="outline" disabled={pending || disabled} onClick={download}>
      {pending ? "Menyiapkan arsip…" : "Unduh arsip (.xlsx)"}
    </Button>
  );
}
