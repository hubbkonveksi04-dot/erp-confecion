# Rencana Development — ERP Hubb Konveksi (Internal)

Dokumen ini berisi hasil telaah data Excel yang ada sekarang dan rencana membangun aplikasi web ERP sederhana untuk menggantikannya.

**Patokan utama:** struktur di folder `hubb konveksi/` (Master Data, Operasional, Pencatatan Keuangan, Tracking Invoice & Surat Jalan). Folder ini sudah berisi semua tabel yang diperlukan. Aplikasi pada dasarnya **memindahkan sheet-sheet tersebut menjadi tabel database**, ditambah alur kerja harian dari folder `Hubb Konveksi 2/`.

---

## 1. Hasil Telaah Data

### A. Blueprint — `hubb konveksi/` (4 workbook, 22 sheet)

| Workbook | Sheet | Kolom utama |
|---|---|---|
| **Master Data** | Info Perusahaan | Nama, alamat, kecamatan, telp, email, bank, atas nama, no. rekening, owner |
| | Aset | Mesin, merk, jumlah, harga, total |
| | Data Pelanggan | Kode `CST-001`, nama brand, PIC, telp, email, alamat, omzet*, tier*, catatan |
| | Data Supplier | Kode `SUP-001`, nama, jenis barang, PIC, telp, alamat, no. rek, bank |
| | Data Karyawan | ID `KR-..`, nama, jabatan, sistem gaji (Borongan/Harian), upah, tgl masuk, email, no. rek, bank |
| | Daftar Produk | Kode produk, nama, jenis, bahan utama, harga pokok, harga jual standar, catatan (cmt/fob) |
| | Links | Link antar-file (tidak diperlukan di aplikasi) |
| **Operasional** | List Proyek | Project ID, tgl masuk, deadline, brand, PIC, jenis layanan, artikel, bahan, qty, omset*, HPP*, profit*, qty produksi*, HPP/pcs*, DP, sisa*, status, catatan |
| | Detail Proyek | Project ID, artikel, nama item, kain, warna, size, qty, harga satuan, subtotal*, catatan produksi, status progress, qty produksi, qty terkirim, sudah di-invoice |
| | Produksi & HPP | Project ID, kategori biaya, kode barang, deskripsi, jumlah, satuan, harga, total |
| | Laporan Kerja Harian | Tanggal, karyawan, project, item, status/pekerjaan, qty selesai, tarif, total upah, keterangan |
| | Retur & Perbaikan | ID retur, tanggal, project, item (nama/warna/size), qty, alasan, tindakan, nominal, status OPEX, bahan terpakai, qty keluar, status |
| | Stok Bahan Baku | Kode barang, nama, kategori, satuan, stok awal, masuk*, keluar*, stok akhir*, minimum, harga beli terakhir, nilai stok*, status stok* |
| | Dashboard | Filter bulan/tahun/brand: nominal, qty, omset, sisa, produk terlaris, daftar proyek |
| **Pencatatan Keuangan** | Arus Kas | Tanggal, ID transaksi, keterangan, masuk, keluar, saldo |
| | Biaya Operasional (OPEX) | ID transaksi, tanggal, kategori, deskripsi, nominal |
| | Pembelian Bahan | No. PO, tanggal, supplier, kode barang, detail, jumlah, satuan, harga, total |
| | Pemasukan Proyek | ID transaksi, tgl bayar, project, brand, jenis pembayaran, deskripsi, nominal |
| | Sistem Penggajian | ID, tgl gaji, periode, karyawan, jabatan, sistem kerja, gaji pokok, jumlah pcs, gaji variabel, tunjangan, potongan, take home pay |
| | Anggaran Pengeluaran | Kategori × 12 bulan |
| | Dashboard | Omset, HPP, laba kotor, OPEX, laba bersih, anggaran vs realisasi; pilihan **Accrual / Cash basis** |
| **Tracking Invoice & SJ** | Invoice | Tgl, jatuh tempo, no. invoice, project, brand, item, qty, total, DP, cashback, kurang bayar, status, sisa, termin |
| | Surat Jalan | Tgl, no. SJ, project, brand, item, kain, size, warna, qty, keterangan, status |
| | Input Pembayaran | Tgl input, tgl bayar, no. invoice, project, termin, total bayar, keterangan |

`*` = kolom hasil rumus. Di aplikasi kolom ini dihitung otomatis, tidak diinput.

