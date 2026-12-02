import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { IAuthSessionRepository } from "../interfaces/auth-session.repository.interface.js";

/**
 * Concurrent refreshes from the same client (two tabs, a mobile retry) race on
 * the same token. The loser must not log the whole family out, so a token that
 * was rotated moments ago can still mint one replacement inside this window.
 * Reuse outside the window is treated as token theft.
 */
const ROTATION_GRACE_MS = 15_000; // 15 seconds

@Injectable()
export class PrismaAuthSessionRepository implements IAuthSessionRepository {
  constructor(private readonly prisma: PrismaService) {}

  // find session by hash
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

  // Replaces the current refresh token with a new one (Token Rotation).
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
      if (consumed.count === 1) {
        await tx.authSession.create({
          data: {
            userId: input.userId,
            tokenFamilyId: input.tokenFamilyId,
            refreshTokenHash: input.nextHash,
            expiresAt: input.expiresAt,
          },
        });
        return true;
      }

      // The token was not usable. A token revoked by a concurrent rotation sets
      // lastUsedAt; logout and password reset only set revokedAt. Inside the
      // grace window we mint another successor instead of revoking the family.
      const current = await tx.authSession.findUnique({
        where: { id: input.id },
        select: {
          refreshTokenHash: true,
          revokedAt: true,
          lastUsedAt: true,
          expiresAt: true,
        },
      });
      const rotatedByPeer =
        current?.refreshTokenHash === input.currentHash &&
        current.revokedAt !== null &&
        current.lastUsedAt !== null &&
        current.expiresAt > input.now &&
        input.now.getTime() - current.revokedAt.getTime() <= ROTATION_GRACE_MS;
      if (!rotatedByPeer) return false;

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

  // Enforces the maximum number of active sessions per user by revoking older sessions.
  async enforceLimit(
    userId: string,
    maxActiveSessions: number,
    now: Date,
  ): Promise<void> {
    const stale = await this.prisma.authSession.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: "desc" },
      skip: maxActiveSessions,
      select: { id: true },
    });
    if (stale.length === 0) return;
    await this.prisma.authSession.updateMany({
      where: { id: { in: stale.map((session) => session.id) } },
      data: { revokedAt: now },
    });
  }
}
