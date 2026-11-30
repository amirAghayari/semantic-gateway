import { Injectable } from "@nestjs/common";
import { PrismaService } from "./prisma.service.js";

const RETENTION_BATCH_SIZE = 500;

export interface RetentionCutoffs {
  cache: Date;
  prompt: Date;
  log: Date;
  now: Date;
}

export interface RetentionSummary {
  caches: number;
  cachePrompts: number;
  logPrompts: number;
  logs: number;
  expiredVerificationTokens: number;
  expiredPasswordResetTokens: number;
  expiredAuthSessions: number;
}

export interface IDataRetentionRepository {
  purge(cutoffs: RetentionCutoffs): Promise<RetentionSummary | null>;
}

export const DATA_RETENTION_REPOSITORY = Symbol("DATA_RETENTION_REPOSITORY");

@Injectable()
export class PrismaDataRetentionRepository implements IDataRetentionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async purge(cutoffs: RetentionCutoffs): Promise<RetentionSummary | null> {
    const summary: RetentionSummary = {
      caches: 0,
      cachePrompts: 0,
      logPrompts: 0,
      logs: 0,
      expiredVerificationTokens: 0,
      expiredPasswordResetTokens: 0,
      expiredAuthSessions: 0,
    };

    const operations = [
      () =>
        this.batchDelete("semanticCache", { createdAt: { lt: cutoffs.cache } }),
      () =>
        this.batchUpdate("semanticCache", {
          createdAt: { lt: cutoffs.prompt },
          prompt: { not: null },
        }),
      () =>
        this.batchUpdate("requestLog", {
          createdAt: { lt: cutoffs.prompt },
          prompt: { not: null },
        }),
      () => this.batchDelete("requestLog", { createdAt: { lt: cutoffs.log } }),
      () =>
        this.batchDelete("emailVerificationToken", {
          expiresAt: { lt: cutoffs.now },
        }),
      () =>
        this.batchDelete("passwordResetToken", {
          expiresAt: { lt: cutoffs.now },
        }),
      () => this.batchDelete("authSession", { expiresAt: { lt: cutoffs.now } }),
    ];
    const keys = Object.keys(summary) as Array<keyof RetentionSummary>;

    for (const [index, operation] of operations.entries()) {
      const count = await operation();
      if (count === null) return null;
      summary[keys[index]!] = count;
    }
    return summary;
  }

  private async batchDelete(
    model:
      | "semanticCache"
      | "requestLog"
      | "emailVerificationToken"
      | "passwordResetToken"
      | "authSession",
    where: Record<string, unknown>,
  ): Promise<number | null> {
    let total = 0;
    while (true) {
      const count = await this.runBatch(async (tx) => {
        const delegate = tx[model] as unknown as {
          findMany(args: unknown): Promise<Array<{ id: string }>>;
          deleteMany(args: unknown): Promise<{ count: number }>;
        };
        const rows = await delegate.findMany({
          where,
          select: { id: true },
          orderBy: { id: "asc" },
          take: RETENTION_BATCH_SIZE,
        });
        if (!rows.length) return 0;
        return (
          await delegate.deleteMany({
            where: { id: { in: rows.map(({ id }) => id) } },
          })
        ).count;
      });
      if (count === null) return null;
      total += count;
      if (count < RETENTION_BATCH_SIZE) return total;
    }
  }

  private async batchUpdate(
    model: "semanticCache" | "requestLog",
    where: Record<string, unknown>,
  ): Promise<number | null> {
    let total = 0;
    while (true) {
      const count = await this.runBatch(async (tx) => {
        const delegate = tx[model] as unknown as {
          findMany(args: unknown): Promise<Array<{ id: string }>>;
          updateMany(args: unknown): Promise<{ count: number }>;
        };
        const rows = await delegate.findMany({
          where,
          select: { id: true },
          orderBy: { id: "asc" },
          take: RETENTION_BATCH_SIZE,
        });
        if (!rows.length) return 0;
        return (
          await delegate.updateMany({
            where: { id: { in: rows.map(({ id }) => id) } },
            data: { prompt: null },
          })
        ).count;
      });
      if (count === null) return null;
      total += count;
      if (count < RETENTION_BATCH_SIZE) return total;
    }
  }

  private runBatch<T>(
    operation: (tx: PrismaService) => Promise<T>,
  ): Promise<T | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtext(current_database()), 424242) AS locked
      `;
        if (!lock?.locked) return null;
        return operation(tx as unknown as PrismaService);
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
  }
}
