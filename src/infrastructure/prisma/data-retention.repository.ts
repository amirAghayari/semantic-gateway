import { Injectable } from "@nestjs/common";
import { PrismaService } from "./prisma.service.js";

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
  constructor(private readonly prisma: PrismaService) {
  }

  purge(cutoffs: RetentionCutoffs): Promise<RetentionSummary | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtext(current_database()), 424242) AS locked
      `;
        if (!lock?.locked) return null;
        const caches = await tx.semanticCache.deleteMany({
          where: { createdAt: { lt: cutoffs.cache } },
        });
        const cachePrompts = await tx.semanticCache.updateMany({
          where: { createdAt: { lt: cutoffs.prompt }, prompt: { not: null } },
          data: { prompt: null },
        });
        const logPrompts = await tx.requestLog.updateMany({
          where: { createdAt: { lt: cutoffs.prompt }, prompt: { not: null } },
          data: { prompt: null },
        });
        const logs = await tx.requestLog.deleteMany({
          where: { createdAt: { lt: cutoffs.log } },
        });
        const expiredVerificationTokens =
          await tx.emailVerificationToken.deleteMany({
            where: { expiresAt: { lt: cutoffs.now } },
          });
        const expiredPasswordResetTokens =
          await tx.passwordResetToken.deleteMany({
            where: { expiresAt: { lt: cutoffs.now } },
          });
        const expiredAuthSessions = await tx.authSession.deleteMany({
          where: { expiresAt: { lt: cutoffs.now } },
        });
        return {
          caches: caches.count,
          cachePrompts: cachePrompts.count,
          logPrompts: logPrompts.count,
          logs: logs.count,
          expiredVerificationTokens: expiredVerificationTokens.count,
          expiredPasswordResetTokens: expiredPasswordResetTokens.count,
          expiredAuthSessions: expiredAuthSessions.count,
        };
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }
}
