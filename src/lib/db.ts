import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

// Reuse one Prisma client across hot reloads and warm serverless invocations.
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
