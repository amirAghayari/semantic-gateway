import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(config: ConfigService) {
    const connectionString = config.get<string>("DATABASE_URL");
    if (!connectionString) {
      throw new Error("DATABASE_URL is required");
    }
    // ConfigModule has already validated these values; the pool still needs
    // explicit limits so a slow semantic-cache scan cannot exhaust PostgreSQL
    // connections or hang a request indefinitely.
    const poolMax = Number(
      config.get<string | number>("DATABASE_POOL_MAX", 10),
    );
    const connectionTimeoutMillis = Number(
      config.get<string | number>("DATABASE_CONNECTION_TIMEOUT_MS", 5_000),
    );
    const statementTimeoutMs = Number(
      config.get<string | number>("DATABASE_STATEMENT_TIMEOUT_MS", 15_000),
    );

    super({
      adapter: new PrismaPg({
        connectionString,
        max: poolMax,
        connectionTimeoutMillis,
        statement_timeout: statementTimeoutMs,
        query_timeout: statementTimeoutMs,
      }),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
