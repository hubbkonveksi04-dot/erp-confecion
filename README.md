# ERP Hubb Konveksi

Aplikasi web internal untuk menggantikan Excel/Google Sheets Hubb Konveksi: proyek, produksi, gudang, pengiriman, penagihan, gaji mingguan, dan keuangan. Rencana lengkap ada di [PLAN.md](PLAN.md).

**Stack:** Next.js 16 (App Router) · TypeScript · Prisma 6 + PostgreSQL · Tailwind + shadcn/ui · login berbasis cookie (jose + bcrypt).

## Modul

| Menu | Isi |
|---|---|
| Dashboard | Omset, HPP, laba kotor/bersih (accrual atau cash basis), piutang, proyek berjalan, deadline, stok menipis, tren 6 bulan |
| Proyek | List & detail proyek, item (artikel × kain × warna × size), HPP otomatis, tarif jahit + riwayatnya, DP |
| Produksi | Cutting, laporan kerja harian (dasar gaji borongan & HPP), absensi harian, retur & perbaikan |
| Gudang | Stok bahan baku + kartu stok, stok opname, pembelian bahan (PO) termasuk bayar di muka/cicilan dan barang datang bertahap |
| Pengiriman & Penagihan | Surat jalan (+ konfirmasi diterima), invoice gabungan beberapa proyek, pembayaran; cetak PDF |
| Keuangan | Arus kas, biaya operasional (kas harian), anggaran vs realisasi |
| SDM | Karyawan, penggajian mingguan + slip gaji |
| Master Data / Pengaturan | Pelanggan, supplier, produk, aset, daftar pilihan, info perusahaan, pengguna |
| Arsip Data (Owner) | Arsipkan proyek tuntas; unduh lalu hapus permanen data lama, dengan saldo kas, stok, dan omzet pelanggan dibawa |

Dokumen (Invoice, Surat Jalan, Slip Gaji) dibuat sebagai halaman HTML A4 di `/cetak/...` lalu disimpan
sebagai PDF dari dialog cetak browser — tidak ada file yang disimpan di server. File arsip Excel
(Arsip Data) juga dibuat saat diminta dan langsung diunduh, tidak disimpan.

## Menjalankan di komputer lokal

Butuh Node.js 22+ dan Docker.

```bash
npm install
cp .env.example .env        # lalu isi SESSION_SECRET dan SEED_OWNER_PASSWORD
npm run db:up               # Postgres lokal di port 55440
npm run db:migrate          # buat tabel
npm run db:seed             # pengaturan awal, daftar pilihan, akun owner pertama
npm run dev                 # http://localhost:3000
```

Login memakai `SEED_OWNER_EMAIL` dan `SEED_OWNER_PASSWORD` dari `.env`. Setelah masuk, ganti password lewat **Pengaturan › Pengguna**.

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Server development |
| `npm run build` / `npm start` | Build & jalankan versi produksi |
| `npm run typecheck` / `npm run lint` | Pemeriksaan kode |
| `npm run db:migrate` | Buat migrasi baru dari `prisma/schema.prisma` |
| `npm run db:seed` | Isi data awal (aman dijalankan berulang) |
| `npm run db:studio` | Lihat isi database di browser |
| `npm run import:excel -- "<folder>"` | Import data dari Excel lama (lihat di bawah) |

## Testing

**1. Pemeriksaan kode** (cepat, tanpa database):

```bash
npm run typecheck
npm run lint
```

**2. Uji end-to-end di browser** — semua alur dari login, proyek, produksi, gudang, invoice, gaji,
dashboard, arsip & hapus data lama, sampai pembelian bayar di muka dan cocokkan saldo kas, hak akses keuangan, dan mode gelap (224 cek, ±3 menit). Butuh Docker (`npm run db:up`) dan Google Chrome.

