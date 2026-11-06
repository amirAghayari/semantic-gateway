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
      const [
        caches,
        cachePrompts,
        logPrompts,
        logs,
        expiredVerificationTokens,
        expiredPasswordResetTokens,
        expiredAuthSessions,
      ] = await this.prisma.$transaction([
        this.prisma.semanticCache.deleteMany({
          where: { createdAt: { lt: cacheCutoff } },
        }),
        this.prisma.semanticCache.updateMany({
          where: { createdAt: { lt: promptCutoff }, prompt: { not: null } },
          data: { prompt: null },
        }),
        this.prisma.requestLog.updateMany({
          where: { createdAt: { lt: promptCutoff }, prompt: { not: null } },
          data: { prompt: null },
        }),
        this.prisma.requestLog.deleteMany({
          where: { createdAt: { lt: logCutoff } },
        }),
        this.prisma.emailVerificationToken.deleteMany({
          where: { expiresAt: { lt: new Date(now) } },
        }),
        this.prisma.passwordResetToken.deleteMany({
          where: { expiresAt: { lt: new Date(now) } },
        }),
        this.prisma.authSession.deleteMany({
          where: { expiresAt: { lt: new Date(now) } },
        }),
      ]);

      if (
        caches.count ||
        cachePrompts.count ||
        logPrompts.count ||
        logs.count ||
        expiredVerificationTokens.count ||
        expiredPasswordResetTokens.count ||
        expiredAuthSessions.count
      ) {
        this.logger.info(
          {
            deletedCacheEntries: caches.count,
            redactedCachePrompts: cachePrompts.count,
            redactedLogPrompts: logPrompts.count,
            deletedRequestLogs: logs.count,
            deletedExpiredVerificationTokens: expiredVerificationTokens.count,
            deletedExpiredPasswordResetTokens: expiredPasswordResetTokens.count,
            deletedExpiredAuthSessions: expiredAuthSessions.count,
          },
          "Expired data retention cleanup completed",
        );
      }
    } catch (error) {
      this.logger.warn({ err: error }, "Data retention cleanup failed");
    }
  }
}
