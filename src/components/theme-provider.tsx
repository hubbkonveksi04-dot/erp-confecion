"use client";

import { usePathname } from "next/navigation";
import { ThemeProvider as NextThemesProvider } from "next-themes";

/**
 * Mode terang/gelap (class `dark` di <html>), disimpan di localStorage per perangkat.
 * Halaman cetak (/cetak/...) selalu terang supaya PDF invoice, surat jalan, dan slip gaji tidak ikut gelap.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="light"
      enableSystem
      disableTransitionOnChange
      forcedTheme={pathname.startsWith("/cetak") ? "light" : undefined}
    >
      {children}
    </NextThemesProvider>
  );
}
