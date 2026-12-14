import "server-only";
import { type Prisma, PrismaClient } from "@prisma/client";

// Satu instance saja, juga saat hot reload di development.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

/** Client biasa atau client transaksi, untuk fungsi yang dipakai di dalam maupun di luar transaksi. */
export type DbClient = PrismaClient | Prisma.TransactionClient;
