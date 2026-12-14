import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { formatDate, formatDateLong, formatDay } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { WAGE_LABEL } from "@/lib/labels";
import { getSettings } from "@/lib/settings";
import { CompanyBlock } from "../../../company-header";
import { PrintToolbar } from "../../../print-toolbar";

export async function generateMetadata({ params }: PageProps<"/cetak/slip-gaji/[id]">): Promise<Metadata> {
  const { id } = await params;
  const p = await db.payroll.findUnique({ where: { id }, select: { code: true } });
  return { title: { absolute: p ? `Slip Gaji - ${p.code}` : "Slip Gaji" } };
}

/** Slip gaji semua karyawan dalam satu periode, satu halaman per karyawan. */
export default async function PrintPayslipsPage({ params, searchParams }: PageProps<"/cetak/slip-gaji/[id]">) {
  await requireRole("OWNER", "ADMIN");
  const { id } = await params;
  const { karyawan } = await searchParams;
  const [p, s] = await Promise.all([
    db.payroll.findUnique({
      where: { id },
      include: { lines: { include: { employee: true }, orderBy: { employee: { name: "asc" } } } },
    }),
    getSettings(),
  ]);
  if (!p) notFound();
  const lines = typeof karyawan === "string" ? p.lines.filter((l) => l.employeeId === karyawan) : p.lines;

  // Rincian: setelah dibayar pakai baris yang terkunci di periode ini; saat draft pakai yang belum dibayar.
  const detailWhere = (employeeId: string) =>
    p.status === "DIBAYAR" ? { payrollId: p.id, employeeId } : { payrollId: null, employeeId, date: { lte: p.periodEnd } };
  const details = await Promise.all(
    lines.map(async (l) => ({
      logs: await db.workLog.findMany({
        where: detailWhere(l.employeeId),
        orderBy: { date: "asc" },
        include: { projectItem: { select: { name: true, size: true, color: true } } },
      }),
      attendances: await db.attendance.findMany({ where: detailWhere(l.employeeId), orderBy: { date: "asc" } }),
    })),
  );

  const row = (label: string, value: number, negative = false) =>
    value ? (
      <tr>
        <td>{label}</td>
        <td className="num">{negative ? `− ${formatRupiah(value)}` : formatRupiah(value)}</td>
      </tr>
    ) : null;

  return (
    <>
      <PrintToolbar hint={p.status === "DRAFT" ? "Gaji ini masih draft — angka bisa berubah sampai ditandai dibayar." : undefined} />
      {lines.map((l, i) => (
        <div className="sheet" key={l.id} style={{ minHeight: "auto" }}>
          {p.status === "DRAFT" && <div className="stamp" style={{ color: "#6b7280", fontSize: 48 }}>DRAFT</div>}
          <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "2px solid #111", paddingBottom: 10 }}>
            <CompanyBlock s={s} compact />
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 2 }}>SLIP GAJI</div>
              <div>{p.code}</div>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", margin: "12px 0" }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{l.employee.name}</div>
              <div>
                {l.employee.code} · {l.employee.position ?? WAGE_LABEL[l.employee.wageType]}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div>
                Periode {formatDate(p.periodStart)} – {formatDate(p.periodEnd)}
              </div>
              {p.payDate && <div>Dibayar {formatDateLong(p.payDate)}</div>}
            </div>
          </div>

          {details[i].logs.length > 0 && (
            <table className="doc-table" style={{ marginBottom: 12 }}>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Pekerjaan</th>
                  <th>Item</th>
                  <th className="num">Qty</th>
                  <th className="num">Tarif</th>
                  <th className="num">Upah</th>
                </tr>
              </thead>
              <tbody>
                {details[i].logs.map((w) => (
                  <tr key={w.id}>
                    <td>{formatDay(w.date)}</td>
                    <td>{w.workType}</td>
                    <td>
                      {w.projectItem
                        ? [w.projectItem.name, w.projectItem.color, w.projectItem.size].filter(Boolean).join(" ")
                        : (w.notes ?? "–")}
                    </td>
                    <td className="num">{w.qty}</td>
                    <td className="num">{formatRupiah(w.rate)}</td>
                    <td className="num">{formatRupiah(w.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {details[i].attendances.length > 0 && (
            <p style={{ marginBottom: 12 }}>
              Kehadiran: {details[i].attendances.map((a) => `${formatDay(a.date)}${a.days !== 1 ? ` (${a.days})` : ""}${a.overtimeHours ? ` +${a.overtimeHours}j` : ""}`).join(", ")}
            </p>
          )}

          <table className="doc-table" style={{ maxWidth: 360, marginLeft: "auto" }}>
            <tbody>
              {row(`Borongan (${l.pieceQty} pcs)`, l.pieceAmount)}
              {row(`Harian (${l.days} hari × ${formatRupiah(l.employee.dailyWage)})`, l.dailyAmount)}
              {row(`Lembur (${l.overtimeHours} jam)`, l.overtimeAmount)}
              {row("Uang makan", l.mealAmount)}
              {row("Tunjangan", l.allowance)}
              {row("Potongan", l.deduction, true)}
              <tr style={{ fontWeight: 800, fontSize: 14 }}>
                <td style={{ borderTop: "2px solid #111" }}>Take home pay</td>
                <td className="num" style={{ borderTop: "2px solid #111" }}>
                  {formatRupiah(l.total)}
                </td>
              </tr>
            </tbody>
          </table>
          {l.notes && <p style={{ marginTop: 8 }}>Catatan: {l.notes}</p>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", textAlign: "center", marginTop: 28 }}>
            <div>
              Diterima,
              <div style={{ height: 56 }} />
              {l.employee.name}
            </div>
            <div>
              {s.companyName},
              <div style={{ height: 56 }} />
              {s.ownerName ?? ""}
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
