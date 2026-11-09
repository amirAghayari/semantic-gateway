import {
  Controller,
  Get,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "./infrastructure/prisma/prisma.service.js";
import { RedisService } from "./infrastructure/redis/redis.service.js";

@Controller()
export class AppController {
  private readonly logger = new Logger(AppController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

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
      await this.prisma.$queryRaw`SELECT 1`;
      if (this.config.get<string>("NODE_ENV") === "production") {
        await this.redis.ping();
      }
      return { status: "ready" };
    } catch (error) {
      this.logger.error(
        "Application readiness check failed",
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException(
        "Required application dependencies are unavailable",
        { cause: error },
      );
    }
  }
}
