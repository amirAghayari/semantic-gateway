import {
  BadRequestException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import {
  USER_REPOSITORY,
  type IUserRepository,
} from "../interfaces/user.repository.interface.js";
import {
  EMAIL_VERIFICATION_REPOSITORY,
  type IEmailVerificationRepository,
} from "../interfaces/email-verification.repository.interface.js";
import {
  AUTH_SESSION_REPOSITORY,
  type IAuthSessionRepository,
} from "../interfaces/auth-session.repository.interface.js";
import { ACCESS_TOKEN_TTL_SECONDS } from "../auth.constants.js";
import { getApiPublicUrl, getFrontendUrl } from "../get-app-url.js";
import { PasswordService } from "./password.service.js";
import { TokenService } from "./token.service.js";
import {
  EMAIL_SENDER,
  type EmailSender,
} from "../interfaces/email-sender.interface.js";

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
  private readonly apiPublicUrl: string;
  private readonly frontendUrl: string | null;
  private readonly maxActiveSessions: number;

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: IUserRepository,
    @Inject(EMAIL_VERIFICATION_REPOSITORY)
    private readonly verification: IEmailVerificationRepository,
    @Inject(AUTH_SESSION_REPOSITORY)
    private readonly sessions: IAuthSessionRepository,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.apiPublicUrl = getApiPublicUrl(config);
    this.frontendUrl = getFrontendUrl(config);
    const maxSessions = Number(
      config.get<string | number>("AUTH_MAX_ACTIVE_SESSIONS", 10),
    );
    this.maxActiveSessions =
      Number.isSafeInteger(maxSessions) && maxSessions > 0 ? maxSessions : 10;
  }

  async register(input: {
    email: string;
    password: string;
    workspaceName: string;
  }): Promise<{ message: string }> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await this.passwords.hash(input.password);
    const { token: rawToken, tokenHash } = this.tokens.generateTokenHash();
    const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);

    try {
      const created = await this.users.register({
        email,
        passwordHash,
        workspaceName: input.workspaceName.trim(),
        tokenHash,
        expiresAt,
      });

      try {
        await this.sendVerificationEmail(
          created.user.email,
          created.tenant.name,
          rawToken,
        );
      } catch {
        await this.verification.invalidate(tokenHash, new Date());
      }
    } catch (error) {
      if (this.isUniqueEmailViolation(error)) {
        return { message: GENERIC_VERIFICATION_MESSAGE };
      }
      throw error;
    }

    return { message: GENERIC_VERIFICATION_MESSAGE };
  }

  async verifyEmail(token: string): Promise<{ message: string }> {
    const tokenHash = this.tokens.hashToken(token);
    const now = new Date();
    const record = await this.verification.findToken(tokenHash);
    if (!record) {
      throw new BadRequestException("Verification token is invalid or expired");
    }

    if (!(await this.verification.verifyToken(record.id, record.userId, now))) {
      throw new BadRequestException("Verification token is invalid or expired");
    }

    return { message: "Email verified successfully." };
  }

  async resendVerification(emailInput: string): Promise<{ message: string }> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.users.findByEmailForVerification(email);
    if (!user || user.emailVerifiedAt) {
      return { message: GENERIC_VERIFICATION_MESSAGE };
    }

    const { token: rawToken, tokenHash } = this.tokens.generateTokenHash();
    const now = new Date();
    const shouldSend = await this.verification.createResendToken(
      user.id,
      tokenHash,
      now,
      RESEND_COOLDOWN_MS,
      VERIFICATION_TOKEN_TTL_MS,
    );

    if (!shouldSend) {
      return { message: GENERIC_VERIFICATION_MESSAGE };
    }

    try {
      await this.sendVerificationEmail(
        email,
        user.memberships[0]?.tenant.name ?? "your workspace",
        rawToken,
      );
    } catch {
      await this.verification.invalidate(tokenHash, new Date());
    }
    return { message: GENERIC_VERIFICATION_MESSAGE };
  }

  async login(emailInput: string, password: string): Promise<AuthTokenPair> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.users.findCredentials(email);

    const passwordMatches = await this.passwords.verify(
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
      password,
    );
    if (!user || !passwordMatches || !user.emailVerifiedAt) {
      // Same status and message for unknown accounts, wrong passwords and
      // unverified addresses so login cannot be used to enumerate accounts.
      throw new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE);
    }

    return this.createSession(user.id);
  }

  async refresh(refreshToken: string): Promise<AuthTokenPair> {
    const currentTokenHash = this.tokens.hashToken(refreshToken);
    const session = await this.sessions.find(currentTokenHash);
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

    const { token: nextRefreshToken, tokenHash: nextTokenHash } =
      this.tokens.generateTokenHash();
    const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);
    const accessToken = await this.createAccessToken(session.userId);
    const rotated = await this.sessions.rotate({
      id: session.id,
      userId: session.userId,
      tokenFamilyId: session.tokenFamilyId,
      currentHash: currentTokenHash,
      nextHash: nextTokenHash,
      now,
      expiresAt: nextExpiresAt,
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

    const tokenHash = this.tokens.hashToken(refreshToken);
    await this.sessions.revokeByHash(tokenHash, new Date());
    return { message: "Logged out successfully." };
  }

  async getCurrentUser(userId: string) {
    const user = await this.users.findCurrentUser(userId);
    if (!user) throw new UnauthorizedException("User session is invalid");
    return user;
  }

  private async sendVerificationEmail(
    email: string,
    workspaceName: string,
    token: string,
  ): Promise<void> {
    const verificationUrl = this.frontendUrl
      ? new URL("/verify-email", this.frontendUrl)
      : new URL("/api/auth/verify-email", this.apiPublicUrl);
    verificationUrl.searchParams.set("token", token);
    await this.emailSender.sendVerificationEmail({
      to: email,
      workspaceName,
      verificationUrl: verificationUrl.toString(),
    });
  }

  private async createSession(userId: string): Promise<AuthTokenPair> {
    const { token: refreshToken, tokenHash } = this.tokens.generateTokenHash();
    const now = new Date();
    const accessToken = await this.createAccessToken(userId);
    await this.sessions.create({
      userId,
      tokenFamilyId: this.tokens.generateRandomToken(),
      refreshTokenHash: tokenHash,
      expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
    });
    await this.sessions.enforceLimit(userId, this.maxActiveSessions, now);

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
    await this.sessions.revokeFamily(tokenFamilyId, revokedAt);
  }

  private isUniqueEmailViolation(error: unknown): boolean {
    if (
      !error ||
      typeof error !== "object" ||
      !("code" in error) ||
      error.code !== "P2002"
    )
      return false;
    const meta =
      "meta" in error && error.meta && typeof error.meta === "object"
        ? error.meta
        : undefined;
    const target = meta && "target" in meta ? meta.target : undefined;
    return (
      target === "email" || (Array.isArray(target) && target.includes("email"))
    );
  }
}
