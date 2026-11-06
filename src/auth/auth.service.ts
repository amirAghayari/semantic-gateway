import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MembershipRole, Prisma } from "@prisma/client";
import { randomBytes, createHash } from "node:crypto";
import * as argon2 from "argon2";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import {
  EMAIL_SENDER,
  type EmailSender,
} from "./interfaces/email-sender.interface.js";

const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const GENERIC_VERIFICATION_MESSAGE =
  "If this email can receive verification messages, one will be sent shortly.";

@Injectable()
export class AuthService {
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
    config: ConfigService,
  ) {
    this.appUrl = config.get<string>("APP_URL", "http://localhost:3000");
    try {
      const url = new URL(this.appUrl);
      const isProduction =
        config.get<string>("NODE_ENV", "development") === "production";
      if (
        (url.protocol !== "http:" && url.protocol !== "https:") ||
        url.username ||
        url.password ||
        (isProduction && url.protocol !== "https:")
      ) {
        throw new Error();
      }
    } catch {
      throw new Error(
        "APP_URL must be an absolute HTTP or HTTPS URL (HTTPS is required in production)",
      );
    }
  }

  async register(input: {
    email: string;
    password: string;
    workspaceName: string;
  }): Promise<{ message: string }> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
    });
    const rawToken = this.createToken();
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);

    try {
      const created = await this.prisma.$transaction(async (transaction) => {
        const user = await transaction.user.create({
          data: { email, passwordHash },
          select: { id: true, email: true },
        });
        const tenant = await transaction.tenant.create({
          data: { name: input.workspaceName.trim() },
          select: { id: true, name: true },
        });
        await transaction.tenantMembership.create({
          data: {
            userId: user.id,
            tenantId: tenant.id,
            role: MembershipRole.OWNER,
          },
        });
        await transaction.emailVerificationToken.create({
          data: { userId: user.id, tokenHash, expiresAt },
        });
        return { user, tenant };
      });

      await this.sendVerificationEmail(
        created.user.email,
        created.tenant.name,
        rawToken,
      );
    } catch (error) {
      if (this.isUniqueEmailViolation(error)) {
        return { message: GENERIC_VERIFICATION_MESSAGE };
      }
      throw error;
    }

    return { message: GENERIC_VERIFICATION_MESSAGE };
  }

  async verifyEmail(token: string): Promise<{ message: string }> {
    const tokenHash = this.hashToken(token);
    const now = new Date();
    const record = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true },
    });
    if (!record) {
      throw new BadRequestException("Verification token is invalid or expired");
    }

    await this.prisma.$transaction(async (transaction) => {
      const consumed = await transaction.emailVerificationToken.updateMany({
        where: {
          id: record.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) {
        throw new BadRequestException(
          "Verification token is invalid or expired",
        );
      }

      await transaction.user.update({
        where: { id: record.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
      await transaction.emailVerificationToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });
    });

    return { message: "Email verified successfully." };
  }

  async resendVerification(emailInput: string): Promise<{ message: string }> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        emailVerifiedAt: true,
        memberships: {
          select: { tenant: { select: { name: true } } },
          take: 1,
        },
      },
    });
    if (!user || user.emailVerifiedAt) {
      return { message: GENERIC_VERIFICATION_MESSAGE };
    }

    const cooldownCutoff = new Date(Date.now() - RESEND_COOLDOWN_MS);
    const recentToken = await this.prisma.emailVerificationToken.findFirst({
      where: {
        userId: user.id,
        createdAt: { gt: cooldownCutoff },
      },
      select: { id: true },
    });
    if (recentToken) {
      return { message: GENERIC_VERIFICATION_MESSAGE };
    }

    const rawToken = this.createToken();
    const tokenHash = this.hashToken(rawToken);
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      await transaction.emailVerificationToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await transaction.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(now.getTime() + VERIFICATION_TOKEN_TTL_MS),
        },
      });
    });

    await this.sendVerificationEmail(
      email,
      user.memberships[0]?.tenant.name ?? "your workspace",
      rawToken,
    );
    return { message: GENERIC_VERIFICATION_MESSAGE };
  }

  private async sendVerificationEmail(
    email: string,
    workspaceName: string,
    token: string,
  ): Promise<void> {
    const verificationUrl = new URL("/verify-email", this.appUrl);
    verificationUrl.searchParams.set("token", token);
    await this.emailSender.sendVerificationEmail({
      to: email,
      workspaceName,
      verificationUrl: verificationUrl.toString(),
    });
  }

  private createToken(): string {
    return randomBytes(32).toString("base64url");
  }

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  private isUniqueEmailViolation(error: unknown): boolean {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== "P2002"
    ) {
      return false;
    }
    const target = error.meta?.target;
    return (
      target === "email" || (Array.isArray(target) && target.includes("email"))
    );
  }
}