```bash
npm run build          # wajib setiap kali kode berubah
npm run test:e2e       # semua fase
npm run test:e2e -- 5  # tampilkan hasil mulai fase 5 saja
```

Uji memakai database terpisah `erp_test` yang dikosongkan setiap kali dijalankan, dan server di port
3100 — data development di `.env` tidak tersentuh. Pakai Edge: `E2E_BROWSER=msedge npm run test:e2e`.
Skenario per fase ada di `e2e/fase0.mjs` … `e2e/fase8.mjs` (semua nama & angka fiktif);
screenshot tersimpan di `e2e/screenshots/`.

**3. Coba manual** — `npm run dev`, buka http://localhost:3000, login dengan akun owner dari `.env`.

## Manual pengguna

Panduan pemakaian untuk Owner, Admin, dan Produksi: [docs/manual/manual.pdf](docs/manual/manual.pdf)
(sumber LaTeX: `docs/manual/manual.tex`).

```bash
cd docs/manual
pdflatex manual.tex && pdflatex manual.tex   # dua kali agar daftar isi terisi
```

Screenshot di `docs/manual/img/` diambil dari data fiktif `erp_test`: jalankan `npm run test:e2e`,
lalu `next start -p 3100` dengan `DATABASE_URL` ke `erp_test`, lalu
`node docs/manual/screenshots.mjs http://localhost:3100 owner@hubb.local uji-e2e-password`.
Jangan ambil screenshot dari database berisi data asli, karena gambarnya ikut masuk repo publik.

## Struktur

```
prisma/schema.prisma          skema database (bertambah per fase)
prisma/seed.ts                data awal (daftar pilihan dari dropdown Excel lama)
src/proxy.ts                  arahkan ke /login bila belum punya sesi
src/lib/dal.ts                requireUser / requireRole — WAJIB di setiap halaman & server action
src/lib/nav.ts                menu + pembatasan per role
src/app/(app)/...             halaman setelah login
src/app/login/                halaman login & logout
src/app/api/health/           health check untuk Render
src/lib/archive.ts            arsip proyek: syarat, peringatan, penjaga proyek arsip & periode terhapus
src/lib/purge.ts              hapus permanen: pemilihan baris, saldo yang dibawa, urutan hapus, pembanding
src/lib/purge-xlsx.ts         file arsip Excel
src/app/api/arsip/unduh/      unduh file arsip (khusus Owner)
```

**Role:** Owner (semua, termasuk menu Keuangan, angka keuangan di Dashboard, kelola pengguna, dan arsip data) · Admin (semua kecuali menu Keuangan, angka keuangan di Dashboard, pengguna, dan arsip data) · Produksi (proyek, produksi, gudang, pengiriman).

## Arsip & hapus data lama

Menu *Pengaturan › Arsip Data* (Owner). Cara pakainya ada di manual, Bab 10. Untuk pengembang:

- **Arsip** hanya menandai proyek (`Project.archivedAt`). Proyek arsip disembunyikan dari List Proyek dan
  pilihan form, dan setiap server action yang menyentuhnya menolak lewat `archivedError()`. Laporan dan
  dashboard tetap menghitungnya.
- **Hapus permanen** selalu lewat `buildPurgeSet()` di `src/lib/purge.ts`. Pratinjau, file unduhan, dan
  penghapusan memakai fungsi itu, jadi ketiganya tidak bisa berbeda. Kondisi baris yang dihapus hanya
  didefinisikan di `selectors()`.
- **Saldo yang dibawa** tidak ditulis ke kolom yang bisa diedit pengguna: kas ke `Setting.archivedCashNet`,
  stok ke baris `StockMove` bertanda `archiveCarry`, omzet ke `Customer.archivedRevenue`.
- **Urutan hapus di `executePurge()` jangan diubah sembarangan.** Relasi gaji → laporan kerja/absensi memakai
  `SET NULL`; kalau gajinya dihapus lebih dulu, laporan kerja diam-diam menjadi "belum digaji" dan terbayar
  lagi. `assertInvariants()` membatalkan transaksi bila saldo kas, stok, omzet, atau jumlah baris tidak cocok.
