import type { Role } from "@prisma/client";

export type NavItem = {
  label: string;
  href: string;
  /** Fase pengerjaan (PLAN.md). Item dengan fase > CURRENT_PHASE tampil sebagai "segera". */
  phase: number;
  roles?: Role[];
};

export type NavSection = { label: string; items: NavItem[] };

export const CURRENT_PHASE = 7;

const OWNER_ADMIN: Role[] = ["OWNER", "ADMIN"];
/** Keuangan (Arus Kas, OPEX, Anggaran), pengguna, dan arsip: hanya Owner. */
const OWNER_ONLY: Role[] = ["OWNER"];

export const NAV: NavSection[] = [
  { label: "Utama", items: [{ label: "Dashboard", href: "/", phase: 0 }] },
  {
    label: "Proyek",
    items: [{ label: "List Proyek", href: "/proyek", phase: 2 }],
  },
  {
    label: "Produksi",
    items: [
      { label: "Cutting", href: "/produksi/cutting", phase: 3 },
      { label: "Laporan Kerja Harian", href: "/produksi/laporan-kerja", phase: 3 },
      { label: "Absensi", href: "/produksi/absensi", phase: 3 },
      { label: "Retur & Perbaikan", href: "/produksi/retur", phase: 7 },
    ],
  },
  {
    label: "Gudang",
    items: [
      { label: "Stok Bahan Baku", href: "/gudang/stok", phase: 4 },
      { label: "Pembelian Bahan", href: "/gudang/pembelian", phase: 4, roles: OWNER_ADMIN },
    ],
  },
  {
    label: "Pengiriman & Penagihan",
    items: [
      { label: "Surat Jalan", href: "/surat-jalan", phase: 5 },
      { label: "Invoice", href: "/invoice", phase: 5, roles: OWNER_ADMIN },
      { label: "Pembayaran", href: "/pembayaran", phase: 5, roles: OWNER_ADMIN },
    ],
  },
  {
    label: "Keuangan",
    items: [
      { label: "Arus Kas", href: "/keuangan/arus-kas", phase: 6, roles: OWNER_ONLY },
      { label: "Biaya Operasional", href: "/keuangan/opex", phase: 6, roles: OWNER_ONLY },
      { label: "Anggaran", href: "/keuangan/anggaran", phase: 6, roles: OWNER_ONLY },
    ],
  },
  {
    label: "SDM",
    items: [
      { label: "Karyawan", href: "/sdm/karyawan", phase: 1, roles: OWNER_ADMIN },
      { label: "Penggajian Mingguan", href: "/sdm/gaji", phase: 6, roles: OWNER_ADMIN },
    ],
  },
  {
    label: "Master Data",
    items: [
      { label: "Pelanggan", href: "/master/pelanggan", phase: 1, roles: OWNER_ADMIN },
      { label: "Supplier", href: "/master/supplier", phase: 1, roles: OWNER_ADMIN },
      { label: "Produk", href: "/master/produk", phase: 1, roles: OWNER_ADMIN },
      { label: "Aset", href: "/master/aset", phase: 1, roles: OWNER_ADMIN },
      { label: "Daftar Pilihan", href: "/master/daftar-pilihan", phase: 0, roles: OWNER_ADMIN },
    ],
  },
  {
    label: "Pengaturan",
    items: [
      { label: "Info Perusahaan", href: "/pengaturan", phase: 0, roles: OWNER_ADMIN },
      { label: "Pengguna", href: "/pengaturan/pengguna", phase: 0, roles: OWNER_ONLY },
      { label: "Arsip Data", href: "/pengaturan/arsip", phase: 7, roles: OWNER_ONLY },
    ],
  },
];

export function navForRole(role: Role): NavSection[] {
  return NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.roles || i.roles.includes(role)) })).filter(
    (s) => s.items.length > 0,
  );
}
