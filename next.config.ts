import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3", "exceljs", "unpdf", "mammoth", "jszip"],
  experimental: { serverActions: { bodySizeLimit: "60mb" } },
  poweredByHeader: false,
};

export default nextConfig;
