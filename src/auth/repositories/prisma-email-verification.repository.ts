import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { IEmailVerificationRepository } from "../interfaces/email-verification.repository.interface.js";

@Injectable()
export class PrismaEmailVerificationRepository implements IEmailVerificationRepository {
  constructor(private readonly prisma: PrismaService) {}
  async invalidate(tokenHash: string, now: Date) {
    await this.prisma.emailVerificationToken.updateMany({
      where: { tokenHash, usedAt: null },
      data: { usedAt: now },
    });
  }
  findToken(tokenHash: string) {
    return this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true },
    });
  }
  verifyToken(id: string, userId: string, now: Date) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      if (!locked.length) return false;
      const consumed = await tx.emailVerificationToken.updateMany({
        where: { id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) return false;
      const verified = await tx.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
      if (verified.count !== 1) return false;
      await tx.emailVerificationToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });
      return true;
    });
  }
  createResendToken(
    userId: string,
    tokenHash: string,
    now: Date,
    cooldownMs: number,
    ttlMs: number,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM users WHERE id = ${userId} AND email_verified_at IS NULL FOR UPDATE`;
      if (!locked.length) return false;
      // Prevents sending multiple reset token requests within the cooldown period.
      const recent = await tx.emailVerificationToken.findFirst({
        where: {
          userId,
          usedAt: null,
          createdAt: { gt: new Date(now.getTime() - cooldownMs) },
        },
        select: { id: true },
      });
      if (recent) return false;
      await tx.emailVerificationToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.emailVerificationToken.create({
        data: { userId, tokenHash, expiresAt: new Date(now.getTime() + ttlMs) },
      });
      return true;
    });
  }
}
