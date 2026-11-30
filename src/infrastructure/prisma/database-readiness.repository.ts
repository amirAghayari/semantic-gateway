import { Injectable } from "@nestjs/common";
import { PrismaService } from "./prisma.service.js";

export abstract class DatabaseReadinessRepository {
  abstract check(): Promise<void>;
}

@Injectable()
export class PrismaDatabaseReadinessRepository extends DatabaseReadinessRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }
  async check(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}
