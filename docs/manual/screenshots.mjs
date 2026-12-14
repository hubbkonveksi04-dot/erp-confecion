// Ambil screenshot untuk manual pengguna (docs/manual/img/).
//
// Jalankan SETELAH `npm run test:e2e` (database erp_test berisi data fiktif),
// dengan server produksi menghadap erp_test, lalu:
//   node docs/manual/screenshots.mjs http://localhost:3100 owner@hubb.local uji-e2e-password
// Argumen ke-4 (opsional) = nama gambar yang diambil, dipisah koma, mis. "arsip-proyek,arsip-hapus,proyek-arsip".
//
// Jangan arahkan ke database berisi data asli: gambar ikut masuk repo publik.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const [base, email, password, onlyArg] = process.argv.slice(2);
const only = onlyArg ? onlyArg.split(",") : null;
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "img");
fs.mkdirSync(out, { recursive: true });

const now = new Date();
const thisMonth = `bulan=${now.getMonth() + 1}&tahun=${now.getFullYear()}`;
const sept = "bulan=9&tahun=2026";

const browser = await chromium.launch({ channel: process.env.E2E_BROWSER ?? "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1.5 });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept());

async function shot(name, url, { full = false, before } = {}) {
  if (only && !only.includes(name)) return;
  if (url) await page.goto(`${base}${url}`);
  await page.waitForLoadState("networkidle");
  if (before) await before();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: full });
  console.log("✓", name);
}

// Klik link baris tabel yang memuat teks tertentu, kembalikan URL detail.
async function detailUrl(listUrl, text) {
  await page.goto(`${base}${listUrl}`);
  await page.locator("tr", { hasText: text }).first().locator("a").first().click();
  await page.waitForLoadState("networkidle");
  return page.url().replace(base, "");
}

await page.setViewportSize({ width: 720, height: 520 });
await shot("login", "/login");
await page.setViewportSize({ width: 1280, height: 820 });
if (!page.url().endsWith("/login")) await page.goto(`${base}/login`); // gambar login dilewati (argumen ke-4)
await page.fill("#email", email);
await page.fill("#password", password);
await page.click("button[type=submit]");
await page.waitForURL(`${base}/`);

await shot("dashboard", `/?${sept}`, { full: true });
await shot("proyek-list", "/proyek");
await shot("proyek-baru", "/proyek/baru", { full: true });
const proyek = await detailUrl("/proyek", "Alpha Hitam");
await shot("proyek-detail", proyek, { full: true });
await shot("proyek-ubah", `${proyek}/ubah`, { full: true });

await shot("cutting", `/produksi/cutting?${sept}`);
await shot("laporan-kerja", "/produksi/laporan-kerja?minggu=2026-09-02", { full: true });
await shot("laporan-kerja-dialog", null, {
  before: async () => {
    await page.click("text=Catat hasil kerja");
    await page.selectOption("#w-employeeId", { label: "Penjahit A · Penjahit Borongan" });
    const opt = page.locator("#w-projectItemId option", { hasText: "Alpha Hitam" }).first();
    await page.selectOption("#w-projectItemId", await opt.getAttribute("value"));
    await page.fill("#w-qty", "10");
  },
});
await page.keyboard.press("Escape");
await shot("absensi", "/produksi/absensi?tanggal=2026-09-02", { full: true });
await shot("retur", `/produksi/retur?${thisMonth}`);

await shot("stok", "/gudang/stok");
const stokDetail = await detailUrl("/gudang/stok", "Kain Twill Navy Uji");
await shot("kartu-stok", stokDetail);
await shot("pembelian-baru", "/gudang/pembelian/baru", { full: true });
// Data fase 9: pembelian bayar di muka yang masih menunggu barang.
if (!only || only.includes("pembelian-uang-muka")) {
  await shot("pembelian-uang-muka", await detailUrl("/gudang/pembelian?status=belum", "Menunggu barang"), { full: true });
}

await shot("surat-jalan-baru", "/surat-jalan/baru", {
  before: async () => {
    await page.selectOption("[aria-label=Pelanggan]", { label: "Brand Contoh" });
    await page.getByText("Qty kirim").first().waitFor();
  },
});
const sj = await detailUrl("/surat-jalan", "Brand Contoh");
await shot("surat-jalan-detail", sj, { full: true });
await shot("cetak-surat-jalan", sj.replace("/surat-jalan/", "/cetak/surat-jalan/"), { full: true });

const inv = await detailUrl("/invoice", "Brand Contoh");
await shot("invoice-detail", inv, { full: true });
await shot("cetak-invoice", inv.replace("/invoice/", "/cetak/invoice/"), { full: true });
await shot("pembayaran", `/pembayaran?${thisMonth}`);

await shot("karyawan", "/sdm/karyawan");
const gaji = await detailUrl("/sdm/gaji", "GAJI-2026-W36");
await shot("gaji-detail", gaji, { full: true });
await shot("cetak-slip-gaji", gaji.replace("/sdm/gaji/", "/cetak/slip-gaji/"), { full: true });