### B. Alur kerja nyata — `Hubb Konveksi 2/`
Isinya menutup bagian yang belum ada di blueprint:

| File | Yang ditambahkan ke blueprint |
|---|---|
| Tracking Jahitan | **Cutting** (qty PO vs qty aktual, selisih) dan **pembagian potongan ke penjahit** |
| Gajian (per minggu) | Gaji **mingguan**; gaji harian = tarif/hari × hari kerja + **lembur** + **uang makan**; tarif borongan berbeda per kain dan untuk sample |
| Pengiriman barang | Item per SJ beserta **reject** (kolom foto ada, tapi belum dipakai) |
| Tracking Pengiriman Barang | **Tanggal diterima klien**, **qty diterima**, selisih, lead time |
| Pencatatan Harian | Pengeluaran kecil harian. Masuk ke OPEX dengan kategori |

### Daftar pilihan (diambil dari dropdown Excel)
- **Jenis layanan:** CMT, FOB
- **Status proyek:** Negosiasi, Waiting List, Produksi, Selesai, Dikirim
- **Status progress item:** Proses Cutting, Proses Jahit, Obras, QC, Finishing
- **Kategori biaya HPP:** Material Cost, Labor Cost, Packaging Cost, Other Cost
- **Jenis pemasukan:** DP, Pelunasan, Bonus, Pendapatan lainnya
- **Tindakan retur:** Perbaikan, Ganti Baru, Refund
- **Status retur:** Menunggu Barang, Proses Perbaikan, Selesai, Dikirim Kembali
- **Kategori OPEX/anggaran:** Gaji Borongan, Gaji Harian, Uang Makan, Sewa, Listrik & Internet, Air PDAM, Air Galon, Marketing, Transportasi, ATK, Biaya Perbaikan, Maintenance, Benang Jahit, Benang Obras, Beras, Kredit Alat Baru, Meja Potong, Lain-lain. Daftar ini akan **bisa diatur** dari aplikasi.
- **Sistem gaji:** Borongan, Harian
- **Jenis pekerjaan di laporan kerja:** Jahit, Make up, dan lain-lain (contoh: "Make up", dibayar per pcs)

### Rumus dan aturan bisnis yang ditemukan
- Omset proyek = Σ subtotal Detail Proyek; HPP = Σ Produksi & HPP; Profit = Omset − HPP; HPP/pcs = HPP ÷ qty
- Sisa pembayaran = Omset − DP − pembayaran
- Laba bersih = Omset − HPP − OPEX (− refund retur). Bisa dilihat dengan **Accrual basis** (berdasarkan tanggal proyek) atau **Cash basis** (berdasarkan uang masuk/keluar)
- Saldo kas = saldo awal + Σ masuk − Σ keluar
- Stok akhir = stok awal + masuk (pembelian) − keluar (pemakaian HPP/retur); status = aman/menipis berdasarkan stok minimum
- Tier pelanggan berdasarkan total omzet (contoh: 🥈 Silver)
- Gaji borongan = Σ qty × tarif dari Laporan Kerja Harian per periode
- Biaya retur dicatat sebagai OPEX (ada status "Belum Tercatat")

### Format nomor dokumen (dipertahankan)
- Project: `HUBB-0001/IX/26/0001`
- PO pembelian: `PO/HUBB-0001/VI/26/0001`
- Surat Jalan: `HUBB/SJ/10/25/0001`
- Invoice: `HUBB/INV/10/2025/0001`
- Retur: `RETUR-XII/26/0001`
- Gaji: `GAJI-Sep 26`
- Pelanggan `CST-001`, Supplier `SUP-001`, Karyawan `KR-..`

### Masalah data yang akan dibereskan oleh aplikasi
- Banyak rumus error (`#N/A`, `#REF!`, `#VALUE!`) karena `IMPORTRANGE` antar-file. Di aplikasi semua data ada di satu database.
- Penamaan tidak konsisten ("Dexter HIitam", "Finisihing", "PIQUE"/"Pique"). Solusinya: pilihan dari master data.
- Kode produk sama semua (`HUBB--001`). Perlu kode unik.
- Format ID karyawan tidak seragam. Tanggal di file harian disimpan sebagai teks.
- Qty diketik sebagai rumus (`=(30*2)+18`). Di aplikasi diinput per baris.
- Tarif jahit di sheet HPP berbeda dengan tarif yang dibayar ke penjahit. Seharusnya sama, jadi di aplikasi keduanya diambil dari satu sumber (lihat aturan bisnis di bagian 3).

