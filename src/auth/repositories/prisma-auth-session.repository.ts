import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { IAuthSessionRepository } from "../interfaces/auth-session.repository.interface.js";

@Injectable()
export class PrismaAuthSessionRepository implements IAuthSessionRepository {
  constructor(private readonly prisma: PrismaService) {}
  find(hash: string) {
    return this.prisma.authSession.findUnique({
      where: { refreshTokenHash: hash },
      select: {
        id: true,
        userId: true,
        tokenFamilyId: true,
        expiresAt: true,
        revokedAt: true,
        user: { select: { emailVerifiedAt: true } },
      },
    });
  }
  rotate(input: {
    id: string;
    userId: string;
    tokenFamilyId: string;
    currentHash: string;
    nextHash: string;
    now: Date;
    expiresAt: Date;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const consumed = await tx.authSession.updateMany({
        where: {
          id: input.id,
          refreshTokenHash: input.currentHash,
          revokedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { revokedAt: input.now, lastUsedAt: input.now },
      });
      if (consumed.count !== 1) return false;
      await tx.authSession.create({
        data: {
          userId: input.userId,
          tokenFamilyId: input.tokenFamilyId,
          refreshTokenHash: input.nextHash,
          expiresAt: input.expiresAt,
        },
      });
      return true;
    });
  }
  async create(input: {
    userId: string;
    tokenFamilyId: string;
    refreshTokenHash: string;
    expiresAt: Date;
  }) {
    await this.prisma.authSession.create({ data: input });
  }
  async revokeByHash(hash: string, now: Date) {
    await this.prisma.authSession.updateMany({
      where: { refreshTokenHash: hash, revokedAt: null },
      data: { revokedAt: now },
    });
  }
  async revokeFamily(tokenFamilyId: string, now: Date) {
    await this.prisma.authSession.updateMany({
      where: { tokenFamilyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }
}
