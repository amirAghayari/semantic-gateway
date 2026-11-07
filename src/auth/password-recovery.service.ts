import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes } from "node:crypto";
import * as argon2 from "argon2";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { USER_REPOSITORY, type IUserRepository } from "./interfaces/user.repository.interface.js";
import { getAppUrl } from "./get-app-url.js";
import {
  EMAIL_SENDER,
  type EmailSender,
} from "./interfaces/email-sender.interface.js";

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const REQUEST_COOLDOWN_MS = 60 * 1000;
const GENERIC_RESET_MESSAGE =
  "If an account exists for this email, password reset instructions will be sent.";

@Injectable()
export class PasswordRecoveryService {
  private readonly appUrl: string;

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: IUserRepository,
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
    config: ConfigService,
  ) {
    this.appUrl = getAppUrl(config);
  }

  async requestReset(emailInput: string): Promise<{ message: string }> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.users.findResetTarget(email);
    if (!user || !user.emailVerifiedAt) {
      return { message: GENERIC_RESET_MESSAGE };
    }

    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = this.hashToken(rawToken);
    const now = new Date();
    const shouldSend = await this.prisma.$transaction(async (transaction) => {
      const lockedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM users
        WHERE id = ${user.id} AND email_verified_at IS NOT NULL
        FOR UPDATE
      `;
      if (lockedUsers.length === 0) return false;

      const recentToken = await transaction.passwordResetToken.findFirst({
        where: {
          userId: user.id,
          usedAt: null,
          createdAt: { gt: new Date(now.getTime() - REQUEST_COOLDOWN_MS) },
        },
        select: { id: true },
      });
      if (recentToken) return false;

      await transaction.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await transaction.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS),
        },
      });
      return true;
    });

    if (!shouldSend) return { message: GENERIC_RESET_MESSAGE };

    const resetUrl = new URL("/reset-password", this.appUrl);
    resetUrl.searchParams.set("token", rawToken);
    try {
      await this.emailSender.sendPasswordResetEmail({
        to: email,
        resetUrl: resetUrl.toString(),
      });
    } catch (error) {
      await this.prisma.passwordResetToken.updateMany({
        where: { tokenHash, usedAt: null },
        data: { usedAt: new Date() },
      });
      throw error;
    }

    return { message: GENERIC_RESET_MESSAGE };
  }

  async confirmReset(
    token: string,
    newPassword: string,
  ): Promise<{ message: string }> {
    const tokenHash = this.hashToken(token);
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true },
    });
    if (!record) {
      throw new BadRequestException(
        "Password reset token is invalid or expired",
      );
    }

    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      const lockedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM users
        WHERE id = ${record.userId} AND email_verified_at IS NOT NULL
        FOR UPDATE
      `;
      if (lockedUsers.length === 0) {
        throw new BadRequestException(
          "Password reset token is invalid or expired",
        );
      }

      const consumed = await transaction.passwordResetToken.updateMany({
        where: {
          id: record.id,
          userId: record.userId,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) {
        throw new BadRequestException(
          "Password reset token is invalid or expired",
        );
      }

      await transaction.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      });
      await transaction.authSession.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await transaction.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });
    });

    return { message: "Password reset successfully. Please sign in again." };
  }

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
}
