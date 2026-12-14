import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MonthFilter, SelectFilter } from "@/components/filters";
import { PageHeader } from "@/components/page-header";
import { PurgedNotice } from "@/components/purged-notice";
import { EmptyRow, Stat } from "@/components/stat";
import { ProjectStatusBadge } from "@/components/status-badge";
import {
  LABOR_IN_HPP_CATEGORY,
  accrualMonth,
  cashMonth,
  lowStock,
  productionOverview,
  receivables,
  topCustomers,
  topProducts,
} from "@/lib/dashboard";
import { requireUser } from "@/lib/dal";
import { BULAN, daysBetween, formatDate, readMonthParams } from "@/lib/dates";
import { formatRupiah } from "@/lib/format";
import { customerOptions } from "@/lib/options";
import { STOCK_STATUS_LABEL } from "@/lib/stock";

/** Selisih terhadap bulan lalu, untuk keterangan stat tile. */
function delta(now: number, prev: number) {
  if (!prev) return now ? "bulan lalu 0" : undefined;
  const pct = Math.round(((now - prev) / Math.abs(prev)) * 100);
  return `${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct)}% vs bulan lalu`;
}

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  const user = await requireUser();
  const sp = await searchParams;
  const { month, year } = readMonthParams(sp);
  const customerId = typeof sp.pelanggan === "string" ? sp.pelanggan : "";
  const basis = sp.basis === "kas" ? "kas" : "accrual";
  // Angka keuangan (omset, laba, kas, piutang) hanya untuk Owner.
  const canSeeMoney = user.role === "OWNER";
  const prevMonth = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };

  const [customers, production, stock] = await Promise.all([customerOptions(), productionOverview(customerId || undefined), lowStock()]);

  const money = canSeeMoney
    ? await Promise.all([
        accrualMonth(year, month, customerId || undefined),
        accrualMonth(prevMonth.year, prevMonth.month, customerId || undefined),
        cashMonth(year, month, customerId || undefined),
        receivables(customerId || undefined),
        // Tren 6 bulan (accrual)
        Promise.all(
          Array.from({ length: 6 }, (_, i) => {
            const d = new Date(Date.UTC(year, month - 1 - (5 - i), 1));
            return accrualMonth(d.getUTCFullYear(), d.getUTCMonth() + 1, customerId || undefined).then((m) => ({
              label: `${BULAN[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`,
              ...m,
            }));
          }),
        ),
      ])
    : null;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`${BULAN[month - 1]} ${year}${customerId ? ` · ${customers.find((c) => c.value === customerId)?.label ?? ""}` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <MonthFilter month={month} year={year} />
            <SelectFilter param="pelanggan" value={customerId} options={customers} emptyOption="Semua brand" label="Filter brand" className="w-44" />
            {canSeeMoney && (
              <SelectFilter
                param="basis"
                value={basis === "kas" ? "kas" : ""}
                options={[{ value: "kas", label: "Cash basis" }]}
                emptyOption="Accrual basis"
                label="Metode pencatatan"
                className="w-40"
              />
            )}
          </div>
        }
      />
      {/* Tren menampilkan 6 bulan ke belakang, jadi peringatan mengacu ke bulan paling awal (month − 5). */}
      <PurgedNotice year={year} month={month - 5} />

      {sp.akses === "ditolak" && (
        <Alert variant="destructive" className="mb-6">
          <AlertDescription>Anda tidak punya akses ke halaman tersebut.</AlertDescription>
        </Alert>
      )}

      {money && (
        <>
          {basis === "accrual" ? (
            <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label="💰 Total omset" value={formatRupiah(money[0].omset)} hint={delta(money[0].omset, money[1].omset)} />
              <Stat label="💸 Total HPP" value={formatRupiah(money[0].hpp)} hint={`${money[0].projects.length} proyek masuk`} />
              <Stat label="📈 Laba kotor" value={formatRupiah(money[0].grossProfit)} hint={delta(money[0].grossProfit, money[1].grossProfit)} />
              <Stat label="🧾 OPEX" value={customerId ? "–" : formatRupiah(money[0].opex)} hint={customerId ? "tidak per brand" : `tanpa ${LABOR_IN_HPP_CATEGORY} (sudah di HPP)`} />
              <Stat
                label="🏆 Laba bersih"
                value={customerId ? "–" : formatRupiah(money[0].netProfit)}
                tone={customerId ? undefined : money[0].netProfit >= 0 ? "positive" : "negative"}
                hint={customerId ? "pilih Semua brand" : money[0].netProfit >= 0 ? "✅ profit positif" : "⚠️ rugi"}
              />
            </div>
          ) : (
            <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
              <Stat label="💰 Uang masuk" value={formatRupiah(money[2].cashIn)} />
              <Stat label="💸 Uang keluar" value={formatRupiah(money[2].cashOut)} hint={customerId ? "seluruh perusahaan" : "OPEX + gaji + pembelian"} />
              <Stat label="Arus kas bersih" value={formatRupiah(money[2].net)} tone={money[2].net >= 0 ? "positive" : "negative"} />
            </div>
          )}
          <p className="mb-6 text-xs text-muted-foreground">
            {basis === "accrual"
              ? "Accrual basis: omset & HPP diakui pada bulan proyek masuk."
              : "Cash basis: berdasarkan tanggal uang benar-benar masuk/keluar."}
          </p>
        </>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="🚀 Proyek berjalan" value={production.count} hint={`${production.qty} pcs order`} />
        <Stat label="🧵 Sudah diproduksi" value={`${production.produced} pcs`} hint={production.qty ? `${Math.round((production.produced / production.qty) * 100)}% dari order berjalan` : undefined} />
        {money ? (
          <Stat
            label="🧾 Piutang"
            value={formatRupiah(money[3].total)}
            hint={`${money[3].count} invoice belum lunas${money[3].overdue.length ? ` · ${money[3].overdue.length} lewat jatuh tempo` : ""}`}
            tone={money[3].overdue.length ? "negative" : undefined}
          />
        ) : (
          <Stat label="🚚 Sudah dikirim" value={`${production.shipped} pcs`} />
        )}
        <Stat label="📦 Stok perlu restock" value={stock.length} tone={stock.length ? "negative" : undefined} hint="menipis atau habis" />
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card className="gap-0 py-0">
          <CardHeader className="py-4">
            <CardTitle className="text-base">⏰ Deadline 7 hari ke depan</CardTitle>
            <CardDescription>Proyek berjalan yang deadline-nya dekat atau sudah lewat.</CardDescription>
          </CardHeader>
          <Table>
            <TableBody>
              {production.deadlines.length === 0 && <EmptyRow colSpan={4}>Tidak ada deadline dekat.</EmptyRow>}
              {production.deadlines.map(({ project: p, summary: s }) => {
                const days = daysBetween(production.now, p.deadline!);
                return (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link href={`/proyek/${p.id}`} className="font-mono text-xs text-primary hover:underline">
                        {p.code.split("/")[0]}
                      </Link>
                      <div className="text-xs text-muted-foreground">{p.customer.name}</div>
                    </TableCell>
                    <TableCell className="text-sm">
                      {s.produced}/{s.qty} pcs
                    </TableCell>
                    <TableCell>
                      <ProjectStatusBadge status={p.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge variant={days < 0 ? "destructive" : "outline"}>
                        {days < 0 ? `lewat ${-days} hari` : days === 0 ? "hari ini" : `${days} hari lagi`}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="py-4">
            <CardTitle className="text-base">📦 Stok bahan perlu restock</CardTitle>
          </CardHeader>
          <Table>
            <TableBody>
              {stock.length === 0 && <EmptyRow colSpan={3}>Semua stok aman.</EmptyRow>}
              {stock.slice(0, 6).map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-medium">{m.name}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {m.stock} / min {m.minStock} {m.unit}
                  </TableCell>
                  <TableCell className="text-right">
                    <Badge variant={m.status === "HABIS" ? "destructive" : "default"}>{STOCK_STATUS_LABEL[m.status]}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>

      {money && (
        <>
          <div className="mb-6 grid gap-6 lg:grid-cols-2">
            <Card className="gap-0 py-0">
              <CardHeader className="py-4">
                <CardTitle className="text-base">🏆 Produk terlaris bulan ini</CardTitle>
              </CardHeader>
              <Table>
                <TableBody>
                  {topProducts(money[0].projects).length === 0 && <EmptyRow colSpan={2}>Belum ada proyek masuk bulan ini.</EmptyRow>}
                  {topProducts(money[0].projects).map(([name, qty]) => (
                    <TableRow key={name}>
                      <TableCell className="font-medium">{name}</TableCell>
                      <TableCell className="text-right tabular-nums">{qty} pcs</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
            <Card className="gap-0 py-0">
              <CardHeader className="py-4">
                <CardTitle className="text-base">👥 Omset per brand bulan ini</CardTitle>
              </CardHeader>
              <Table>
                <TableBody>
                  {topCustomers(money[0].projects).length === 0 && <EmptyRow colSpan={3}>Belum ada proyek masuk bulan ini.</EmptyRow>}
                  {topCustomers(money[0].projects).map((c) => (
                    <TableRow key={c.name}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.qty} pcs</TableCell>
                      <TableCell className="text-right tabular-nums">{formatRupiah(c.omset)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>

          <Card className="mb-6 gap-0 py-0">
            <CardHeader className="py-4">
              <CardTitle className="text-base">Tren 6 bulan (accrual)</CardTitle>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bulan</TableHead>
                  <TableHead className="text-right">Proyek</TableHead>
                  <TableHead className="text-right">Omset</TableHead>
                  <TableHead className="text-right">HPP</TableHead>
                  <TableHead className="text-right">Laba kotor</TableHead>
                  {!customerId && <TableHead className="text-right">OPEX</TableHead>}
                  {!customerId && <TableHead className="text-right">Laba bersih</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {money[4].map((m) => (
                  <TableRow key={m.label}>
                    <TableCell className="font-medium">{m.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.projects.length}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(m.omset)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(m.hpp)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupiah(m.grossProfit)}</TableCell>
                    {!customerId && <TableCell className="text-right tabular-nums">{formatRupiah(m.opex)}</TableCell>}
                    {!customerId && (
                      <TableCell className={`text-right tabular-nums ${m.netProfit < 0 ? "text-destructive" : ""}`}>{formatRupiah(m.netProfit)}</TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          {money[3].overdue.length > 0 && (
            <Card className="gap-0 py-0">
              <CardHeader className="py-4">
                <CardTitle className="text-base">⚠️ Invoice lewat jatuh tempo</CardTitle>
              </CardHeader>
              <Table>
                <TableBody>
                  {money[3].overdue.map(({ inv, t }) => (
                    <TableRow key={inv.id}>
                      <TableCell>
                        <Link href={`/invoice/${inv.id}`} className="font-mono text-xs text-primary hover:underline">
                          {inv.code}
                        </Link>
                      </TableCell>
                      <TableCell>{inv.customer.name}</TableCell>
                      <TableCell>jatuh tempo {formatDate(inv.dueDate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatRupiah(t.remaining)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
        </>
      )}
    </>
  );
}