await shot("opex", `/keuangan/opex?${sept}`);
await shot("arus-kas", `/keuangan/arus-kas?${sept}`, { full: true });
await shot("anggaran", `/keuangan/anggaran?${sept}`);

await shot("pelanggan", "/master/pelanggan");
await shot("daftar-pilihan", "/master/daftar-pilihan");
await shot("pengaturan", "/pengaturan", { full: true });
await shot("pengguna", "/pengaturan/pengguna");

// ── Arsip Data ──
// Butuh satu proyek tuntas bertanggal lama. Dibuat sekali (data fiktif); bila sudah ada, langkah ini dilewati.
const ARSIP = "/pengaturan/arsip?bulan=6&tahun=2026";
async function prepareArchiveDemo() {
  for (const list of ["/proyek", "/proyek?arsip=1"]) {
    await page.goto(`${base}${list}`);
    if (await page.locator("tr", { hasText: "Contoh Arsip" }).count()) return;
  }
  await page.goto(`${base}/proyek/baru`);
  await page.selectOption("#p-customerId", { label: "Brand Contoh" });
  await page.fill("#p-entryDate", "2026-02-02");
  await page.selectOption("#p-status", "DIKIRIM");
  await page.fill("#p-sewingRate", "10000");
  await page.fill("[aria-label='Nama item baris 1']", "Contoh Arsip");
  await page.selectOption("[aria-label='Kain baris 1']", "Twill");
  await page.selectOption("[aria-label='Warna baris 1']", "Navy");
  await page.selectOption("[aria-label='Size baris 1']", "M");
  await page.fill("[aria-label='Qty baris 1']", "24");
  await page.fill("[aria-label='Harga baris 1']", "30000");
  await page.click("text=Buat proyek");
  await page.waitForURL(/\/proyek\/(?!baru$)[a-z0-9]+$/);

  await page.goto(`${base}/surat-jalan/baru`);
  await page.selectOption("[aria-label=Pelanggan]", { label: "Brand Contoh" });
  await page.getByText("Qty kirim").first().waitFor();
  await page.fill("#sj-date", "2026-02-10");
  await page.locator("tr", { hasText: "Contoh Arsip" }).getByText("Semua").click();
  await page.click("text=Buat surat jalan");
  await page.waitForURL(/\/surat-jalan\/(?!baru$)[a-z0-9]+$/);
  await page.click("text=Konfirmasi diterima");
  await page.fill("#rc-date", "2026-02-11");
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText("Penerimaan barang dicatat.").first().waitFor();

  await page.goto(`${base}/invoice/baru`);
  await page.selectOption("[aria-label=Pelanggan]", { label: "Brand Contoh" });
  await page.getByText("Item yang ditagih").waitFor();
  await page.fill("#iv-date", "2026-02-12");
  await page.click("text=Buat draft invoice");
  await page.waitForURL(/\/invoice\/(?!baru$)[a-z0-9]+$/);
  await page.getByRole("button", { name: "Terbitkan" }).click();
  await page.getByText("diterbitkan dan dikunci").waitFor();
  await page.getByRole("button", { name: "Catat pembayaran" }).click();
  await page.fill("[role=dialog] [name=date]", "2026-02-15");
  await page.selectOption("[role=dialog] [name=type]", "PELUNASAN");
  await page.fill("[role=dialog] [name=amount]", "720000");
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText("Pembayaran dicatat.").first().waitFor();
}

if (!only || only.some((n) => ["arsip-proyek", "arsip-hapus", "proyek-arsip"].includes(n))) {
  await prepareArchiveDemo();
  // Bila proyek contoh sudah diarsipkan (skrip pernah dijalankan), pulihkan dulu supaya tampil sebagai kandidat.
  await page.goto(`${base}/proyek?arsip=1`);
  const archivedRow = page.locator("tr", { hasText: "Contoh Arsip" });
  if (await archivedRow.count()) {
    await archivedRow.first().locator("a").first().click();
    await page.getByRole("button", { name: "Pulihkan" }).click();
    await page.getByText(/dipulihkan/).first().waitFor();
  }
  // Sebelum diarsipkan: proyeknya tampil sebagai kandidat "Arsipkan semua".
  await shot("arsip-proyek", ARSIP);
  await page.goto(`${base}${ARSIP}`);
  const archiveAll = page.getByRole("button", { name: /Arsipkan semua \([1-9]/ });
  if (await archiveAll.count()) {
    await archiveAll.click();
    await page.getByText(/proyek diarsipkan\./).first().waitFor();
  }
  await shot("arsip-hapus", ARSIP, { full: true });
  await shot("proyek-arsip", await detailUrl("/proyek?arsip=1", "Contoh Arsip"));
}

await page.setViewportSize({ width: 390, height: 780 });
await shot("mobile-laporan-kerja", "/produksi/laporan-kerja?minggu=2026-09-02");
await shot("mobile-menu", null, {
  before: async () => {
    const btn = page.getByRole("button", { name: /menu/i }).first();
    if (await btn.count()) await btn.click();
  },
});

await browser.close();
