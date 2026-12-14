/**
 * Import data dari Excel lama (folder "hubb konveksi") ke database. Dijalankan SEKALI saat migrasi.
 *
 *   npm run import:excel -- "<folder berisi Master Data.xlsx, Operasional.xlsx, Pencatatan Keuangan.xlsx>" [--dry-run]
 *
 * Yang diimpor: Info Perusahaan, Aset, Pelanggan, Supplier, Karyawan, Produk, List & Detail Proyek,
 * Produksi & HPP (tarif jahit + biaya lain), DP, Laporan Kerja Harian, saldo awal Arus Kas.
 * Laporan kerja lama ditandai sudah dibayar (gaji September sudah dibayar di Excel) lewat
 * satu data gaji "IMPORT-EXCEL" tanpa membuat pengeluaran baru.
 *
 * Hanya berjalan bila database belum punya proyek, agar tidak tercampur/dobel.
 */
import path from "node:path";
import ExcelJS from "exceljs";
import { Prisma, PrismaClient, type ItemProgress, type ProjectStatus } from "@prisma/client";

const db = new PrismaClient();
const args = process.argv.slice(2);
// Di PowerShell, `npm run import:excel -- "<folder>" --dry-run` kehilangan tanda `--` (npm.ps1), sehingga
// --dry-run ditelan npm dan hanya sampai ke sini sebagai npm_config_dry_run. Tanpa pemeriksaan kedua,
// "dry run" di PowerShell akan benar-benar menyimpan.
const dryRun = args.includes("--dry-run") || process.env.npm_config_dry_run === "true";
const folder = args.find((a) => !a.startsWith("--"));

// ── Pembacaan sel ──

type Cell = ExcelJS.CellValue;

function raw(v: Cell): unknown {
  if (v && typeof v === "object") {
    if (v instanceof Date) return v;
    if ("result" in v) return raw((v as { result: Cell }).result as Cell);
    if ("richText" in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join("");
    if ("text" in v) return (v as { text: string }).text;
    if ("error" in v) return null;
  }
  return v;
}
const text = (v: Cell) => {
  const r = raw(v);
  if (r == null) return null;
  const s = String(r).trim();
  return s === "" || s === "-" || s.startsWith("#") ? null : s;
};
const num = (v: Cell) => {
  const r = raw(v);
  const n = typeof r === "number" ? r : Number(String(r ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const int = (v: Cell) => Math.round(num(v));
const date = (v: Cell) => {
  const r = raw(v);
  if (r instanceof Date) return new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth(), r.getUTCDate()));
  return null;
};

function rows(ws: ExcelJS.Worksheet | undefined, firstRow: number) {
  const out: ExcelJS.Row[] = [];
  if (!ws) return out;
  ws.eachRow((row, n) => {
    if (n >= firstRow) out.push(row);
  });
  return out;
}

async function load(name: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(folder!, name));
  return wb;
}

// ── Pemetaan nilai ──

const PROJECT_STATUS: Record<string, ProjectStatus> = {
  "waiting list": "WAITING_LIST",
  produksi: "PRODUKSI",
  selesai: "SELESAI",
  dikirim: "DIKIRIM",
  negosiasi: "NEGOSIASI",
};
const PROGRESS: Record<string, ItemProgress> = {
  "proses cutting": "CUTTING",
  "proses jahit": "JAHIT",
  obras: "OBRAS",
  qc: "QC",
  finishing: "FINISHING",
};
const COST: Record<string, "MATERIAL" | "LABOR" | "PACKAGING" | "OTHER"> = {
  "material cost": "MATERIAL",
  "labor cost": "LABOR",
  "packaging cost": "PACKAGING",
  "other cost": "OTHER",
};
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

/** "Dexter Hitam (S)" → "Dexter Hitam" */
const stripSize = (s: string) => s.replace(/\s*\([^)]*\)\s*$/, "").trim();
const titleCase = (s: string) => s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());

class DryRun extends Error {}

