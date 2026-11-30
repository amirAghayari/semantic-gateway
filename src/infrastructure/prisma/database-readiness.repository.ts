import { Injectable } from "@nestjs/common";
import { PrismaService } from "./prisma.service.js";

export interface IDatabaseReadinessRepository {
  check(): Promise<void>;
}

export const DATABASE_READINESS_REPOSITORY = Symbol(
  "DATABASE_READINESS_REPOSITORY",
);

@Injectable()
export class PrismaDatabaseReadinessRepository implements IDatabaseReadinessRepository {
  constructor(private readonly prisma: PrismaService) {
  }
  async check(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}
