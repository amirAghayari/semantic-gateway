import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "./prisma.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly cacheRetentionDays: number;
  private readonly promptRetentionDays: number;
  private readonly requestLogRetentionDays: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(DataRetentionService.name);
    this.cacheRetentionDays = this.readDays(config, "CACHE_RETENTION_DAYS", 30);
    this.promptRetentionDays = this.readDays(
      config,
      "PROMPT_RETENTION_DAYS",
      7,
    );
    this.requestLogRetentionDays = this.readDays(
      config,
      "REQUEST_LOG_RETENTION_DAYS",
      90,
    );
  }

  onModuleInit(): void {
    void this.purgeExpiredData();
    this.timer = setInterval(() => void this.purgeExpiredData(), DAY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private readDays(
    config: ConfigService,
    key: string,
    fallback: number,
  ): number {
    const value = Number(config.get<string | number>(key, fallback));
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`${key} must be a positive whole number of days`);
    }
    return value;
  }

  private async purgeExpiredData(): Promise<void> {
    const now = Date.now();
    const cacheCutoff = new Date(now - this.cacheRetentionDays * DAY_MS);
    const promptCutoff = new Date(now - this.promptRetentionDays * DAY_MS);
    const logCutoff = new Date(now - this.requestLogRetentionDays * DAY_MS);

    try {
      const summary = await this.prisma.$transaction(
        async (tx) => {
          // Only one application instance should run cleanup at a time.
          const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
            SELECT pg_try_advisory_xact_lock(
              hashtext(current_database()),
              424242
            ) AS locked
          `;
          if (!lock?.locked) return null;

          const caches = await tx.semanticCache.deleteMany({
            where: { createdAt: { lt: cacheCutoff } },
          });
          const cachePrompts = await tx.semanticCache.updateMany({
            where: { createdAt: { lt: promptCutoff }, prompt: { not: null } },
            data: { prompt: null },
          });
          const logPrompts = await tx.requestLog.updateMany({
            where: { createdAt: { lt: promptCutoff }, prompt: { not: null } },
            data: { prompt: null },
          });
          const logs = await tx.requestLog.deleteMany({
            where: { createdAt: { lt: logCutoff } },
          });
          const expiredVerificationTokens =
            await tx.emailVerificationToken.deleteMany({
              where: { expiresAt: { lt: new Date(now) } },
            });
          const expiredPasswordResetTokens =
            await tx.passwordResetToken.deleteMany({
              where: { expiresAt: { lt: new Date(now) } },
            });
          const expiredAuthSessions = await tx.authSession.deleteMany({
            where: { expiresAt: { lt: new Date(now) } },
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

      if (!summary) {
        this.logger.debug(
          "Data retention cleanup skipped; another instance holds the lock",
        );
        return;
      }

      if (Object.values(summary).some((count) => count > 0)) {
        this.logger.info(
          {
            deletedCacheEntries: summary.caches,
            redactedCachePrompts: summary.cachePrompts,
            redactedLogPrompts: summary.logPrompts,
            deletedRequestLogs: summary.logs,
            deletedExpiredVerificationTokens: summary.expiredVerificationTokens,
            deletedExpiredPasswordResetTokens:
              summary.expiredPasswordResetTokens,
            deletedExpiredAuthSessions: summary.expiredAuthSessions,
          },
          "Expired data retention cleanup completed",
        );
      }
    } catch (error) {
      this.logger.warn({ err: error }, "Data retention cleanup failed");
    }
  }
}