async function main() {
  if (!folder) throw new Error('Pemakaian: npm run import:excel -- "<folder Excel>" [--dry-run]');
  // Tampilkan dulu mode dan database tujuan (tanpa password), supaya tidak salah sasaran.
  let target = "(DATABASE_URL tidak terbaca)";
  try {
    const u = new URL(process.env.DATABASE_URL ?? "");
    target = `${u.hostname}${u.pathname}`;
  } catch {
    /* biarkan keterangan bawaan */
  }
  console.log(`${dryRun ? "DRY RUN (tidak menyimpan)" : "MENYIMPAN"} → database ${target}`);
  if ((await db.project.count()) > 0) {
    throw new Error("Database sudah berisi proyek. Import hanya untuk database baru agar data tidak dobel.");
  }
  const [master, ops, fin] = await Promise.all([load("Master Data.xlsx"), load("Operasional.xlsx"), load("Pencatatan Keuangan.xlsx")]);
  const report: Record<string, number | string> = {};

  await db.$transaction(
    async (tx) => {
      // Info perusahaan (hanya mengisi kolom yang masih kosong)
      const info = master.getWorksheet("Info Perusahaan");
      const infoMap = new Map<string, string>();
      for (const r of rows(info, 1)) {
        const k = text(r.getCell("B").value);
        const v = text(r.getCell("D").value);
        if (k && v) infoMap.set(k.toLowerCase(), v);
      }
      const s = await tx.setting.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
      const fill = (cur: string | null, key: string) => cur ?? infoMap.get(key) ?? null;
      await tx.setting.update({
        where: { id: 1 },
        data: {
          companyName: infoMap.get("nama perusahaan") ?? s.companyName,
          address: fill(s.address, "alamat"),
          district: fill(s.district, "kecamatan"),
          phone: fill(s.phone, "nomor telepon"),
          email: fill(s.email, "email"),
          bankName: fill(s.bankName, "nama bank"),
          bankAccountName: fill(s.bankAccountName, "atas nama rekening"),
          bankAccountNumber: s.bankAccountNumber ?? (infoMap.get("nomor rekening")?.replace(/\.0$/, "") || null),
          ownerName: fill(s.ownerName, "owner"),
        },
      });

      // Aset
      let assets = 0;
      for (const r of rows(master.getWorksheet("Aset"), 3)) {
        const name = text(r.getCell("C").value);
        // Baris "Total" di bawah tabel (sel digabung) bukan aset.
        if (!name || name.toLowerCase() === "total" || text(r.getCell("B").value)?.toLowerCase() === "total") continue;
        await tx.asset.create({
          data: { name: titleCase(name), brand: text(r.getCell("D").value), quantity: int(r.getCell("E").value) || 1, price: int(r.getCell("F").value) },
        });
        assets++;
      }
      report.aset = assets;

      // Pelanggan
      const customerByName = new Map<string, string>();
      let maxCst = 0;
      for (const r of rows(master.getWorksheet("Data Pelanggan"), 5)) {
        const code = text(r.getCell("B").value);
        const name = text(r.getCell("C").value);
        if (!code || !name) continue;
        const c = await tx.customer.create({
          data: {
            code,
            name,
            pic: text(r.getCell("D").value),
            phone: text(r.getCell("E").value),
            email: text(r.getCell("F").value),
            address: text(r.getCell("G").value),
            notes: text(r.getCell("J").value),
          },
        });
        customerByName.set(name.toLowerCase(), c.id);
        maxCst = Math.max(maxCst, Number(code.replace(/\D/g, "")) || 0);
      }
      report.pelanggan = customerByName.size;

      // Supplier
      let suppliers = 0;
      let maxSup = 0;
      for (const r of rows(master.getWorksheet("Data Supplier"), 5)) {
        const code = text(r.getCell("B").value);
        const name = text(r.getCell("C").value);
        if (!code || !name) continue;
        await tx.supplier.create({
          data: {
            code,
            name,
            category: text(r.getCell("D").value),
            pic: text(r.getCell("E").value),
            phone: text(r.getCell("F").value),
            address: text(r.getCell("G").value),
            bankAccount: text(r.getCell("H").value),
            bankName: text(r.getCell("I").value),
          },
        });
        suppliers++;
        maxSup = Math.max(maxSup, Number(code.replace(/\D/g, "")) || 0);
      }
      report.supplier = suppliers;

      // Karyawan (kode lama dipertahankan)
      const employeeByCode = new Map<string, string>();
      for (const r of rows(master.getWorksheet("Data Karyawan"), 5)) {
        const code = text(r.getCell("B").value);
        const name = text(r.getCell("C").value);
        if (!code || !name) continue;
        const position = text(r.getCell("D").value)?.replace("Finisihing", "Finishing") ?? null;
        const e = await tx.employee.create({
          data: {
            code,
            name,
            position,
            wageType: text(r.getCell("E").value)?.toLowerCase() === "harian" ? "HARIAN" : "BORONGAN",
            dailyWage: int(r.getCell("F").value),
            joinDate: date(r.getCell("G").value),
            bankAccount: text(r.getCell("I").value),
            bankName: text(r.getCell("J").value),
          },
        });
        employeeByCode.set(code.trim(), e.id);
      }
      report.karyawan = employeeByCode.size;

      // Produk (kode lama semua "HUBB--001", jadi dibuat ulang PRD-xxx)
      let prd = 0;
      for (const r of rows(master.getWorksheet("Daftar Produk"), 5)) {
        const name = text(r.getCell("C").value);
        if (!name) continue;
        prd++;
        await tx.product.create({
          data: {
            code: `PRD-${String(prd).padStart(3, "0")}`,
            name,
            type: text(r.getCell("D").value) ?? (name.toLowerCase().startsWith("kemeja") ? "Kemeja" : null),
            mainFabric: text(r.getCell("E").value),
            costPrice: int(r.getCell("F").value) || null,
            sellPrice: int(r.getCell("G").value) || null,
            service: text(r.getCell("H").value)?.toLowerCase() === "fob" ? "FOB" : "CMT",
          },
        });
      }
      report.produk = prd;

      // Proyek
      const projectByCode = new Map<string, { id: string; entryDate: Date }>();
      const seq = { total: 0, month: new Map<string, number>() };
      for (const r of rows(ops.getWorksheet("List Proyek"), 5)) {
        const code = text(r.getCell("B").value);
        const entryDate = date(r.getCell("C").value);
        const brand = text(r.getCell("E").value);
        if (!code || !entryDate || !brand) continue;
        const customerId = customerByName.get(brand.toLowerCase());
        if (!customerId) throw new Error(`Pelanggan "${brand}" untuk ${code} tidak ada di Data Pelanggan.`);
        const p = await tx.project.create({
          data: {
            code,
            customerId,
            entryDate,
            deadline: date(r.getCell("D").value),
            pic: text(r.getCell("F").value),
            service: text(r.getCell("G").value)?.toUpperCase() === "FOB" ? "FOB" : "CMT",
            status: PROJECT_STATUS[text(r.getCell("R").value)?.toLowerCase() ?? ""] ?? "WAITING_LIST",
            notes: text(r.getCell("S").value),
          },
        });
        projectByCode.set(code, { id: p.id, entryDate });
        const dp = int(r.getCell("P").value);
        if (dp > 0) await tx.payment.create({ data: { date: entryDate, customerId, projectId: p.id, type: "DP", amount: dp, notes: "Import Excel" } });

        // Penomoran lanjut dari nomor terakhir: HUBB-0004/IX/26/0004
        const m = code.match(/^HUBB-(\d+)\/([IVX]+)\/(\d{2})\/(\d+)$/);
        if (m) {
          seq.total = Math.max(seq.total, Number(m[1]));
          const key = `PROJECT-20${m[3]}-${String(ROMAN.indexOf(m[2]) + 1).padStart(2, "0")}`;
          seq.month.set(key, Math.max(seq.month.get(key) ?? 0, Number(m[4])));
        }
      }
      report.proyek = projectByCode.size;

      // Detail proyek (item)
      const itemsByProject = new Map<string, { id: string; size: string | null; name: string }[]>();
      const seen = { fabric: new Set<string>(), color: new Set<string>(), size: new Set<string>() };
      let items = 0;
      for (const r of rows(ops.getWorksheet("Detail Proyek"), 5)) {
        const code = text(r.getCell("B").value);
        const project = code ? projectByCode.get(code) : undefined;
        const qty = int(r.getCell("H").value);
        if (!project || qty <= 0) continue;
        const name = stripSize(text(r.getCell("C").value) ?? text(r.getCell("D").value) ?? "Item");
        const fabric = text(r.getCell("E").value);
        const color = text(r.getCell("F").value);
        const size = text(r.getCell("G").value);
        const list = itemsByProject.get(project.id) ?? [];
        const item = await tx.projectItem.create({
          data: {
            projectId: project.id,
            name,
            fabric,
            color,
            size,
            qty,
            unitPrice: int(r.getCell("I").value),
            progress: PROGRESS[text(r.getCell("L").value)?.toLowerCase() ?? ""] ?? "CUTTING",
            notes: text(r.getCell("K").value),
            sortOrder: list.length,
          },
        });
        list.push({ id: item.id, size, name });
        itemsByProject.set(project.id, list);
        if (fabric) seen.fabric.add(fabric);
        if (color) seen.color.add(color);
        if (size) seen.size.add(size);
        items++;
      }
      report.item = items;

      // Produksi & HPP: baris "Jahit" (Labor Cost) = tarif jahit proyek; sisanya jadi biaya HPP
      let costs = 0;
      for (const r of rows(ops.getWorksheet("Produksi & HPP"), 6)) {
        const code = text(r.getCell("B").value);
        const project = code ? projectByCode.get(code) : undefined;
        const desc = text(r.getCell("G").value);
        const category = COST[text(r.getCell("E").value)?.toLowerCase() ?? ""];
        if (!project || !desc || !category || desc.toUpperCase().includes("TOTAL")) continue;
        const qty = num(r.getCell("H").value);
        const unitPrice = int(r.getCell("J").value);
        if (category === "LABOR" && desc.toLowerCase() === "jahit") {
          await tx.project.update({ where: { id: project.id }, data: { sewingRate: unitPrice } });
          continue;
        }
        await tx.projectCost.create({
          data: {
            projectId: project.id,
            date: project.entryDate,
            category,
            description: desc,
            qty,
            unit: text(r.getCell("I").value),
            unitPrice,
            total: int(r.getCell("K").value) || Math.round(qty * unitPrice),
          },
        });
        costs++;
      }
      report.biaya_hpp = costs;

      // Laporan kerja harian
      const logIds: string[] = [];
      const logDates: number[] = [];
      for (const r of rows(ops.getWorksheet("Laporan Kerja Harian"), 5)) {
        const day = date(r.getCell("B").value);
        const empCode = text(r.getCell("C").value);
        const employeeId = empCode ? employeeByCode.get(empCode.trim()) : undefined;
        const qty = int(r.getCell("J").value);
        if (!day || !employeeId || qty <= 0) continue;
        const rate = int(r.getCell("K").value);
        const status = text(r.getCell("I").value) ?? "Selesai";
        const projectCode = text(r.getCell("F").value);
        const project = projectCode ? projectByCode.get(projectCode) : undefined;
        let projectItemId: string | null = null;
        if (project) {
          const list = itemsByProject.get(project.id) ?? [];
          // "Kemeja Halden Navy (M)" → cocokkan size; bila campuran ("M3,XL1") pakai item pertama.
          const sizeInText = text(r.getCell("H").value)?.match(/\(([A-Z]{1,3})\)\s*$/)?.[1];
          projectItemId = (list.find((i) => i.size === sizeInText) ?? list[0])?.id ?? null;
        }
        const log = await tx.workLog.create({
          data: {
            date: day,
            employeeId,
            projectItemId,
            workType: status.toLowerCase() === "selesai" ? "Jahit" : titleCase(status),
            qty,
            rate,
            total: int(r.getCell("L").value) || qty * rate,
            notes: [text(r.getCell("H").value), text(r.getCell("M").value)].filter(Boolean).join(" · ") || null,
          },
        });
        logIds.push(log.id);
        logDates.push(day.getTime());
      }
      report.laporan_kerja = logIds.length;

      if (logIds.length) {
        const minDate = new Date(Math.min(...logDates));
        const maxDate = new Date(Math.max(...logDates));
        const logs = await tx.workLog.findMany({ where: { id: { in: logIds } } });
        const payroll = await tx.payroll.create({
          data: { code: "IMPORT-EXCEL", periodStart: minDate, periodEnd: maxDate, payDate: maxDate, status: "DIBAYAR", notes: "Laporan kerja dari Excel lama (sudah dibayar di sana)." },
        });
        const byEmp = new Map<string, { qty: number; total: number }>();
        for (const l of logs) {
          const e = byEmp.get(l.employeeId) ?? { qty: 0, total: 0 };
          e.qty += l.qty;
          e.total += l.total;
          byEmp.set(l.employeeId, e);
        }
        for (const [employeeId, e] of byEmp) {
          await tx.payrollLine.create({ data: { payrollId: payroll.id, employeeId, pieceQty: e.qty, pieceAmount: e.total, total: e.total } });
        }
        await tx.workLog.updateMany({ where: { id: { in: logIds } }, data: { payrollId: payroll.id } });
      }

      // Saldo awal kas (Arus Kas) — mulai tanggal proyek pertama
      const kas = fin.getWorksheet("Arus Kas");
      let opening = 0;
      for (const r of rows(kas, 1)) {
        if (text(r.getCell("D").value)?.toUpperCase().includes("SALDO AWAL")) opening = int(r.getCell("G").value);
      }
      const firstDate = [...projectByCode.values()].map((p) => p.entryDate).sort((a, b) => a.getTime() - b.getTime())[0];
      if (opening > 0 && s.openingCashBalance === 0) {
        await tx.setting.update({
          where: { id: 1 },
          data: { openingCashBalance: opening, ...(firstDate && { openingCashDate: new Date(Date.UTC(firstDate.getUTCFullYear(), firstDate.getUTCMonth(), 1)) }) },
        });
        report.saldo_awal_kas = opening;
      }

      // Daftar pilihan: tambahkan kain/warna/size yang belum ada
      for (const [group, values] of [
        ["KAIN", seen.fabric],
        ["WARNA", seen.color],
        ["SIZE", seen.size],
      ] as const) {
        for (const value of values) {
          await tx.lookup.upsert({ where: { group_value: { group, value } }, update: {}, create: { group, value, sortOrder: 500 } });
        }
      }

      // Lanjutkan penomoran dari data lama
      const setCounter = (key: string, value: number) =>
        tx.counter.upsert({ where: { key }, update: { value: { set: value } }, create: { key, value } });
      if (maxCst) await setCounter("CST", maxCst);
      if (maxSup) await setCounter("SUP", maxSup);
      if (prd) await setCounter("PRD", prd);
      if (seq.total) await setCounter("PROJECT", seq.total);
      for (const [key, v] of seq.month) await setCounter(key, v);

      if (dryRun) throw new DryRun();
    },
    // Ke Supabase lewat internet tiap query butuh puluhan milidetik, jadi ribuan baris bisa lebih dari 2 menit.
    { timeout: 600_000, maxWait: 15_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  ).catch((e) => {
    if (!(e instanceof DryRun)) throw e;
  });

  console.table(report);
  console.log(dryRun ? "DRY RUN: tidak ada yang disimpan." : "Import selesai.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