- Uji hapus permanen hanya di `erp_test` (`e2e/fase8.mjs`), jangan di database development atau produksi.
  Di produksi, backup dulu dengan `pg_dump` sebelum menghapus.

## Pembelian: pembayaran dan penerimaan terpisah

Satu `Purchase` adalah pesanan ke supplier. **Kas berkurang hanya lewat `SupplierPayment`** (DP, cicilan,
pelunasan), dan **stok bertambah hanya lewat `StockMove` IN yang menunjuk `PurchaseItem`** (boleh beberapa
kali per item). Arus Kas (`cashEntries`) membaca `SupplierPayment`, bukan total pembelian.

- Status dan saldo (uang muka / utang ke supplier) dihitung di `purchaseSummary()` (`src/lib/purchases.ts`);
  daftar "belum selesai" lewat `openPurchaseIds()`.
- Form pembelian baru tetap satu langkah: kedua centang (diterima, lunas) tercentang secara bawaan.
- Migrasi `20261212090000_pembayaran_supplier` membuat satu pembayaran lunas untuk setiap pembelian lama,
  sehingga saldo kas tidak berubah.
- Arsip Data hanya menghapus pembelian yang sudah selesai dan seluruh pembayaran/penerimaannya sampai batas;
  sisanya ditahan.

## Cocokkan saldo kas

Saldo awal kas (Pengaturan) diisi sekali. Bila saldo di aplikasi berbeda dengan uang sebenarnya, pengguna
memakai **Cocokkan saldo** di Arus Kas: `reconcileCash` menghitung saldo aplikasi pada akhir tanggal itu
(`cashBalanceAt(tanggal + 1)`) dan menyimpan selisihnya di `CashAdjustment` (`amount` bertanda: + kas lebih,
− kas kurang), lengkap dengan kedua saldonya. Saldo awal tidak diubah, jadi riwayat selisihnya tetap terlihat.

- `cashEntries` memuat penyesuaian sebagai jenis "Penyesuaian", sehingga Arus Kas dan Dashboard (cash basis)
  ikut menghitungnya. Laba (accrual) tidak terpengaruh.
- Arsip Data menghapus penyesuaian sampai tanggal batas (sheet "Penyesuaian Kas") dan memasukkannya ke kas
  yang dibawa.

## Import data dari Excel lama

Sekali saja, ke database yang belum berisi proyek. Folder harus berisi `Master Data.xlsx`,
`Operasional.xlsx`, dan `Pencatatan Keuangan.xlsx` (folder "hubb konveksi").

```bash
npm run import:excel -- "C:/path/ke/hubb konveksi" --dry-run   # cek dulu, tidak menyimpan
npm run import:excel -- "C:/path/ke/hubb konveksi"
```

Yang diimpor: info perusahaan, aset, pelanggan, supplier, karyawan, produk, proyek + item, biaya HPP
(baris "Jahit" menjadi tarif jahit proyek), DP, laporan kerja harian (ditandai sudah dibayar), dan saldo
awal kas. Catatan harian di folder "Hubb Konveksi 2" formatnya bebas per minggu, jadi tidak diimpor —
mulai dicatat langsung di aplikasi.

## Deploy (Render + Supabase, paket gratis)

Render membangun aplikasi dari repo GitHub ini. Supabase hanya dipakai sebagai database Postgres.

**1. Supabase**