---

## 2. Ruang Lingkup

**Semua sheet blueprint masuk MVP:**
Master Data (termasuk Aset), Proyek + Detail, HPP, Produksi (cutting, laporan kerja, absensi), Retur & Perbaikan, Stok Bahan Baku + Pembelian Bahan, Surat Jalan, Invoice + Pembayaran, Penggajian mingguan, OPEX/kas harian, Arus Kas, Anggaran, Dashboard Proyek & Keuangan (Accrual/Cash basis, tier pelanggan).

Urutan pengerjaan tetap diatur supaya bagian inti (proyek → produksi → kirim → tagih → gaji) bisa dipakai lebih dulu, sementara fase berikutnya masih dikerjakan.

---

## 3. Rancangan Data (1 sheet ≈ 1 tabel)

```
── Pengaturan & Master (Master Data.xlsx) ──
settings          nama, alamat, kecamatan, telp, email, bank, atas_nama, no_rek, owner,
                  logo, syarat_ketentuan_invoice, saldo_awal_kas
users             nama, email, password, role (owner|admin|produksi)
assets            nama_mesin, merk, jumlah, harga                           (total = hitung)
customers         kode CST-xxx, nama_brand, pic, telp, email, alamat, catatan  (omzet, tier = hitung)
suppliers         kode SUP-xxx, nama, jenis_barang, pic, telp, alamat, bank, no_rek
employees         kode, nama, jabatan, sistem_gaji (borongan|harian), upah_harian,
                  tgl_masuk, email, bank, no_rek, aktif
products          kode (unik), nama/artikel, jenis_produk, bahan_utama, harga_pokok,
                  harga_jual_standar, layanan (cmt|fob), catatan
lookups           grup (warna|size|kain|kategori_opex|jenis_pekerjaan), nilai  ← daftar pilihan

── Operasional (Operasional.xlsx) ──
projects          no_project, customer_id, pic, tgl_masuk, deadline, jenis_layanan,
                  status, dp, tarif_jahit, catatan
                  (omset, hpp, profit, qty, qty_produksi, sisa = hitung)
project_items     project_id, product_id, nama_item, kain, warna, size, qty_order,
                  harga_satuan, tarif_jahit?, status_progress, catatan_produksi
                  (subtotal, qty_produksi, qty_terkirim, sudah_invoice = hitung)
project_costs     project_id, kategori (material|labor|packaging|other), material_id?,
                  deskripsi, jumlah, satuan, harga_satuan                   ← Produksi & HPP
cuttings          project_item_id, tanggal, qty_aktual, catatan            ← Tracking Jahitan
work_logs         tanggal, employee_id, project_item_id?, jenis_pekerjaan, qty_ambil,
                  qty_selesai, qty_reject, tarif, keterangan               ← Laporan Kerja Harian
attendances       tanggal, employee_id, hadir, jam_lembur, uang_makan       ← Gajian harian
returns           no_retur, tanggal, project_item_id, qty, alasan, tindakan, nominal,
                  status, expense_id?                                      ← Retur & Perbaikan
materials         kode, nama, kategori, satuan, stok_awal, stok_minimum      ← Stok Bahan Baku
stock_moves       material_id, tanggal, tipe (masuk|keluar), qty, harga, ref (pembelian/proyek/retur)

── Pengiriman & Penagihan (Tracking Invoice & Surat Jalan.xlsx) ──
deliveries        no_sj, customer_id, tgl_kirim, driver, tgl_diterima, status, keterangan
delivery_items    delivery_id, project_item_id, qty_kirim, qty_diterima, qty_reject, link_foto?
invoices          no_invoice, customer_id, tgl, jatuh_tempo, cashback, status, catatan
invoice_projects  invoice_id, project_id, dp_dipotong        ← 1 invoice bisa berisi beberapa proyek
invoice_items     invoice_id, project_item_id, delivery_item_id?, qty, harga_satuan
payments          invoice_id?, project_id?, tanggal, termin, jenis (DP|Pelunasan|Bonus|Lainnya),
                  nominal, keterangan                         ← Input Pembayaran + Pemasukan Proyek

── Keuangan (Pencatatan Keuangan.xlsx) ──
expenses          no_transaksi, tanggal, kategori, deskripsi, nominal, project_id?  ← OPEX + Pencatatan Harian
purchases         no_po, tanggal, supplier_id                                     ← Pembelian Bahan
purchase_items    purchase_id, material_id, jumlah, satuan, harga_satuan
payrolls          no (GAJI-2026-W48), periode_mulai, periode_selesai, tgl_bayar, status (draft|dibayar)
payroll_lines     payroll_id, employee_id, total_pcs, gaji_variabel, hari_kerja, gaji_pokok,
                  lembur, uang_makan, tunjangan, potongan, take_home_pay
budgets           kategori, tahun, bulan, nominal                                  ← Anggaran
tariff_changes    project_id, project_item_id?, tarif_lama, tarif_baru, user_id, waktu, alasan
```

