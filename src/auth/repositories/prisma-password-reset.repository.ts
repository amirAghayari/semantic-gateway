import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { IPasswordResetRepository } from "../interfaces/password-reset.repository.interface.js";

@Injectable()
export class PrismaPasswordResetRepository implements IPasswordResetRepository {
  constructor(private readonly prisma: PrismaService) {}
  request(
    userId: string,
    tokenHash: string,
    now: Date,
    cooldownMs: number,
    ttlMs: number,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM users WHERE id = ${userId} AND email_verified_at IS NOT NULL FOR UPDATE`;
      if (!locked.length) return false;
      // Prevents sending multiple password reset requests within the cooldown period.
      const recent = await tx.passwordResetToken.findFirst({
        where: {
          userId,
          usedAt: null,
          createdAt: { gt: new Date(now.getTime() - cooldownMs) },
        },
        select: { id: true },
      });
      if (recent) return false;
      await tx.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.passwordResetToken.create({
        data: { userId, tokenHash, expiresAt: new Date(now.getTime() + ttlMs) },
      });
      return true;
    });
  }
  findToken(tokenHash: string) {
    return this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true },
    });
  }
  async invalidate(tokenHash: string, now: Date) {
    await this.prisma.passwordResetToken.updateMany({
      where: { tokenHash, usedAt: null },
      data: { usedAt: now },
    });
  }
  confirm(input: {
    id: string;
    userId: string;
    passwordHash: string;
    now: Date;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM users WHERE id = ${input.userId} AND email_verified_at IS NOT NULL FOR UPDATE`;
      if (!locked.length) return false;
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: input.id,
          userId: input.userId,
          usedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { usedAt: input.now },
      });
      if (consumed.count !== 1) return false;
      await tx.user.update({
        where: { id: input.userId },
        data: { passwordHash: input.passwordHash },
      });
      await tx.authSession.updateMany({
        where: { userId: input.userId, revokedAt: null },
        data: { revokedAt: input.now },
      });
      await tx.passwordResetToken.updateMany({
        where: { userId: input.userId, usedAt: null },
        data: { usedAt: input.now },
      });
      return true;
    });
  }
}
