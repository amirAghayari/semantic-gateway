import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import {
  DATA_RETENTION_REPOSITORY,
  type IDataRetentionRepository,
} from "./data-retention.repository.js";

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly cacheRetentionDays: number;
  private readonly promptRetentionDays: number;
  private readonly requestLogRetentionDays: number;

  constructor(
    @Inject(DATA_RETENTION_REPOSITORY)
    private readonly repository: IDataRetentionRepository,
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
    const startedAt = Date.now();
    const cacheCutoff = new Date(now - this.cacheRetentionDays * DAY_MS);
    const promptCutoff = new Date(now - this.promptRetentionDays * DAY_MS);
    const logCutoff = new Date(now - this.requestLogRetentionDays * DAY_MS);

    try {
      const summary = await this.repository.purge({
        cache: cacheCutoff,
        prompt: promptCutoff,
        log: logCutoff,
        now: new Date(now),
      });

      if (!summary) {
        this.logger.debug(
          { durationMs: Date.now() - startedAt },
          "Data retention cleanup skipped; another instance holds the lock",
        );
        return;
      }

      this.logger.info(
        {
          durationMs: Date.now() - startedAt,
          deletedCacheEntries: summary.caches,
          redactedCachePrompts: summary.cachePrompts,
          redactedLogPrompts: summary.logPrompts,
          deletedRequestLogs: summary.logs,
          deletedExpiredVerificationTokens: summary.expiredVerificationTokens,
          deletedExpiredPasswordResetTokens: summary.expiredPasswordResetTokens,
          deletedExpiredAuthSessions: summary.expiredAuthSessions,
        },
        "Expired data retention cleanup completed",
      );
    } catch (error) {
      this.logger.warn(
        { err: error, durationMs: Date.now() - startedAt },
        "Data retention cleanup failed",
      );
    }
  }
}
