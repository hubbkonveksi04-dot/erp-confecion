// Fase 9: pembelian bayar di muka (DP, cicilan, barang datang bertahap). Data fiktif.
// Berjalan setelah fase 8, jadi data sampai 31 Des 2025 sudah dihapus permanen.
import { fillDialog, launch, loginAs, makeRunner, rowOf, submitDialog } from "./lib.mjs";

const [base, email, password] = process.argv.slice(2);
const { check, finish } = makeRunner();
const browser = await launch();

const SUPPLIER = "Pemasok Pesanan Uji";
const KAIN = "Kain Pesanan Uji";

try {
  const page = await loginAs(browser, base, email, password);
  const main = () => page.textContent("main");
  const stockOf = async () => {
    await page.goto(`${base}/gudang/stok`);
    return rowOf(page, KAIN).textContent();
  };

  // ── Data master ──
  await page.goto(`${base}/master/supplier`);
  await page.click("text=Tambah supplier");
  await fillDialog(page, { name: SUPPLIER, category: "Kain" });
  await submitDialog(page, "Supplier ditambahkan.");
  await page.goto(`${base}/gudang/stok`);
  await page.click("text=Tambah bahan");
  await fillDialog(page, { name: KAIN, category: "Kain", unit: "meter", openingStock: "0", minStock: "0" });
  await submitDialog(page, "Bahan ditambahkan.");

  // ── Pembelian bayar di muka: 100 m × 20.000 = 2.000.000, DP 600.000, barang belum datang ──
  const newPurchase = async (date, qty, { received, paidInFull, paidNow }) => {
    await page.goto(`${base}/gudang/pembelian/baru`);
    await page.fill("#pb-date", date);
    await page.selectOption("#pb-supplier", { label: `${SUPPLIER} · Kain` });
    await page.selectOption("[aria-label='Bahan baris 1']", { label: `${KAIN} (meter)` });
    await page.fill("[aria-label='Jumlah baris 1']", String(qty));
    await page.fill("[aria-label='Harga baris 1']", "20000");
    if (!received) await page.uncheck("input[name=received]");
    if (!paidInFull) {
      await page.uncheck("input[name=paidInFull]");
      await page.fill("#pb-paid", String(paidNow));
    }
    await page.click("text=Simpan pembelian");
  };

  await newPurchase("2025-06-02", 10, { received: false, paidInFull: false, paidNow: 0 });
  await page.getByText(/sudah dihapus permanen/).first().waitFor();
  check("pembelian bertanggal di periode yang sudah dihapus ditolak", true);

  await newPurchase("2026-11-02", 100, { received: false, paidInFull: false, paidNow: 3000000 });
  await page.getByText(/Melebihi total pembelian/).first().waitFor();
  check("DP melebihi total pembelian ditolak", true);

  await page.fill("#pb-paid", "600000");
  await page.click("text=Simpan pembelian");
  await page.waitForURL(/\/gudang\/pembelian\/(?!baru$)[a-z0-9]+$/);
  const detailUrl = page.url();
  const po = await page.textContent("h1");
  let d = await main();
  check("status Menunggu barang, dibayar 600.000", d.includes("Menunggu barang") && d.includes("Sudah dibayar") && d.includes("600.000"));
  check("uang muka di supplier 600.000, sisa tagihan 1.400.000", d.includes("Uang muka di supplier") && d.includes("1.400.000"));
  check("stok belum bertambah (0 meter)", (await stockOf()).includes("0 meter"));

  // ── Cicilan kedua ──
  await page.goto(detailUrl);
  await page.getByRole("button", { name: "Catat pembayaran" }).click();
  await fillDialog(page, { date: "2026-11-10", amount: "2000000" });
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText(/Melebihi sisa tagihan/).first().waitFor();
  check("pembayaran melebihi sisa tagihan ditolak", true);
  await fillDialog(page, { amount: "800000", notes: "Cicilan 2" });
  await submitDialog(page, "Pembayaran Rp");
  check("cicilan 800.000 dicatat", (await main()).includes("Cicilan 2"));

  // ── Barang datang bertahap ──
  const receive = async (date, qty) => {
    await page.getByRole("button", { name: "Terima barang" }).click();
    const qtyField = page.locator("[role=dialog] input[name^=qty_]").first();
    await fillDialog(page, { date });
    await qtyField.fill(String(qty));
    await page.click("[role=dialog] button[type=submit]");
  };
  await receive("2026-11-15", 40);
  await page.getByText(/Penerimaan 1 bahan dicatat/).first().waitFor();
  await page.locator("[role=dialog]").waitFor({ state: "detached" });
  d = await main();
  check("terima sebagian: masih Menunggu barang, uang muka 1.400.000 − 800.000 = 600.000", d.includes("Menunggu barang") && d.includes("Uang muka di supplier") && d.includes("Barang diterima senilai"));
  check("stok naik 40 meter saat barang diterima", (await stockOf()).includes("40 meter"));

  await page.goto(detailUrl);
  await receive("2026-11-20", 70);
  await page.getByText(/Melebihi sisa pesanan/).first().waitFor();
  check("menerima melebihi sisa pesanan ditolak", true);
  await page.locator("[role=dialog] input[name^=qty_]").first().fill("60");
  await page.click("[role=dialog] button[type=submit]");
  await page.getByText(/Penerimaan 1 bahan dicatat/).first().waitFor();
  await page.locator("[role=dialog]").waitFor({ state: "detached" });
  d = await main();
  check("barang lengkap, belum lunas: status Belum lunas, utang ke supplier 600.000", d.includes("Belum lunas") && d.includes("Utang ke supplier") && d.includes("600.000"));
  check("stok 100 meter", (await stockOf()).includes("100 meter"));

  // ── Daftar: filter belum selesai & ringkasan ──
  await page.goto(`${base}/gudang/pembelian?status=belum`);
  d = await main();
  check("filter Belum selesai menampilkan pembelian ini sebagai Belum lunas", d.includes(po) && d.includes("Belum lunas"));
  check("ringkasan Utang ke supplier memuat 600.000", (await page.locator("text=Utang ke supplier").locator("xpath=..").textContent()).includes("600.000"));

  // ── Pelunasan ──
  await page.goto(detailUrl);
  await page.getByRole("button", { name: "Catat pembayaran" }).click();
  await fillDialog(page, { date: "2026-11-25", notes: "Pelunasan" });
  await submitDialog(page, "Pembayaran Rp");
  d = await main();
  check("lunas & lengkap: status Selesai, tombol bayar/terima hilang", d.includes("Selesai") && (await page.getByRole("button", { name: "Catat pembayaran" }).count()) === 0 && (await page.getByRole("button", { name: "Terima barang" }).count()) === 0);
  await page.goto(`${base}/gudang/pembelian?status=belum`);
  check("pembelian selesai tidak muncul di filter Belum selesai", !(await main()).includes(po));

  // ── Arus kas: tiap pembayaran pada tanggalnya, bukan total pembelian ──
  await page.goto(`${base}/keuangan/arus-kas?bulan=11&tahun=2026`);
  const supplierRows = await page.locator("tr", { hasText: SUPPLIER }).allTextContents();
  check(
    "arus kas November: tiga pembayaran supplier (600.000, 800.000, 600.000), bukan 2.000.000 sekaligus",
    supplierRows.length === 3 && supplierRows.filter((r) => r.includes("600.000")).length === 2 && supplierRows.some((r) => r.includes("800.000")) && !supplierRows.some((r) => r.includes("2.000.000")),
    supplierRows.join(" || "),
  );

  // ── Koreksi: hapus cicilan dan batalkan penerimaan ──
  await page.goto(detailUrl);
  await rowOf(page, "Cicilan 2").getByRole("button", { name: "Hapus" }).click();
  await page.getByText("Pembayaran dihapus.").first().waitFor();
  await page.locator("tr", { hasText: "40 meter" }).getByRole("button", { name: "Batalkan" }).click();
  await page.getByText(/Penerimaan dibatalkan/).first().waitFor();
  await page.reload();
  d = await main();
  check("koreksi: status kembali Menunggu barang, sisa tagihan 800.000", d.includes("Menunggu barang") && d.includes("Sisa") && d.includes("800.000"));
  check("koreksi: stok berkurang lagi menjadi 60 meter", (await stockOf()).includes("60 meter"));
  await page.goto(`${base}/keuangan/arus-kas?bulan=11&tahun=2026`);
  check("koreksi: cicilan yang dihapus hilang dari arus kas", (await page.locator("tr", { hasText: SUPPLIER }).count()) === 2);

  // ── Barang datang dulu, bayar belakangan → utang ke supplier ──
  await newPurchase("2026-11-05", 5, { received: true, paidInFull: false, paidNow: 0 });
  await page.waitForURL(/\/gudang\/pembelian\/(?!baru$)[a-z0-9]+$/);
  d = await main();
  check("barang diterima tanpa bayar: Belum lunas, utang 100.000", d.includes("Belum lunas") && d.includes("Utang ke supplier") && d.includes("100.000"));

  // ── Arsip Data: pembelian yang belum selesai ditahan ──
  await newPurchase("2026-05-04", 3, { received: false, paidInFull: false, paidNow: 20000 });
  await page.waitForURL(/\/gudang\/pembelian\/(?!baru$)[a-z0-9]+$/);
  const heldPo = await page.textContent("h1");
  await page.goto(`${base}/pengaturan/arsip?bulan=6&tahun=2026`);
  d = await main();
  check("arsip: pembelian yang belum selesai ditahan dengan alasannya", d.includes("Pembelian yang ditahan") && d.includes(heldPo) && d.includes("belum selesai"));

  check("tidak ada error JavaScript", page.errors.length === 0, page.errors.join(" | "));
} catch (e) {
  check("skenario selesai tanpa exception", false, e.message.split("\n")[0]);
} finally {
  await browser.close();
  finish();
}
