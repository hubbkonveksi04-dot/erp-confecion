// Fase 10: cocokkan saldo kas (penyesuaian selisih kas). Data fiktif.
// Berjalan setelah fase 9. Saldo awal kas berlaku 1 Sep 2026 (fase 6/8); data s.d. 31 Des 2025 sudah dihapus.
import { fillDialog, launch, loginAs, makeRunner, rowOf, submitDialog } from "./lib.mjs";

const [base, email, password] = process.argv.slice(2);
const { check, finish } = makeRunner();
const browser = await launch();

const rp = (n) => n.toLocaleString("id-ID");
const NOV = `${base}/keuangan/arus-kas?bulan=11&tahun=2026`;
const DES = `${base}/keuangan/arus-kas?bulan=12&tahun=2026`;

try {
  const page = await loginAs(browser, base, email, password);
  const main = () => page.textContent("main");
  const stat = async (label) => {
    const text = await page.getByText(label, { exact: true }).locator("xpath=..").textContent();
    return Number(text.replace(label, "").replace(/[^\d-]/g, ""));
  };
  const reconcile = async (fields) => {
    await page.getByRole("button", { name: "Cocokkan saldo" }).click();
    await fillDialog(page, fields);
  };

  await page.goto(NOV);
  const before = await stat("Saldo akhir");
  check("saldo akhir November terbaca dan cukup untuk diuji", before > 1_000_000, String(before));

  // ── Validasi ──
  await reconcile({ date: "2099-01-01", actualBalance: "1000" });
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText(/tidak boleh di masa depan/).first().waitFor();
  check("tanggal di masa depan ditolak", true);

  await fillDialog(page, { date: "2026-08-31" });
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText(/sebelum saldo awal kas/).first().waitFor();
  check("tanggal sebelum saldo awal kas ditolak", true);

  await fillDialog(page, { date: "2025-06-30" });
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText(/sudah dihapus permanen/).first().waitFor();
  check("tanggal di periode yang sudah dihapus ditolak", true);

  // ── Saldo sudah cocok: tidak ada penyesuaian ──
  await fillDialog(page, { date: "2026-11-30", actualBalance: String(before) });
  await submitDialog(page, "Saldo sudah cocok");
  await page.reload();
  check("saldo sama: tidak ada baris penyesuaian", (await rowOf(page, "Cocokkan saldo").count()) === 0 && (await stat("Saldo akhir")) === before);

  // ── Kas kurang 150.000 ──
  await reconcile({ date: "2026-11-30", actualBalance: String(before - 150000), notes: "Biaya admin bank uji" });
  await submitDialog(page, "Kas kurang Rp");
  await page.reload();
  const row = await rowOf(page, "Biaya admin bank uji").first().textContent();
  check("kas kurang: baris Penyesuaian 150.000 di kolom Keluar", row.includes("Penyesuaian") && row.includes("150.000") && row.includes("Kas kurang"), row);
  check("saldo akhir November turun 150.000", (await stat("Saldo akhir")) === before - 150000);
  check(
    "riwayat pencocokan: saldo di aplikasi, sebenarnya, dan selisihnya",
    (await main()).includes("Pencocokan saldo bulan ini") && (await page.locator("tr", { hasText: "−Rp" }).first().textContent()).includes(rp(before)),
  );
  await page.goto(DES);
  check("saldo awal Desember ikut turun 150.000", (await stat("Saldo awal bulan")) === before - 150000);

  // ── Kas lebih: cocokkan lagi ke angka semula ──
  await page.goto(NOV);
  await reconcile({ date: "2026-11-30", actualBalance: String(before), notes: "Ternyata salah hitung" });
  await submitDialog(page, "Kas lebih Rp");
  await page.reload();
  check("kas lebih: masuk di kolom Masuk, saldo kembali semula", (await rowOf(page, "Ternyata salah hitung").first().textContent()).includes("Kas lebih") && (await stat("Saldo akhir")) === before);

  // ── Koreksi: hapus penyesuaian ──
  await rowOf(page, "Ternyata salah hitung").last().getByRole("button", { name: "Hapus" }).click();
  await page.getByText("Penyesuaian dihapus.").first().waitFor();
  await page.reload();
  check("hapus penyesuaian kas lebih: saldo turun lagi 150.000", (await stat("Saldo akhir")) === before - 150000);
  await rowOf(page, "Biaya admin bank uji").last().getByRole("button", { name: "Hapus" }).click();
  await page.getByText("Penyesuaian dihapus.").first().waitFor();
  await page.reload();
  check("semua penyesuaian dihapus: saldo kembali semula, riwayat hilang", (await stat("Saldo akhir")) === before && !(await main()).includes("Pencocokan saldo bulan ini"));

  // ── Dashboard (basis kas) ikut menghitung penyesuaian ──
  const DASH = `${base}/?bulan=11&tahun=2026&basis=kas`;
  await page.goto(DASH);
  const cashInBefore = await stat("💰 Uang masuk");
  await page.goto(NOV);
  await reconcile({ date: "2026-11-30", actualBalance: String(before + 250000), notes: "Uang kas ditemukan" });
  await submitDialog(page, "Kas lebih Rp");
  await page.goto(DASH);
  const cashInAfter = await stat("💰 Uang masuk");
  check("dashboard basis kas: uang masuk November bertambah 250.000", cashInAfter - cashInBefore === 250000, `${cashInBefore} → ${cashInAfter}`);

  // ── Arsip Data: penyesuaian ikut dihapus dan dihitung di kas yang dibawa ──
  // Arsip hanya boleh s.d. Juni 2026, jadi saldo awal kas dimundurkan sementara ke 1 Jan 2026.
  const setOpeningCashDate = async (date) => {
    await page.goto(`${base}/pengaturan`);
    await page.fill("#openingCashDate", date);
    await page.click("text=Simpan pengaturan");
    await page.getByText("Pengaturan disimpan.").first().waitFor();
  };
  const ARSIP = `${base}/pengaturan/arsip?bulan=6&tahun=2026`;
  await setOpeningCashDate("2026-01-01");
  await page.goto(ARSIP);
  // Bila belum ada yang bisa dihapus s.d. Juni 2026, angka "Kas yang dibawa" belum tampil (berarti 0).
  const carryBefore = (await page.getByText("Kas yang dibawa", { exact: true }).count()) ? await stat("Kas yang dibawa") : 0;
  await page.goto(`${base}/keuangan/arus-kas?bulan=5&tahun=2026`);
  const may = await stat("Saldo akhir");
  await reconcile({ date: "2026-05-31", actualBalance: String(may + 7000), notes: "Selisih kas Mei uji" });
  await submitDialog(page, "Kas lebih Rp");
  await page.goto(ARSIP);
  const arsip = await main();
  check("pratinjau arsip Juni 2026 memuat 1 baris Penyesuaian Kas", /Penyesuaian Kas\s*1(?!\d)/.test(arsip), arsip.match(/Penyesuaian Kas.{0,5}/)?.[0]);
  const carryAfter = await stat("Kas yang dibawa");
  check("kas yang dibawa bertambah 7.000 karena penyesuaian", carryAfter - carryBefore === 7000, `${carryBefore} → ${carryAfter}`);
  await setOpeningCashDate("2026-09-01");

  // ── Hak akses: keuangan hanya untuk Owner ──
  const adminEmail = "admin-keuangan@uji.local";
  await page.goto(`${base}/pengaturan/pengguna`);
  await page.click("text=Tambah pengguna");
  await page.fill("[role=dialog] #name", "Admin Keuangan Uji");
  await page.fill("[role=dialog] #email", adminEmail);
  await page.selectOption("[role=dialog] #role", "ADMIN");
  await page.fill("[role=dialog] #password", "rahasia-uji-123");
  await submitDialog(page, "Pengguna ditambahkan.");
  await page.goto(`${base}/`);
  check("owner melihat angka keuangan di Dashboard", (await main()).includes("Laba bersih"));

  const admin = await loginAs(browser, base, adminEmail, "rahasia-uji-123");
  const nav = await admin.textContent("aside");
  check("admin: menu Keuangan tidak tampil, Invoice & Pembayaran tetap ada", !nav.includes("Arus Kas") && !nav.includes("Biaya Operasional") && !nav.includes("Anggaran") && nav.includes("Invoice") && nav.includes("Pembayaran"));
  const denied = [];
  for (const path of ["/keuangan/arus-kas", "/keuangan/opex", "/keuangan/anggaran"]) {
    await admin.goto(`${base}${path}`);
    if (admin.url().includes("akses=ditolak")) denied.push(path);
  }
  check("admin: halaman Arus Kas, Biaya Operasional, Anggaran ditolak", denied.length === 3, denied.join(", "));
  await admin.goto(`${base}/?bulan=11&tahun=2026`);
  const adminDash = await admin.textContent("main");
  check(
    "admin: Dashboard tanpa angka keuangan, bagian produksi tetap tampil",
    !adminDash.includes("Laba bersih") && !adminDash.includes("Total omset") && !adminDash.includes("Uang masuk") && !adminDash.includes("Piutang"),
  );
  await admin.goto(`${base}/invoice`);
  check("admin: Invoice tetap bisa dibuka", !admin.url().includes("akses=ditolak"));
  check("admin: tidak ada error JavaScript", admin.errors.length === 0, admin.errors.join(" | "));

  // ── Mode gelap ──
  await page.goto(`${base}/`);
  const htmlClass = () => page.evaluate(() => document.documentElement.className);
  check("tampilan bawaan terang", !(await htmlClass()).includes("dark"));
  await page.getByRole("button", { name: "Ganti tampilan" }).click();
  await page.getByRole("menuitemradio", { name: "Gelap" }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await page.reload();
  check("mode gelap aktif dan tetap setelah halaman dimuat ulang", (await htmlClass()).includes("dark"));
  await page.getByRole("button", { name: "Ganti tampilan" }).click();
  await page.getByRole("menuitemradio", { name: "Terang" }).click();
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
  check("kembali ke mode terang", true);

  check("tidak ada error JavaScript", page.errors.length === 0, page.errors.join(" | "));
} catch (e) {
  check("skenario selesai tanpa exception", false, e.message.split("\n")[0]);
} finally {
  await browser.close();
  finish();
}
