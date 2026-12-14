import "server-only";
import ExcelJS from "exceljs";
import { BULAN } from "./dates";
import { type Cell, type PurgeSet, TABLE_KEYS, TABLE_LABEL } from "./purge";

const DATE_FORMAT = "dd/mm/yyyy";
const INT_FORMAT = "#,##0";
const DECIMAL_FORMAT = "#,##0.###";

/** Tulis satu tabel mulai dari baris berikutnya di sheet; baris pertama (judul kolom) ditebalkan. */
function writeTable(ws: ExcelJS.Worksheet, columns: string[], rows: Cell[][]) {
  ws.addRow(columns).font = { bold: true };
  for (const values of rows) {
    const row = ws.addRow(values);
    values.forEach((v, i) => {
      if (v instanceof Date) row.getCell(i + 1).numFmt = DATE_FORMAT;
      else if (typeof v === "number") row.getCell(i + 1).numFmt = Number.isInteger(v) ? INT_FORMAT : DECIMAL_FORMAT;
    });
  }
}

/** Lebar kolom mengikuti isi (dibatasi), supaya file enak dibaca tanpa diatur ulang. */
function fitColumns(ws: ExcelJS.Worksheet, columns: string[], rows: Cell[][]) {
  columns.forEach((title, i) => {
    let width = title.length;
    for (const r of rows.slice(0, 200)) {
      const v = r[i];
      const len = v instanceof Date ? 10 : v == null ? 0 : String(v).length;
      if (len > width) width = len;
    }
    ws.getColumn(i + 1).width = Math.min(Math.max(width + 2, 10), 48);
  });
}

/**
 * File arsip (.xlsx) dari data yang akan dihapus permanen: sheet Ringkasan, lalu satu sheet per jenis data.
 * Isinya persis `set` yang sama dengan yang dipakai untuk menghapus.
 */
export async function renderWorkbook(set: PurgeSet, meta: { company: string; by: string; at: Date }): Promise<Uint8Array<ArrayBuffer>> {
  const wb = new ExcelJS.Workbook();
  wb.creator = meta.company;
  wb.created = meta.at;

  const ws = wb.addWorksheet("Ringkasan");
  const heading = (text: string) => {
    ws.addRow([]);
    ws.addRow([text]).font = { bold: true, size: 12 };
  };
  ws.addRow([`Arsip data ${meta.company}`]).font = { bold: true, size: 14 };
  const until = ws.addRow(["Data sampai dengan", set.cutoff]);
  until.getCell(2).numFmt = DATE_FORMAT;
  until.getCell(2).alignment = { horizontal: "left" };
  ws.addRow(["Dibuat", meta.at.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "long", timeStyle: "short" })]);
  ws.addRow(["Oleh", meta.by]);
  ws.addRow(["Catatan", "File ini satu-satunya salinan data yang dihapus dari aplikasi. Simpan di tempat aman."]);

  heading("Jumlah baris per jenis data");
  writeTable(ws, ["Jenis data (nama sheet)", "Jumlah baris"], [...TABLE_KEYS.map((k): Cell[] => [TABLE_LABEL[k], set.counts[k]]), ["Total", set.total]]);

  heading("Saldo yang dibawa ke data yang tersisa");
  writeTable(ws, ["Keterangan", "Nilai"], [
    ["Kas: selisih pemasukan − pengeluaran yang dihapus (Rp)", set.carry.cash],
    ["Laporan kerja yang dilepas dari proyek (gajinya belum ikut dihapus)", set.detachedLogs],
  ]);
  if (set.carry.stock.length) {
    ws.addRow([]);
    writeTable(ws, ["Stok bahan yang dibawa", "Jumlah", "Satuan"], set.carry.stock.map((s) => [s.name, s.qty, s.unit]));
  }
  if (set.carry.revenue.length) {
    ws.addRow([]);
    writeTable(ws, ["Omzet pelanggan yang dibawa", "Omzet (Rp)"], set.carry.revenue.map((r) => [r.name, r.amount]));
  }

  heading("Ringkasan per bulan (hanya dari data yang dihapus)");
  writeTable(
    ws,
    ["Bulan", "Omset proyek", "HPP proyek", "Biaya operasional", "Kas masuk", "Kas keluar"],
    set.monthly.map((m) => [`${BULAN[m.month - 1]} ${m.year}`, m.omset, m.hpp, m.opex, m.cashIn, m.cashOut]),
  );

  if (set.held.length) {
    heading("Proyek arsip yang ditahan (tidak ikut dihapus)");
    writeTable(ws, ["Project ID", "Pelanggan", "Alasan"], set.held.map((h) => [h.code, h.customer, h.reason]));
  }
  ws.getColumn(1).width = 62;
  for (const i of [2, 3, 4, 5, 6]) ws.getColumn(i).width = 20;

  for (const sheet of set.sheets) {
    const s = wb.addWorksheet(sheet.name);
    writeTable(s, sheet.columns, sheet.rows);
    fitColumns(s, sheet.columns, sheet.rows);
    s.views = [{ state: "frozen", ySplit: 1 }];
  }

  return new Uint8Array(await wb.xlsx.writeBuffer());
}
