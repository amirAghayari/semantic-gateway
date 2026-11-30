import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import {
  DATABASE_READINESS_REPOSITORY,
  type IDatabaseReadinessRepository,
} from "./infrastructure/prisma/database-readiness.repository.js";
import { RedisService } from "./infrastructure/redis/redis.service.js";

@Controller()
export class AppController {
  constructor(
    @Inject(DATABASE_READINESS_REPOSITORY)
    private readonly database: IDatabaseReadinessRepository,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AppController.name);
  }

  @Get("health")
  health() {
    return { status: "ok" };
  }

  @Get("health/live")
  live() {
    return { status: "ok" };
  }

  @Get("health/ready")
  async ready() {
    try {
      await this.database.check();
      if (this.config.get<string>("NODE_ENV") === "production") {
        await this.redis.ping();
      }
      return { status: "ready" };
    } catch (error) {
      this.logger.error({ err: error }, "Application readiness check failed");
      throw new ServiceUnavailableException(
        "Required application dependencies are unavailable",
        { cause: error },
      );
    }
  }
}