**Arus Kas tidak perlu tabel sendiri.** Isinya disusun otomatis dari `payments` (masuk), `expenses` (OPEX, gaji, retur), dan `supplier_payments` (keluar), ditambah `cash_adjustments` dari fitur Cocokkan saldo (masuk atau keluar). Saldo awal kas diisi sekali di Pengaturan; selisih dengan uang sebenarnya dicatat sebagai penyesuaian, bukan dengan mengubah saldo awal.

**Aturan bisnis yang sudah diputuskan:**
- **Tarif jahit per proyek, bisa diubah.** Tarif default disimpan di proyek. Bisa di-override per item dan per baris laporan kerja. Setiap perubahan tercatat di `tariff_changes`. Laporan kerja yang sudah masuk gaji berstatus *dibayar* tidak ikut berubah.
- **HPP tenaga jahit sinkron dengan gaji.** Biaya "Labor Cost – Jahit" di HPP **tidak diinput manual**. Sebelum produksi, nilainya diestimasi dari qty × tarif proyek. Setelah ada laporan kerja, nilainya = Σ (qty selesai × tarif) dari `work_logs`, yaitu angka yang sama dengan yang dibayarkan di gaji. `project_costs` hanya untuk biaya lain (material, packaging, kancing, dll).
- **Pemakaian bahan sinkron dengan stok.** Material cost di HPP yang memilih bahan dari gudang otomatis membuat `stock_moves` keluar. Pembelian otomatis membuat `stock_moves` masuk.
- **Gaji mingguan.** Periode satu minggu dengan hari tutup buku yang bisa diatur di Pengaturan (default Senin–Sabtu, dibayar Sabtu). Gaji = Σ laporan kerja borongan + (hari hadir × upah harian) + lembur + uang makan + tunjangan − potongan. Setelah ditandai *dibayar*, gaji otomatis tercatat sebagai pengeluaran (Gaji Borongan / Gaji Harian) di Arus Kas.
- **Invoice gabungan.** Satu invoice bisa berisi beberapa proyek dari pelanggan yang sama. Qty yang ditagih tidak boleh melebihi qty yang belum ditagihkan. DP setiap proyek dipotong satu kali.

---

## 4. Teknologi

- **Next.js 16 (App Router) + TypeScript**: frontend dan backend dalam satu project
- **PostgreSQL + Prisma ORM**
- **Tailwind + shadcn/ui**: tabel, form, dan dialog
- **Login: cookie bertanda tangan (jose) + password bcrypt**, mengikuti pola resmi di dokumentasi Next.js 16. Ada 3 role (Owner, Admin, Produksi), dan role diperiksa ulang ke database di setiap halaman dan aksi
- **Dokumen PDF dibuat langsung, tanpa disimpan.** Polanya sama dengan project laundry (`apps/mobile/src/lib/invoice.ts`):
  - Invoice, Surat Jalan, dan Slip Gaji dibuat sebagai **template HTML** (CSS `@page A4`) dari data terbaru di database
  - Pengguna melihat pratinjau di halaman, lalu menekan **Cetak / Unduh PDF** (cetak dari browser → "Simpan sebagai PDF")
  - Tidak ada file PDF yang disimpan di server, dan tidak perlu library PDF atau Chromium di Render
  - Semua teks dari pengguna di-escape sebelum masuk HTML, dan logo hanya diterima sebagai data URI gambar (sama seperti laundry)
  - Nama file otomatis, misalnya `Invoice-HUBB-INV-10-2025-0001.pdf`
  - Invoice yang sudah berstatus *terkirim* dikunci. Item dan harganya tidak bisa diubah, jadi cetak ulang selalu menghasilkan dokumen yang sama. Hanya status pembayaran yang ikut diperbarui
