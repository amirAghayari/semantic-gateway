import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MembershipRole, Prisma } from "@prisma/client";
import { randomBytes, createHash } from "node:crypto";
import * as argon2 from "argon2";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ACCESS_TOKEN_TTL_SECONDS } from "./auth.constants.js";
import {
  EMAIL_SENDER,
  type EmailSender,
} from "./interfaces/email-sender.interface.js";

const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const GENERIC_VERIFICATION_MESSAGE =
  "If this email can receive verification messages, one will be sent shortly.";
const INVALID_CREDENTIALS_MESSAGE = "Email or password is incorrect";
const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$U2i1zyOSY5xb0crXEQzGcQ$yis04c81RwpL+9g8NxWow9Z98XXoYZrp4DxoZt66SnA";

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

interface AccessTokenPayload {
  sub: string;
}

@Injectable()
export class AuthService {
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
    private readonly jwt: JwtService,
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
      const lockedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM users
        WHERE id = ${record.userId}
        FOR UPDATE
      `;
      if (lockedUsers.length === 0) {
        throw new BadRequestException(
          "Verification token is invalid or expired",
        );
      }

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

    const rawToken = this.createToken();
    const tokenHash = this.hashToken(rawToken);
    const now = new Date();
    const shouldSend = await this.prisma.$transaction(async (transaction) => {
      const lockedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM users
        WHERE id = ${user.id} AND email_verified_at IS NULL
        FOR UPDATE
      `;
      if (lockedUsers.length === 0) return false;

      const recentToken = await transaction.emailVerificationToken.findFirst({
        where: {
          userId: user.id,
          createdAt: { gt: new Date(Date.now() - RESEND_COOLDOWN_MS) },
        },
        select: { id: true },
      });
      if (recentToken) return false;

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
      return true;
    });

    if (!shouldSend) {
      return { message: GENERIC_VERIFICATION_MESSAGE };
    }

    await this.sendVerificationEmail(
      email,
      user.memberships[0]?.tenant.name ?? "your workspace",
      rawToken,
    );
    return { message: GENERIC_VERIFICATION_MESSAGE };
  }

  async login(emailInput: string, password: string): Promise<AuthTokenPair> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        passwordHash: true,
        emailVerifiedAt: true,
      },
    });

    const passwordMatches = await argon2.verify(
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
      password,
    );
    if (!user || !passwordMatches) {
      throw new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE);
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException("Email verification is required");
    }

    return this.createSession(user.id);
  }

  async refresh(refreshToken: string): Promise<AuthTokenPair> {
    const currentTokenHash = this.hashToken(refreshToken);
    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: currentTokenHash },
      select: {
        id: true,
        userId: true,
        tokenFamilyId: true,
        expiresAt: true,
        revokedAt: true,
        user: { select: { emailVerifiedAt: true } },
      },
    });
    if (!session) {
      throw new UnauthorizedException("Refresh token is invalid");
    }

    const now = new Date();
    if (session.revokedAt || session.expiresAt <= now) {
      await this.revokeSessionFamily(session.tokenFamilyId, now);
      throw new UnauthorizedException("Refresh token is invalid");
    }
    if (!session.user.emailVerifiedAt) {
      await this.revokeSessionFamily(session.tokenFamilyId, now);
      throw new UnauthorizedException("Refresh token is invalid");
    }

    const nextRefreshToken = this.createToken();
    const nextTokenHash = this.hashToken(nextRefreshToken);
    const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);
    const accessToken = await this.createAccessToken(session.userId);
    const rotated = await this.prisma.$transaction(async (transaction) => {
      const consumed = await transaction.authSession.updateMany({
        where: {
          id: session.id,
          refreshTokenHash: currentTokenHash,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { revokedAt: now, lastUsedAt: now },
      });
      if (consumed.count !== 1) return false;

      await transaction.authSession.create({
        data: {
          userId: session.userId,
          tokenFamilyId: session.tokenFamilyId,
          refreshTokenHash: nextTokenHash,
          expiresAt: nextExpiresAt,
        },
      });
      return true;
    });

    if (!rotated) {
      await this.revokeSessionFamily(session.tokenFamilyId, now);
      throw new UnauthorizedException("Refresh token is invalid");
    }

    return {
      ...accessToken,
      refreshToken: nextRefreshToken,
    };
  }

  async logout(refreshToken?: string): Promise<{ message: string }> {
    if (!refreshToken) return { message: "Logged out successfully." };

    const tokenHash = this.hashToken(refreshToken);
    await this.prisma.authSession.updateMany({
      where: { refreshTokenHash: tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { message: "Logged out successfully." };
  }

  async getCurrentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        createdAt: true,
        memberships: {
          select: {
            role: true,
            tenant: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!user) throw new UnauthorizedException("User session is invalid");
    return user;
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

  private async createSession(userId: string): Promise<AuthTokenPair> {
    const refreshToken = this.createToken();
    const now = new Date();
    const accessToken = await this.createAccessToken(userId);
    await this.prisma.authSession.create({
      data: {
        userId,
        tokenFamilyId: randomBytes(16).toString("hex"),
        refreshTokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      },
    });

    return {
      ...accessToken,
      refreshToken,
    };
  }

  private async createAccessToken(
    userId: string,
  ): Promise<Pick<AuthTokenPair, "accessToken" | "expiresIn">> {
    const payload: AccessTokenPayload = { sub: userId };
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    });
    return { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
  }

  private async revokeSessionFamily(
    tokenFamilyId: string,
    revokedAt: Date,
  ): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { tokenFamilyId, revokedAt: null },
      data: { revokedAt },
    });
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
