import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // exceljs (file arsip di Pengaturan › Arsip Data) memakai fitur Node.js; jangan di-bundle.
  serverExternalPackages: ["exceljs"],
};

export default nextConfig;