- **SheetJS (xlsx)**: import data lama dan export laporan
- **Hosting (paket gratis):** aplikasi di **Render** (Web Service), database di **Supabase** (Postgres saja, **tanpa Storage**)
  - Tidak ada upload file. Logo perusahaan disimpan sebagai data URI di tabel `settings` (seperti laundry, maksimal ±200 KB). Foto pengiriman cukup berupa **link** (Google Drive/WhatsApp) yang ditempel di kolom `link_foto`, dan ini opsional
  - Database **tidak** memakai Postgres milik Render, karena versi gratisnya kedaluwarsa setelah 30 hari
  - Render gratis tertidur setelah 15 menit tanpa akses, jadi akses pertama setelahnya lambat (sekitar 1 menit)
  - Supabase gratis di-pause kalau **aktivitas database dalam periode 7 hari terlalu sedikit**. Supabase mengirim email peringatan dulu, dan project bisa di-*Resume* dari dashboard dalam waktu 1 tahun dengan data tetap utuh ([sumber](https://supabase.com/docs/guides/platform/free-plan-pausing)). Untuk ERP yang dipakai harian ini aman, tapi perlu diperhatikan saat libur panjang
  - **Supaya mudah pindah akun/hosting**, Supabase hanya dipakai sebagai Postgres biasa. Login memakai tabel `users` sendiri, bukan Supabase Auth. Tidak memakai RLS atau Edge Functions. Pindah akun cukup dengan `pg_dump` schema `public` lalu restore, dan ganti `DATABASE_URL`
  - Backup: dump database terjadwal (misalnya lewat GitHub Actions), karena paket gratis tidak menyediakan backup yang bisa diandalkan
  - Kalau nanti terasa lambat, cukup upgrade Render ke paket berbayar termurah. Kode tidak perlu diubah
  - Konfigurasi deploy mengikuti project laundry: `render.yaml` (Blueprint, `plan: free`, region Singapura, health check), `DATABASE_URL` memakai **Session Pooler Supabase** yang diisi di dashboard (tidak disimpan di repo), dan `APP_TIMEZONE=Asia/Jakarta`
- Tampilan **mobile-friendly** untuk input di lantai produksi (cutting, laporan kerja, pengiriman)

---

## 5. Tahapan Development

| Fase | Isi | Estimasi |
|---|---|---|
| **0. Setup** ✅ | Project, DB, auth, layout + menu, Pengaturan (Info Perusahaan, hari tutup buku gaji), lookups | **Selesai 30 Nov 2026** |
| **1. Master Data** ✅ | Pelanggan, Supplier, Karyawan, Produk (kode unik), Aset, Bahan baku | **Selesai 1 Des 2026** |
| **2. Proyek & HPP** ✅ | List Proyek + Detail Proyek, tarif jahit, HPP (labor jahit otomatis dari tarif), status | **Selesai 1 Des 2026** |
| **3. Produksi** ✅ | Cutting, Laporan Kerja Harian (hasil kerja + reject), absensi harian, progress per proyek | **Selesai 1 Des 2026** |
| **4. Gudang & Pembelian** ✅ | Stok Bahan Baku, Pembelian Bahan (PO), pemakaian bahan dari HPP, status stok minimum | **Selesai 1 Des 2026** |
| **5. Pengiriman & Penagihan** ✅ | Surat Jalan + PDF + konfirmasi diterima; Invoice gabungan + PDF; Pembayaran/termin, DP | **Selesai 1 Des 2026** |
| **6. Gaji & Keuangan** ✅ | Penggajian mingguan + slip PDF, OPEX/kas harian, Arus Kas otomatis, Anggaran vs realisasi | **Selesai 1 Des 2026** |
| **7. Retur, Dashboard & Migrasi** ✅ | Retur & Perbaikan (otomatis ke OPEX/stok); Dashboard Proyek & Keuangan (Accrual/Cash, tier pelanggan); import Excel lama | **Selesai 1 Des 2026** |
| **8. Uji coba paralel** | Dipakai berdampingan dengan Excel, perbaiki, lalu Excel dipensiunkan | 2–4 minggu |
| **9. Arsip & hapus data lama** ✅ | Arsip proyek tuntas (disembunyikan, bisa dipulihkan); unduh Excel lalu hapus permanen data lama dengan saldo kas, stok, dan omzet pelanggan dibawa | **Selesai 5 Des 2026** |
| **10. Pembelian bayar di muka** ✅ | Pembayaran ke supplier dicatat per tanggal (DP, cicilan, pelunasan), barang diterima bertahap, uang muka dan utang ke supplier terlihat | **Selesai 12 Des 2026** |
| **11. Cocokkan saldo kas** ✅ | Masukkan saldo kas sebenarnya; selisihnya dengan saldo aplikasi dicatat sebagai penyesuaian di Arus Kas, tanpa mengubah saldo awal | **Selesai 12 Des 2026** |

**Status 12 Des 2026: fase 0–7 dan 9–11 selesai** dan lolos uji otomatis di browser (215 skenario, dijalankan ulang dari database kosong). Aplikasi sudah ter-deploy di Render + Supabase. Tinggal Fase 8: import Excel lama, lalu uji coba paralel dengan Excel.

Catatan dari import Excel lama:
- Tarif jahit di sheet HPP berbeda dengan tarif yang dibayar di Laporan Kerja. Import memakai keduanya apa adanya (tarif proyek dari sheet HPP, laporan kerja dari Laporan Kerja Harian). Setelah tarif yang benar disepakati, ubah tarif proyek dan centang "perbarui laporan kerja".
- Pada satu proyek, qty di List Proyek berbeda 1 pcs dengan total Detail Proyek. Aplikasi selalu memakai total Detail Proyek.

### Definisi selesai (dicocokkan dengan Excel)
- Omset, HPP, dan Profit setiap proyek lama = angka di sheet List Proyek.
- Gaji mingguan = sheet "Gajian November week 3/4" (borongan dan harian).
- Labor cost HPP suatu proyek = total upah jahit proyek itu di gaji.
- Stok akhir = stok awal + pembelian − pemakaian.
- Omset, HPP, dan Laba kotor per bulan = Dashboard Keuangan di Excel.
- Cetakan SJ/Invoice sama dengan PDF contoh.

---

## 6. Struktur Menu

```
Dashboard        → Proyek, Keuangan
Proyek           → List Proyek, Buat Proyek (detail item + HPP)
Produksi         → Cutting, Laporan Kerja Harian, Absensi, Retur & Perbaikan
Gudang           → Stok Bahan Baku, Pembelian Bahan
Pengiriman       → Surat Jalan
Penagihan        → Invoice, Pembayaran
Keuangan         → Arus Kas, Biaya Operasional, Anggaran
SDM              → Karyawan, Penggajian Mingguan
Master Data      → Pelanggan, Supplier, Produk, Bahan Baku, Aset, Daftar Pilihan
Pengaturan       → Info Perusahaan, Pengguna, Arsip Data
```

---

## 7. Keputusan & Hal yang Perlu Dikonfirmasi

**Sudah diputuskan:**
- Tarif jahit ditentukan **per proyek** dan bisa diubah (override per item/laporan kerja, ada riwayatnya).
- Satu invoice **bisa mencakup beberapa proyek** dari pelanggan yang sama.
- Alamat kop surat **didiskusikan nanti**. Untuk sementara, alamat diambil dari halaman Pengaturan.
- Penggajian **mingguan**.
- Tarif jahit di HPP dan di gaji **harus sinkron** (satu sumber).
- **Semua modul masuk MVP**, termasuk Stok, Pembelian, Retur, dan Anggaran.
- **Arsip** berarti proyek tuntas disembunyikan dan dikunci, bisa dipulihkan. Bukan tutup buku per periode.
- Salinan data yang dihapus permanen berupa **file Excel yang hanya diunduh**. Aplikasi tidak menyimpan salinan dan tidak ada fitur mengembalikan data dari file.
- Pembelian bisa **dibayar di muka dan dicicil**; barangnya bisa datang bertahap (12 Des 2026).

**Masih terbuka (tidak menahan Fase 0):**
1. Siapa saja penggunanya dan berapa orang (owner, admin, mandor produksi)?
2. Hari tutup buku gaji mingguan (sementara default Senin–Sabtu, bisa diubah di Pengaturan).
3. Alamat kop surat yang benar (menyusul).

**Hosting:** Render + Supabase gratis. Di Supabase baru ada 1 project aktif (laundry), jadi ERP menjadi project ke-2, yaitu batas paket gratis. Kalau nanti ada app lain, salah satunya perlu di-pause atau di-upgrade.
