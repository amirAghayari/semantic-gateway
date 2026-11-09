import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { PasswordService } from "./password.service.js";
import { TokenService } from "./token.service.js";
import {
  USER_REPOSITORY,
  type IUserRepository,
} from "../interfaces/user.repository.interface.js";
import {
  PASSWORD_RESET_REPOSITORY,
  type IPasswordResetRepository,
} from "../interfaces/password-reset.repository.interface.js";
import { getApiPublicUrl, getFrontendUrl } from "../get-app-url.js";
import {
  EMAIL_SENDER,
  type EmailSender,
} from "../interfaces/email-sender.interface.js";

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const REQUEST_COOLDOWN_MS = 60 * 1000;
const GENERIC_RESET_MESSAGE =
  "If an account exists for this email, password reset instructions will be sent.";

@Injectable()
export class PasswordRecoveryService {
  private readonly apiPublicUrl: string;
  private readonly frontendUrl: string | null;

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: IUserRepository,
    @Inject(PASSWORD_RESET_REPOSITORY)
    private readonly passwordResets: IPasswordResetRepository,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
    config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(PasswordRecoveryService.name);
    this.apiPublicUrl = getApiPublicUrl(config);
    this.frontendUrl = getFrontendUrl(config);
  }

  async requestReset(emailInput: string): Promise<{ message: string }> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.users.findResetTarget(email);
    if (!user || !user.emailVerifiedAt) {
      return { message: GENERIC_RESET_MESSAGE };
    }

    const { token: rawToken, tokenHash } = this.tokens.generateTokenHash();
    const now = new Date();
    const shouldSend = await this.passwordResets.request(
      user.id,
      tokenHash,
      now,
      REQUEST_COOLDOWN_MS,
      RESET_TOKEN_TTL_MS,
    );

    if (!shouldSend) return { message: GENERIC_RESET_MESSAGE };

    const resetUrl = this.frontendUrl
      ? new URL("/reset-password", this.frontendUrl)
      : new URL("/api/auth/password-reset/confirm", this.apiPublicUrl);
    resetUrl.searchParams.set("token", rawToken);
    try {
      await this.emailSender.sendPasswordResetEmail({
        to: email,
        resetUrl: resetUrl.toString(),
      });
    } catch (error) {
      await this.passwordResets.invalidate(tokenHash, new Date());
      this.logger.error(
        { err: error, userId: user.id },
        "Failed to send password reset email",
      );
      return { message: GENERIC_RESET_MESSAGE };
    }

    return { message: GENERIC_RESET_MESSAGE };
  }

  async confirmReset(
    token: string,
    newPassword: string,
  ): Promise<{ message: string }> {
    const tokenHash = this.tokens.hashToken(token);
    const record = await this.passwordResets.findToken(tokenHash);
    if (!record) {
      throw new BadRequestException(
        "Password reset token is invalid or expired",
      );
    }

    const passwordHash = await this.passwords.hash(newPassword);
    const now = new Date();
    const reset = await this.passwordResets.confirm({
      id: record.id,
      userId: record.userId,
      passwordHash,
      now,
    });
    if (!reset)
      throw new BadRequestException(
        "Password reset token is invalid or expired",
      );

    return { message: "Password reset successfully. Please sign in again." };
  }
}
