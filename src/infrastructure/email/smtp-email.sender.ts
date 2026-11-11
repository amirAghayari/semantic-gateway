import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import nodemailer, { type Transporter } from "nodemailer";
import type {
  EmailSender,
  PasswordResetEmail,
  VerificationEmail,
} from "../../auth/interfaces/email-sender.interface.js";

@Injectable()
export class SmtpEmailSender implements EmailSender {
  private transporter?: Transporter;

  constructor(
    private readonly config: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(SmtpEmailSender.name);
  }

  async sendVerificationEmail(email: VerificationEmail): Promise<void> {
    const from = this.getFromAddress();
    try {
      await this.getTransporter().sendMail({
        from,
        to: email.to,
        subject: "Verify your Semantic Gateway account",
        text: `Verify your email for ${email.workspaceName}: ${email.verificationUrl}`,
        html: `<p>Verify your email for ${this.escapeHtml(email.workspaceName)}.</p><p><a href="${this.escapeHtml(email.verificationUrl)}">Verify email</a></p>`,
      });
    } catch (error) {
      this.logger.error(
        { err: error },
        "Failed to send account verification email",
      );
      throw new ServiceUnavailableException(
        "Unable to send verification email",
      );
    }
  }

  async sendPasswordResetEmail(email: PasswordResetEmail): Promise<void> {
    const from = this.getFromAddress();
    try {
      await this.getTransporter().sendMail({
        from,
        to: email.to,
        subject: "Reset your Semantic Gateway password",
        text: `Use this link to reset your password. It expires in 30 minutes: ${email.resetUrl}`,
        html: `<p>Use the link below to reset your password. It expires in 30 minutes.</p><p><a href="${this.escapeHtml(email.resetUrl)}">Reset password</a></p>`,
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to send password reset email");
      throw new ServiceUnavailableException(
        "Unable to send password reset email",
      );
    }
  }

  private getFromAddress(): string {
    const from = this.config.get<string>("SMTP_FROM");
    if (!from) {
      throw new ServiceUnavailableException("Email delivery is not configured");
    }
    return from;
  }

  private getTransporter(): Transporter {
    if (this.transporter) return this.transporter;

    const host = this.config.get<string>("SMTP_HOST");
    const port = Number(this.config.get<string | number>("SMTP_PORT", 587));
    const user = this.config.get<string>("SMTP_USER");
    const pass = this.config.get<string>("SMTP_PASSWORD");
    const secureValue = this.config.get<string>("SMTP_SECURE", "false");

    if (
      !host ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      (secureValue !== "true" && secureValue !== "false") ||
      Boolean(user) !== Boolean(pass)
    ) {
      throw new ServiceUnavailableException(
        "SMTP delivery configuration is invalid",
      );
    }

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: secureValue === "true",
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
    return this.transporter;
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => {
      const entities: Record<string, string> = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      };
      return entities[character];
    });
  }
}
