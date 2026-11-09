import { BadRequestException } from "@nestjs/common";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { createHash } from "node:crypto";
import type { ConfigService } from "@nestjs/config";
import type { PinoLogger } from "nestjs-pino";
import type { EmailSender } from "../interfaces/email-sender.interface.js";
import { PasswordRecoveryService } from "./password-recovery.service.js";
import { PasswordService } from "./password.service.js";
import { TokenService } from "./token.service.js";

type Mock = jest.Mock<(...args: any[]) => any>;

const mock = (): Mock => jest.fn<(...args: any[]) => any>();

describe("PasswordRecoveryService", () => {
  let service: PasswordRecoveryService;
  let prisma: Record<string, any>;
  let transaction: Record<string, any>;
  let emailSender: jest.Mocked<EmailSender>;

  beforeEach(() => {
    transaction = {
      $queryRaw: mock().mockResolvedValue([{ id: "user-1" }]),
      passwordResetToken: {
        findFirst: mock().mockResolvedValue(null),
        create: mock().mockResolvedValue({}),
        updateMany: mock().mockResolvedValue({ count: 1 }),
      },
      user: { update: mock().mockResolvedValue({}) },
      authSession: { updateMany: mock().mockResolvedValue({ count: 1 }) },
    };
    prisma = {
      $transaction: mock().mockImplementation(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
      user: {
        findUnique: mock().mockResolvedValue({
          id: "user-1",
          emailVerifiedAt: new Date(),
        }),
      },
      passwordResetToken: {
        findUnique: mock().mockResolvedValue({
          id: "reset-1",
          userId: "user-1",
        }),
        updateMany: mock().mockResolvedValue({ count: 1 }),
      },
    };
    emailSender = {
      sendVerificationEmail: jest
        .fn<EmailSender["sendVerificationEmail"]>()
        .mockResolvedValue(undefined),
      sendPasswordResetEmail: jest
        .fn<EmailSender["sendPasswordResetEmail"]>()
        .mockResolvedValue(undefined),
    };
    service = new PasswordRecoveryService(
      {
        register: async () => ({
          user: { id: "user-1", email: "a@b.com" },
          tenant: { id: "tenant-1", name: "Acme" },
        }),
        findResetTarget: (email: string) =>
          prisma.user.findUnique({ where: { email } }),
        findByEmailForVerification: async () => null,
        findCredentials: async () => null,
        findCurrentUser: async () => null,
      } as any,
      {
        request: async (userId: string, tokenHash: string, now: Date) =>
          prisma.$transaction(async (tx: typeof transaction) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
            await tx.passwordResetToken.create({
              data: {
                userId,
                tokenHash,
                expiresAt: new Date(now.getTime() + 1800000),
              },
            });
            return true;
          }),
        findToken: (hash: string) =>
          prisma.passwordResetToken.findUnique({ where: { tokenHash: hash } }),
        invalidate: async (hash: string, now: Date) => {
          await prisma.passwordResetToken.updateMany({
            where: { tokenHash: hash },
            data: { usedAt: now },
          });
        },
        confirm: async (input: any) =>
          prisma.$transaction(async (tx: typeof transaction) => {
            const used = await tx.passwordResetToken.updateMany({
              where: { id: input.id, userId: input.userId },
              data: { usedAt: input.now },
            });
            if (used.count !== 1) return false;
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
          }),
      },
      new PasswordService(),
      new TokenService(),
      emailSender,
      {
        get: (_key: string, defaultValue?: string) =>
          defaultValue ?? "https://app.example.com",
      } as ConfigService,
      {
        setContext: jest.fn(),
        error: jest.fn(),
      } as unknown as PinoLogger,
    );
  });

  it("returns a generic response without sending mail for unknown accounts", async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    const result = await service.requestReset("unknown@example.com");

    expect(result.message).toMatch(/If an account exists/);
    expect(emailSender.sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("stores only a token hash and sends the raw token in the reset link", async () => {
    await service.requestReset(" User@Example.com ");

    const created = transaction.passwordResetToken.create.mock.calls[0][0];
    const email = emailSender.sendPasswordResetEmail.mock.calls[0][0];
    const rawToken = new URL(email.resetUrl).searchParams.get("token");

    expect(email.to).toBe("user@example.com");
    expect(rawToken).toBeTruthy();
    expect(created.data.tokenHash).toBe(
      createHash("sha256").update(rawToken!).digest("hex"),
    );
    expect(created.data.tokenHash).not.toBe(rawToken);
  });

  it("returns the generic response when SMTP delivery fails", async () => {
    emailSender.sendPasswordResetEmail.mockRejectedValue(
      new Error("smtp unavailable"),
    );

    const result = await service.requestReset("user@example.com");

    expect(result.message).toMatch(/If an account exists/);
    expect(prisma.passwordResetToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tokenHash: expect.any(String) }),
      }),
    );
  });

  it("updates the password, consumes reset tokens, and revokes sessions", async () => {
    const result = await service.confirmReset(
      "raw-reset-token",
      "a-new-password-123",
    );

    expect(result.message).toMatch(/Please sign in again/);
    expect(transaction.passwordResetToken.updateMany).toHaveBeenCalledTimes(2);
    expect(transaction.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "user-1" },
        data: { passwordHash: expect.any(String) },
      }),
    );
    expect(transaction.authSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      }),
    );
  });

  it("rejects a reset token that has already been consumed", async () => {
    transaction.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.confirmReset("raw-reset-token", "a-new-password-123"),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.user.update).not.toHaveBeenCalled();
    expect(transaction.authSession.updateMany).not.toHaveBeenCalled();
  });
});
