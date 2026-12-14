// Fase 8: arsip & hapus permanen data lama. Semua data fiktif dan bertanggal 2024, supaya terpisah dari
// data fase 1–7 (2026) dan selalu lebih tua dari batas umur minimal hapus permanen.
//
//   C "Gamma Arsip"      tuntas & lunas                       → diarsipkan, lalu DIHAPUS
//   F "Zeta Belum Tagih" dikirim tapi belum ditagih           → diarsipkan satu per satu (ada peringatan), DIHAPUS
//   E "Epsilon Gabung"   tuntas, tapi satu surat jalan dgn D  → diarsipkan, DITAHAN
//   D "Delta Piutang"    invoice belum lunas                  → tidak bisa diarsipkan, tetap ada
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { fillDialog, launch, loginAs, makeRunner, rowOf, submitDialog } from "./lib.mjs";

const [base, email, password] = process.argv.slice(2);
const { check, finish } = makeRunner();
const browser = await launch();
const main = async (p) => (await p.textContent("main")).replaceAll(" ", " ");
const now = new Date();
const thisMonth = `bulan=${now.getMonth() + 1}&tahun=${now.getFullYear()}`;
const VARIANT = "Twill · Navy · M";
const ARSIP = `${base}/pengaturan/arsip?bulan=12&tahun=2024`;

