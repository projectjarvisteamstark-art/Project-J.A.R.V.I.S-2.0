import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

// Netlify's serverless runtime can use the Supabase pooler URL when set.
// DIRECT_URL is a safe fallback for builds/environments where DATABASE_URL
// has not yet been configured; prefer the transaction-pooler DATABASE_URL
// for production serverless traffic.
const datasourceUrl = process.env.DATABASE_URL || process.env.DIRECT_URL;

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : {}),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
