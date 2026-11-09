import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "./infrastructure/prisma/prisma.service.js";
import { RedisService } from "./infrastructure/redis/redis.service.js";

@Controller()
export class AppController {
  constructor(
    private readonly prisma: PrismaService,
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
      await this.prisma.$queryRaw`SELECT 1`;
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