try {
  const page = await loginAs(browser, base, email, password);

  // ───────────── Pembantu ─────────────
  async function createProject({ entry, status, name, qty, price }) {
    await page.goto(`${base}/proyek/baru`);
    await page.selectOption("#p-customerId", { label: "Brand Contoh" });
    await page.fill("#p-entryDate", entry);
    await page.selectOption("#p-status", status);
    await page.fill("#p-sewingRate", "10000");
    await page.fill("[aria-label='Nama item baris 1']", name);
    await page.selectOption("[aria-label='Kain baris 1']", "Twill");
    await page.selectOption("[aria-label='Warna baris 1']", "Navy");
    await page.selectOption("[aria-label='Size baris 1']", "M");
    await page.fill("[aria-label='Qty baris 1']", qty);
    await page.fill("[aria-label='Harga baris 1']", price);
    await page.click("text=Buat proyek");
    await page.waitForURL(/\/proyek\/(?!baru$)[a-z0-9]+$/);
    return { url: page.url(), code: (await page.textContent("h1")).split("/")[0], name };
  }

  async function addWorkLog({ date, project, qty, workType, rate }) {
    await page.goto(`${base}/produksi/laporan-kerja?minggu=${date}`);
    await page.click("text=Catat hasil kerja");
    await page.selectOption("#w-employeeId", { label: "Penjahit A · Penjahit Borongan" });
    if (workType) await page.selectOption("#w-workType", workType);
    if (project) {
      const option = page.locator("#w-projectItemId option", { hasText: `${project.code} · ${project.name}` });
      await page.selectOption("#w-projectItemId", await option.first().getAttribute("value"));
    }
    await page.fill("#w-date", date);
    await page.fill("#w-qty", qty);
    if (rate) await page.fill("#w-rate", rate);
    await submitDialog(page, "Laporan kerja dicatat.");
  }

  async function runPayroll(date, payDate) {
    await page.goto(`${base}/sdm/gaji`);
    await page.getByRole("button", { name: "Buat gaji minggu ini" }).click();
    await fillDialog(page, { date });
    await page.click("[role=dialog] button[type=submit]");
    await page.waitForURL(/\/sdm\/gaji\/[a-z0-9]+$/);
    const code = await page.textContent("h1");
    await page.getByRole("button", { name: "Tandai dibayar" }).click();
    await fillDialog(page, { payDate });
    await submitDialog(page, "ditandai dibayar");
    return { code, url: page.url() };
  }

  async function ship(date, receivedDate, projects) {
    await page.goto(`${base}/surat-jalan/baru`);
    await page.selectOption("[aria-label=Pelanggan]", { label: "Brand Contoh" });
    await page.getByText("Qty kirim").first().waitFor();
    await page.fill("#sj-date", date);
    for (const p of projects) await page.locator("tr", { hasText: p.code }).filter({ hasText: p.name }).getByText("Semua").click();
    await page.click("text=Buat surat jalan");
    await page.waitForURL(/\/surat-jalan\/(?!baru$)[a-z0-9]+$/);
    const code = await page.textContent("h1");
    await page.click("text=Konfirmasi diterima");
    await page.fill("#rc-date", receivedDate);
    await submitDialog(page, "Penerimaan barang dicatat.");
    return code;
  }

  /** Buat & terbitkan invoice untuk `only`; item proyek lain di form di-nol-kan. */
  async function invoice(date, only, others = []) {
    await page.goto(`${base}/invoice/baru`);
    await page.selectOption("[aria-label=Pelanggan]", { label: "Brand Contoh" });
    await page.getByText("Item yang ditagih").waitFor();
    await page.fill("#iv-date", date);
    for (const o of others) await page.fill(`[aria-label='Qty tagih ${o.code} ${o.name} · ${VARIANT}']`, "0");
    await page.click("text=Buat draft invoice");
    await page.waitForURL(/\/invoice\/(?!baru$)[a-z0-9]+$/);
    const code = await page.textContent("h1");
    await page.getByRole("button", { name: "Terbitkan" }).click();
    await page.getByText("diterbitkan dan dikunci").waitFor();
    return { code, url: page.url(), project: only };
  }

  const setStatus = async (project, status) => {
    await page.goto(project.url);
    await page.selectOption("[aria-label='Status proyek']", status);
    await page.getByText("Status proyek diperbarui.").waitFor();
  };

  async function setOpeningCashDate(date, expectText) {
    await page.goto(`${base}/pengaturan`);
    await page.fill("#openingCashDate", date);
    await page.click("text=Simpan pengaturan");
    await page.getByText(expectText).first().waitFor();
  }

  const closingCash = async () => {
    await page.goto(`${base}/keuangan/arus-kas?${thisMonth}`);
    return (await main(page)).match(/Saldo akhir(-?Rp [\d.]+)/)?.[1];
  };
  const stockOf = async (name) => {
    await page.goto(`${base}/gudang/stok`);
    // Kolom ke-7 = stok akhir ("790 pcs", bisa diikuti keterangan opname).
    return (await rowOf(page, name).first().locator("td").nth(6).textContent()).match(/^[\d.,]+ (pcs|meter)/)?.[0];
  };
  const customerRow = async () => {
    await page.goto(`${base}/master/pelanggan`);
    return (await rowOf(page, "Brand Contoh").first().textContent()).replaceAll(" ", " ");
  };
  const downloadArchive = async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Unduh arsip (.xlsx)" }).click(),
    ]);
    const file = path.join(os.tmpdir(), `erp-e2e-arsip-${Date.now()}.xlsx`);
    await download.saveAs(file);
    await page.getByRole("button", { name: "Hapus permanen" }).waitFor();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    fs.rmSync(file, { force: true });
    return { wb, name: download.suggestedFilename() };
  };
  const sheetText = (wb, name) => {
    const out = [];
    wb.getWorksheet(name).eachRow((row) => out.push(row.values.slice(1).map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v ?? ""))).join(" | ")));
    return out;
  };

  // ───────────── Data 2024 ─────────────
  // Saldo awal kas dimundurkan ke 2024 supaya transaksi 2024 dihitung Arus Kas (menguji saldo kas yang dibawa).
  await setOpeningCashDate("2024-01-01", "Pengaturan disimpan.");

  const C = await createProject({ entry: "2024-03-04", status: "PRODUKSI", name: "Gamma Arsip", qty: "20", price: "25000" });
  await page.goto(`${base}/produksi/cutting?bulan=3&tahun=2024`);
  await page.click("text=Catat cutting");
  const cutOption = page.locator("[role=dialog] select[name=projectItemId] option", { hasText: `${C.code} · Gamma Arsip` });
  await fillDialog(page, { date: "2024-03-05", qty: "20", projectItemId: await cutOption.first().getAttribute("value") });
  await submitDialog(page, "Hasil cutting dicatat.");
  await addWorkLog({ date: "2024-03-06", project: C, qty: "12" });
  await addWorkLog({ date: "2024-04-02", project: C, qty: "8" });

  await page.goto(`${base}/produksi/absensi?tanggal=2024-03-06`);
  await page.click("text=Simpan absensi");
  await page.getByText("Absensi 2024-03-06 disimpan.").waitFor();

  const w10 = await runPayroll("2024-03-06", "2024-03-09");
  check("gaji minggu 2024 dibuat (GAJI-2024-W10)", w10.code === "GAJI-2024-W10", w10.code);

  await page.goto(C.url);
  await page.click("text=Tambah biaya");
  await fillDialog(page, { date: "2024-03-05", category: "MATERIAL", description: "Kancing arsip", qty: "100", unitPrice: "40" });
  await page.selectOption("[role=dialog] select[name=materialId]", { label: "Kancing Uji (pcs)" });
  await submitDialog(page, "Biaya ditambahkan ke HPP.");

  await page.goto(`${base}/gudang/pembelian/baru`);
  await page.fill("#pb-date", "2024-03-02");
  await page.selectOption("#pb-supplier", { label: "Toko Kain Contoh · Kain" });
  await page.selectOption("[aria-label='Bahan baris 1']", { label: "Kancing Uji (pcs)" });
  await page.fill("[aria-label='Jumlah baris 1']", "500");
  await page.fill("[aria-label='Harga baris 1']", "40");
  await page.click("text=Simpan pembelian");
  await page.waitForURL(/\/gudang\/pembelian\/(?!baru$)[a-z0-9]+$/);

  await ship("2024-03-11", "2024-03-12", [C]);
  const invC = await invoice("2024-03-12", C);
  await page.getByRole("button", { name: "Catat pembayaran" }).click();
  await fillDialog(page, { date: "2024-03-15", type: "PELUNASAN", amount: "500000" });
  await submitDialog(page, "Pembayaran dicatat.");
  await setStatus(C, "DIKIRIM");

  const D = await createProject({ entry: "2024-04-01", status: "PRODUKSI", name: "Delta Piutang", qty: "10", price: "30000" });
  const E = await createProject({ entry: "2024-04-01", status: "DIKIRIM", name: "Epsilon Gabung", qty: "15", price: "20000" });
  await addWorkLog({ date: "2024-04-02", project: D, qty: "10" });
  // Gaji W14 membayar laporan C (8 pcs) dan D (10 pcs) sekaligus.
  const w14 = await runPayroll("2024-04-02", "2024-04-06");
  await ship("2024-04-03", "2024-04-04", [D, E]); // satu surat jalan untuk D dan E
  const invE = await invoice("2024-04-05", E, [D]);
  await page.getByRole("button", { name: "Catat pembayaran" }).click();
  await fillDialog(page, { date: "2024-04-08", type: "PELUNASAN", amount: "300000" });
  await submitDialog(page, "Pembayaran dicatat.");
  const invD = await invoice("2024-04-05", D); // sengaja tidak dibayar
  await setStatus(D, "DIKIRIM");

  const F = await createProject({ entry: "2024-05-01", status: "DIKIRIM", name: "Zeta Belum Tagih", qty: "5", price: "10000" });
  await ship("2024-05-02", "2024-05-03", [F]);

  await page.goto(`${base}/keuangan/opex?bulan=3&tahun=2024`);
  await page.getByRole("button", { name: "Catat pengeluaran" }).click();
  await fillDialog(page, { date: "2024-03-20", category: "Biaya Perbaikan", description: "Servis mesin 2024", amount: "150000" });
  await submitDialog(page, "Pengeluaran dicatat.");

  await page.goto(`${base}/pembayaran?bulan=3&tahun=2024`);
  await page.getByRole("button", { name: "Catat pemasukan" }).click();
  await fillDialog(page, { date: "2024-03-18", type: "LAINNYA", amount: "75000" });
  await page.selectOption("[role=dialog] select[name=customerId]", { label: "Brand Contoh" });
  await submitDialog(page, "Pembayaran dicatat.");

  await page.goto(`${base}/gudang/stok`);
  await page.getByRole("button", { name: "Stok opname" }).click();
  const kain = page.locator("[role=dialog] select[name=materialId] option", { hasText: "Kain Twill Navy Uji" });
  await fillDialog(page, { materialId: await kain.first().getAttribute("value"), date: "2024-03-25", physical: "57" });
  await submitDialog(page, "Stok disesuaikan -1.");

  await page.goto(`${base}/keuangan/anggaran?bulan=3&tahun=2024`);
  await page.fill("[aria-label='Anggaran Biaya Perbaikan Maret']", "100000");
  await page.click("text=Simpan anggaran 2024");
  await page.getByText("Anggaran 2024 disimpan.").waitFor();

  // ───────────── Arsip proyek ─────────────
  await page.goto(`${base}/proyek`);
  await page.locator("tr", { hasText: "Alpha Hitam" }).first().locator("a").click();
  await page.waitForURL(/\/proyek\/(?!baru$)[a-z0-9]+$/);
  const urlA = page.url();
  check("proyek berstatus Produksi tidak punya tombol Arsipkan", (await page.getByRole("button", { name: "Arsipkan" }).count()) === 0);

  await page.goto(D.url);
  await page.getByRole("button", { name: "Arsipkan" }).click();
  await page.getByText(/Belum bisa diarsipkan: .*belum lunas/).first().waitFor();
  check("proyek berpiutang ditolak saat diarsipkan (alasan ditampilkan)", true);

  await page.goto(`${base}/pengaturan/arsip`);
  const kandidat = await main(page);
  check(
    "Arsipkan semua: hanya proyek tuntas (C & E), bukan yang berpiutang (D) atau belum ditagih (F)",
    kandidat.includes("Arsipkan semua (2)") && kandidat.includes(C.code) && kandidat.includes(E.code) && !kandidat.includes(F.code) && !kandidat.includes(D.code),
  );

  // Form yang sudah terbuka sebelum proyek diarsipkan harus ditolak server.
  const stale = await page.context().newPage();
  await stale.goto(C.url);
  await stale.click("text=Tambah biaya");
  await fillDialog(stale, { description: "Biaya susulan", qty: "1", unitPrice: "1000" });

  await page.getByRole("button", { name: "Arsipkan semua (2)" }).click();
  await page.getByText("2 proyek diarsipkan.").waitFor();
  check("Arsipkan semua mengarsipkan 2 proyek", true);

  await stale.click("[role=dialog] button[type=submit]");
  await stale.getByText(/sudah diarsipkan\. Pulihkan dulu/).first().waitFor();
  check("form lama untuk proyek arsip ditolak server", true);
  await stale.close();

  await page.goto(`${base}/proyek`);
  check("proyek arsip hilang dari List Proyek", !(await main(page)).includes("Gamma Arsip"));
  await page.goto(`${base}/proyek?arsip=1`);
  const arsip = await main(page);
  check("filter Arsip menampilkan proyek yang diarsipkan", arsip.includes("Gamma Arsip") && arsip.includes("Epsilon Gabung") && !arsip.includes("Alpha Hitam"));

  await page.goto(`${base}/invoice/baru`);
  await page.selectOption("[aria-label=Pelanggan]", { label: "Brand Contoh" });
  await page.getByText("Item yang ditagih").waitFor();
  check("proyek arsip hilang dari pilihan item invoice", !(await page.textContent("main form")).includes("Gamma Arsip"));

  await page.goto(C.url);
  const locked = await main(page);
  check("halaman proyek arsip: ada keterangan & tombol ubah disembunyikan", locked.includes("Proyek ini diarsipkan pada") && (await page.getByRole("link", { name: "Ubah" }).count()) === 0);
  await page.getByRole("button", { name: "Pulihkan" }).click();
  await page.getByText("dipulihkan ke daftar proyek aktif").waitFor();
  await page.goto(`${base}/proyek`);
  check("proyek bisa dipulihkan ke daftar aktif", (await main(page)).includes("Gamma Arsip"));
  await page.goto(C.url);
  await page.getByRole("button", { name: "Arsipkan" }).click();
  await page.getByText(/diarsipkan\.$/).first().waitFor();

  let warning = "";
  await page.goto(F.url);
  page.once("dialog", (d) => (warning = d.message()));
  await page.getByRole("button", { name: "Arsipkan" }).click();
  await page.getByText(/diarsipkan\.$/).first().waitFor();
  check("proyek belum ditagih: bisa diarsipkan satu per satu dengan peringatan", warning.includes("Perhatian") && warning.includes("baru ditagih 0 dari 5"), warning);

  // ───────────── Pratinjau hapus permanen ─────────────
  await page.goto(ARSIP);
  const pratinjau = await main(page);
  check("pratinjau: 2 proyek dihapus (C & F), E ditahan karena satu surat jalan dengan D", /Proyek dihapus2/.test(pratinjau) && pratinjau.includes(`dengan ${D.code}, yang belum bisa dihapus`));
  check("pratinjau: kas yang dibawa Rp 205.000", pratinjau.includes("Kas yang dibawaRp 205.000"), pratinjau.match(/Kas yang dibawa[^a-z]+/)?.[0]);
  check("pratinjau: laporan kerja C di gaji yang ditahan dilepas, bukan dihapus", pratinjau.includes("1 laporan kerja milik proyek yang dihapus tetap disimpan"));
  check("Hapus permanen belum tersedia sebelum arsip diunduh", (await page.getByRole("button", { name: "Hapus permanen" }).count()) === 0 && pratinjau.includes("Unduh arsipnya dulu"));

  // Laporan kerja lama yang belum digaji menghalangi penghapusan.
  await addWorkLog({ date: "2024-05-10", workType: "Make up", qty: "10", rate: "1000" });
  await page.goto(ARSIP);
  check(
    "laporan kerja belum digaji menghalangi unduh & hapus",
    (await main(page)).includes("Belum bisa dihapus") && (await page.getByRole("button", { name: "Unduh arsip (.xlsx)" }).isDisabled()),
  );
  await page.goto(`${base}/produksi/laporan-kerja?minggu=2024-05-10`);
  await rowOf(page, "Make up").first().getByText("Hapus").click();
  await page.getByText("Laporan kerja dihapus.").waitFor();

  // ───────────── Unduh arsip ─────────────
  await page.goto(ARSIP);
  const shown = Object.fromEntries(
    await page.$$eval("main div.flex.justify-between.border-b", (els) => els.map((e) => [e.children[0].textContent, Number(e.children[1].textContent.replaceAll(".", ""))])),
  );
  const first = await downloadArchive();
  check("nama file arsip memuat tanggal batas", first.name === "arsip-data-sampai-2024-12-31.xlsx", first.name);
  const sheets = first.wb.worksheets.map((w) => w.name);
  const sameAsPreview = sheets
    .filter((n) => n !== "Ringkasan")
    .every((n) => first.wb.getWorksheet(n).actualRowCount - 1 === (shown[n] ?? 0));
  check("isi file sama dengan pratinjau (jumlah baris tiap sheet)", sheets[0] === "Ringkasan" && sheets.length === 24 && sameAsPreview, JSON.stringify(shown));
  check("jumlah baris: 2 proyek, 1 laporan kerja, 1 gaji, 2 pembayaran, 3 mutasi stok", shown["Proyek"] === 2 && shown["Laporan Kerja"] === 1 && shown["Gaji"] === 1 && shown["Pembayaran"] === 2 && shown["Mutasi Stok"] === 3);
  const proyekSheet = sheetText(first.wb, "Proyek").join("\n");
  check("sheet Proyek: C & F saja, tanggal & omset terbaca", proyekSheet.includes(C.code) && proyekSheet.includes(F.code) && !proyekSheet.includes(E.code) && !proyekSheet.includes(D.code) && proyekSheet.includes("2024-03-04") && proyekSheet.includes("500000"));
  check("sheet Invoice & Pembayaran memuat dokumen C", sheetText(first.wb, "Invoice").join("\n").includes(invC.code) && sheetText(first.wb, "Pembayaran").join("\n").includes("Pelunasan"));
  check("sheet Ringkasan: kas yang dibawa 205000 & proyek yang ditahan", sheetText(first.wb, "Ringkasan").some((r) => r.startsWith("Kas:") && r.endsWith("| 205000")) && sheetText(first.wb, "Ringkasan").join("\n").includes(E.code));

  // Data berubah setelah diunduh → harus unduh ulang.
  await page.goto(`${base}/keuangan/opex?bulan=6&tahun=2024`);
  await page.getByRole("button", { name: "Catat pengeluaran" }).click();
  await fillDialog(page, { date: "2024-06-01", category: "Biaya Perbaikan", description: "Biaya susulan 2024", amount: "10000" });
  await submitDialog(page, "Pengeluaran dicatat.");
  await page.goto(ARSIP);
  check(
    "data berubah setelah diunduh: Hapus permanen hilang sampai diunduh ulang",
    (await main(page)).includes("Data berubah sejak arsip diunduh") && (await page.getByRole("button", { name: "Hapus permanen" }).count()) === 0,
  );
  const second = await downloadArchive();
  check("unduhan ulang memuat perubahan (kas dibawa 195000)", sheetText(second.wb, "Ringkasan").some((r) => r.startsWith("Kas:") && r.endsWith("| 195000")));

  // ───────────── Hapus permanen ─────────────
  const before = { cash: await closingCash(), kancing: await stockOf("Kancing Uji"), kain: await stockOf("Kain Twill Navy Uji"), customer: await customerRow() };
  check("angka sebelum hapus terbaca (stok kancing 790, kain 57, omzet 5.650.000)", before.kancing === "790 pcs" && before.kain === "57 meter" && before.customer.includes("5.650.000") && Boolean(before.cash), JSON.stringify(before));

  await page.goto(ARSIP);
  await page.getByRole("button", { name: "Hapus permanen" }).click();
  await fillDialog(page, { confirm: "hapus" });
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText("Ketik HAPUS (huruf besar)").first().waitFor();
  check("konfirmasi salah ketik ditolak", true);
  await fillDialog(page, { confirm: "HAPUS" });
  await submitDialog(page, "dihapus permanen");
  const riwayat = await main(page);
  check("riwayat penghapusan tercatat", riwayat.includes("Data sampai 31 Des 2024 sudah dihapus permanen.") && riwayat.includes("Owner"));

  const after = { cash: await closingCash(), kancing: await stockOf("Kancing Uji"), kain: await stockOf("Kain Twill Navy Uji"), customer: await customerRow() };
  check("saldo kas tidak berubah", after.cash === before.cash, `${before.cash} → ${after.cash}`);
  check("stok bahan tidak berubah", after.kancing === before.kancing && after.kain === before.kain, `${after.kancing} / ${after.kain}`);
  check("omzet & tier pelanggan tidak berubah", after.customer === before.customer, after.customer);

  await page.goto(`${base}/gudang/stok`);
  await rowOf(page, "Kancing Uji").first().locator("a").click();
  await page.waitForURL(/\/gudang\/stok\/[a-z0-9]+$/);
  check("kartu stok: mutasi lama diganti satu baris saldo arsip", (await main(page)).includes("Saldo data yang dihapus (arsip s.d. 31 Des 2024)"));
  check("baris saldo arsip tidak punya tombol Hapus", (await rowOf(page, "Saldo data yang dihapus").getByText("Hapus", { exact: true }).count()) === 0);

  await page.goto(`${base}/proyek?arsip=1`);
  const sisaArsip = await main(page);
  check("proyek C & F terhapus, E (ditahan) masih di arsip", !sisaArsip.includes("Gamma Arsip") && !sisaArsip.includes("Zeta Belum Tagih") && sisaArsip.includes("Epsilon Gabung"));
  await page.goto(D.url);
  check("proyek D (belum diarsipkan) utuh", (await main(page)).includes("300.000"));

  await page.goto(`${base}/invoice?bulan=4&tahun=2024`);
  const april = await main(page);
  check("invoice yang ditahan utuh: D belum bayar, E lunas", april.includes(invD.code) && april.includes(invE.code) && april.includes("Belum bayar") && april.includes("Lunas"));
  check("bulan yang sudah dihapus menampilkan peringatan", april.includes("sudah dihapus permanen"));
  await page.goto(`${base}/invoice?bulan=3&tahun=2024`);
  check("invoice C ikut terhapus", !(await main(page)).includes(invC.code));

  await page.goto(`${base}/sdm/gaji`);
  const gaji = await main(page);
  check("gaji W10 terhapus; W14 (ditahan) dan gaji 2026 tetap ada", !gaji.includes("GAJI-2024-W10") && gaji.includes("GAJI-2024-W14") && gaji.includes("GAJI-2026-W36"));
  const slip = await page.context().newPage();
  await slip.goto(w14.url.replace("/sdm/gaji/", "/cetak/slip-gaji/"));
  const slipText = (await slip.textContent("body")).replaceAll(" ", " ");
  check("slip gaji yang ditahan: rincian utuh (laporan C tercatat sebagai arsip), total 180.000", slipText.includes(`[arsip] ${C.code} Gamma Arsip Navy M`) && slipText.includes("Delta Piutang") && slipText.includes("180.000"), slipText.match(/\[arsip\][^R]*/)?.[0]);
  await slip.close();

  await page.goto(urlA);
  check("data fase 1–7 tidak tersentuh (proyek A omset 2.160.000)", (await main(page)).includes("2.160.000"));

  // ───────────── Hapus kedua (tahun berikutnya): saldo arsip harus bergulir, bukan dobel ─────────────
  await page.goto(invD.url);
  await page.getByRole("button", { name: "Catat pembayaran" }).click();
  await fillDialog(page, { date: "2025-01-10", type: "PELUNASAN", amount: "300000" });
  await submitDialog(page, "Pembayaran dicatat.");
  await page.goto(`${base}/pengaturan/arsip`);
  await page.getByRole("button", { name: "Arsipkan semua (1)" }).click();
  await page.getByText("1 proyek diarsipkan.").waitFor();
  check("proyek D bisa diarsipkan setelah invoicenya lunas", true);

  await page.goto(ARSIP);
  check("periode yang sudah dihapus tidak bisa dipilih lagi", (await main(page)).includes("Data sampai 31 Des 2024 sudah pernah dihapus"));

  const ARSIP_2025 = `${base}/pengaturan/arsip?bulan=12&tahun=2025`;
  await page.goto(ARSIP_2025);
  const kedua = await main(page);
  const shown2 = Object.fromEntries(
    await page.$$eval("main div.flex.justify-between.border-b", (els) => els.map((e) => [e.children[0].textContent, Number(e.children[1].textContent.replaceAll(".", ""))])),
  );
  check(
    "hapus kedua: D & E + gaji W14 + laporan yang tadi dilepas; baris saldo arsip lama tidak dihitung sebagai data",
    /Proyek dihapus2/.test(kedua) && shown2["Gaji"] === 1 && shown2["Laporan Kerja"] === 2 && shown2["Mutasi Stok"] === undefined && kedua.includes("Kas yang dibawaRp 420.000"),
    JSON.stringify(shown2),
  );
  // Pembanding baru: pelunasan D (Rp 300.000) menambah kas sejak pembanding pertama.
  const before2 = await closingCash();
  check("pelunasan invoice D menambah saldo kas Rp 300.000", before2 === "Rp 52.259.000" && before.cash === "Rp 51.959.000", `${before.cash} → ${before2}`);

  await page.goto(ARSIP_2025);
  await downloadArchive();
  await page.getByRole("button", { name: "Hapus permanen" }).click();
  await fillDialog(page, { confirm: "HAPUS" });
  await submitDialog(page, "dihapus permanen");
  check("hapus kedua tercatat di riwayat", (await main(page)).includes("Data sampai 31 Des 2025 sudah dihapus permanen."));

  const after2 = { cash: await closingCash(), kancing: await stockOf("Kancing Uji"), kain: await stockOf("Kain Twill Navy Uji"), customer: await customerRow() };
  check(
    "setelah hapus kedua: saldo kas, stok, dan omzet pelanggan tetap sama",
    after2.cash === before2 && after2.kancing === before.kancing && after2.kain === before.kain && after2.customer === before.customer,
    JSON.stringify(after2),
  );
  await page.goto(`${base}/gudang/stok`);
  await rowOf(page, "Kancing Uji").first().locator("a").click();
  await page.waitForURL(/\/gudang\/stok\/[a-z0-9]+$/);
  const kartu = await main(page);
  check("saldo arsip stok bergulir: hanya satu baris, bertanggal batas terbaru", kartu.includes("arsip s.d. 31 Des 2025") && !kartu.includes("arsip s.d. 31 Des 2024"));
  await page.goto(`${base}/proyek?arsip=1`);
  check("arsip kosong setelah semua proyek 2024 dihapus", (await main(page)).includes("Belum ada proyek di arsip."));
  await page.goto(`${base}/pengaturan/arsip?bulan=6&tahun=2026`);
  check(
    "tanpa data baru, tidak ada yang bisa diunduh/dihapus (baris saldo arsip saja bukan data)",
    (await main(page)).includes("Tidak ada data yang bisa dihapus sampai 30 Jun 2026") && (await page.getByRole("button", { name: "Unduh arsip (.xlsx)" }).isDisabled()),
  );

  // ───────────── Setelah dihapus: tanggal lama ditolak ─────────────
  await page.goto(`${base}/produksi/absensi?tanggal=2024-03-06`);
  await page.click("text=Simpan absensi");
  await page.getByText(/sudah dihapus permanen/).first().waitFor();
  check("absensi di tanggal yang sudah dihapus ditolak (mencegah gaji dobel)", true);

  await page.goto(`${base}/sdm/gaji`);
  await page.getByRole("button", { name: "Buat gaji minggu ini" }).click();
  await fillDialog(page, { date: "2024-03-06" });
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText(/sudah dihapus permanen/).first().waitFor();
  check("gaji minggu yang sudah dihapus tidak bisa dibuat ulang", true);
  await page.keyboard.press("Escape");

  await setOpeningCashDate("2024-06-01", "Harus setelah 31 Des 2025");
  check("tanggal saldo awal kas tidak bisa dimundurkan ke periode yang sudah dihapus", true);
  // Kembalikan seperti fase 6 (saldo arsip di-nol-kan karena saldo awal baru sudah mencakup semuanya).
  await setOpeningCashDate("2026-09-01", "Pengaturan disimpan.");
  await page.goto(`${base}/keuangan/arus-kas?bulan=9&tahun=2026`);
  const sept = await main(page);
  check("arus kas September 2026 kembali seperti semula (50.000.000 → 48.993.000)", sept.includes("50.000.000") && sept.includes("48.993.000"));

  check("tidak ada error JavaScript", page.errors.length === 0, page.errors.join(" | "));
} catch (e) {
  check("skenario selesai tanpa exception", false, e.message.split("\n")[0]);
} finally {
  await browser.close();
  finish();
}
