import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatDate, monthRange } from "@/lib/dates";
import { getSettings } from "@/lib/settings";

/**
 * Peringatan di halaman berfilter bulan: periode yang dibuka sudah dihapus permanen (Pengaturan › Arsip Data),
 * jadi yang tampil hanya sisa data yang ditahan dan angkanya tidak lengkap.
 * `year`/`month` = bulan PALING AWAL yang ditampilkan halaman (dashboard menampilkan 6 bulan ke belakang).
 */
export async function PurgedNotice({ year, month }: { year: number; month: number }) {
  const { purgedUntil } = await getSettings();
  if (!purgedUntil || monthRange(year, month).start > purgedUntil) return null;
  return (
    <Alert className="mb-4">
      <AlertDescription>
        Data sampai {formatDate(purgedUntil)} sudah dihapus permanen. Untuk periode sampai tanggal itu, yang tampil hanya data
        yang masih ditahan, jadi angkanya tidak lengkap. Data lengkapnya ada di file arsip yang diunduh saat menghapus.
      </AlertDescription>
    </Alert>
  );
}
