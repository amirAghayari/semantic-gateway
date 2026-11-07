import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes } from "node:crypto";
import * as argon2 from "argon2";
import {
  USER_REPOSITORY,
  type IUserRepository,
} from "./interfaces/user.repository.interface.js";
import {
  PASSWORD_RESET_REPOSITORY,
  type IPasswordResetRepository,
} from "./interfaces/password-reset.repository.interface.js";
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
    @Inject(PASSWORD_RESET_REPOSITORY)
    private readonly passwordResets: IPasswordResetRepository,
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
    const shouldSend = await this.passwordResets.request(
      user.id,
      tokenHash,
      now,
      REQUEST_COOLDOWN_MS,
      RESET_TOKEN_TTL_MS,
    );

    if (!shouldSend) return { message: GENERIC_RESET_MESSAGE };

    const resetUrl = new URL("/reset-password", this.appUrl);
    resetUrl.searchParams.set("token", rawToken);
    try {
      await this.emailSender.sendPasswordResetEmail({
        to: email,
        resetUrl: resetUrl.toString(),
      });
    } catch (error) {
      await this.passwordResets.invalidate(tokenHash, new Date());
      throw error;
    }

    return { message: GENERIC_RESET_MESSAGE };
  }

  async confirmReset(
    token: string,
    newPassword: string,
  ): Promise<{ message: string }> {
    const tokenHash = this.hashToken(token);
    const record = await this.passwordResets.findToken(tokenHash);
    if (!record) {
      throw new BadRequestException(
        "Password reset token is invalid or expired",
      );
    }

    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });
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

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
}