1. Buat project baru di region **Southeast Asia (Singapore)**, sama dengan region Render di `render.yaml`. Simpan password database-nya.
2. Matikan **Data API** (pilihan saat membuat project, atau bagian *Data API* › *Enable Data API* sesudahnya). Aplikasi ini hanya memakai connection string; dengan Data API menyala, tabel di skema `public` bisa terbuka lewat API Supabase.
3. Klik **Connect** di bagian atas halaman project, pilih **Session pooler**, salin string-nya, ganti password-nya, lalu tambahkan `?connection_limit=5`:
   ```
   postgresql://postgres.<project-ref>:<password>@<host>.pooler.supabase.com:5432/postgres?connection_limit=5
   ```
   - Harus *Session pooler* (port 5432). Render tidak mendukung IPv6 yang dipakai koneksi *Direct*, dan migrasi Prisma tidak jalan lewat *Transaction pooler* (port 6543).
   - `connection_limit=5` karena pooler paket gratis hanya menerima 15 koneksi per database. Tanpa batas ini Prisma bisa membuka lebih banyak, dan halaman gagal dimuat.
   - Simbol di password (`@ : / ? # %`) harus di-URL-encode.

**2. Siapkan database dari komputer lokal** (sekali, PowerShell)

```powershell
$env:DATABASE_URL = "<string dari langkah 1>"
npx prisma migrate deploy      # membuat semua tabel, sekaligus menguji string-nya
$env:SEED_OWNER_NAME = "Nama Owner"; $env:SEED_OWNER_EMAIL = "owner@contoh.com"; $env:SEED_OWNER_PASSWORD = "minimal 8 karakter"
npm run db:seed                # daftar pilihan + akun owner pertama
```

Data Excel lama bisa dimasukkan di terminal yang sama (lihat bagian *Import data dari Excel lama*).
Setelah selesai, **tutup jendela terminal itu**: selama `$env:DATABASE_URL` masih terisi, `npm run dev` di terminal
yang sama akan menulis ke database produksi.

**3. Render**

1. Push repo ke GitHub.
2. Render Dashboard › **New** › **Blueprint** › *Connect* repo ini. `render.yaml` sudah mengatur build (termasuk migrasi database), health check, zona waktu, dan `SESSION_SECRET` acak.
3. Isi `DATABASE_URL` dengan string dari langkah 1, lalu **Deploy Blueprint**. Build pertama butuh beberapa menit.
4. Buka alamat `https://<nama-layanan>.onrender.com`, login dengan akun owner, lengkapi *Pengaturan › Info Perusahaan*, lalu buat akun lain di *Pengaturan › Pengguna*.

Setiap push ke `main` otomatis di-deploy, dan migrasi database baru ikut dijalankan saat build.

**Catatan paket gratis**
- Render menidurkan layanan setelah 15 menit tanpa akses; akses pertama sesudahnya butuh ±1 menit.
- Jatah Render 750 jam per bulan dibagi untuk semua layanan gratis di workspace yang sama.
- Supabase mem-pause project gratis setelah seminggu tanpa aktivitas (bisa dipulihkan dari dashboard), dan membatasi 2 project aktif.
- Render gratis tidak punya shell, jadi seed, import, dan backup dijalankan dari komputer lokal.

**Backup.** Di paket gratis, backup harian Supabase tidak bisa diunduh, jadi backup sendiri secara berkala, dan selalu
sebelum *Hapus permanen* di Arsip Data. Dengan Postgres lokal dari docker-compose (PowerShell):

```powershell
docker compose exec -T postgres pg_dump --schema=public --no-owner --no-privileges -f /tmp/erp.sql "<session-pooler-url>"
docker compose cp postgres:/tmp/erp.sql "D:\backup-erp\erp-2026-12-05.sql"   # folder di luar repo
```

Simpan file backup di luar folder repo: isinya data asli, sedangkan repo ini publik.

**Pindah akun/hosting:** Supabase hanya dipakai sebagai Postgres biasa (tanpa Supabase Auth/Storage/RLS), jadi cukup:

```bash
pg_dump --schema=public --no-owner --no-privileges "<url-lama>" > erp.sql
psql "<url-baru>" < erp.sql
```

lalu ganti `DATABASE_URL` di Render.
