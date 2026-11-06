import { BadRequestException } from "@nestjs/common";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { createHash } from "node:crypto";
import * as argon2 from "argon2";
import type { ConfigService } from "@nestjs/config";
import type { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import type { EmailSender } from "./interfaces/email-sender.interface.js";
import { AuthService } from "./auth.service.js";

type TestMock = jest.Mock<(...args: any[]) => any>;

function createMock(): TestMock {
  return jest.fn<(...args: any[]) => any>();
}

describe("AuthService", () => {
  let service: AuthService;
  let prisma: {
    $transaction: TestMock;
    emailVerificationToken: {
      findUnique: TestMock;
      findFirst: TestMock;
    };
  };
  let transaction: {
    user: { create: TestMock; update: TestMock };
    tenant: { create: TestMock };
    tenantMembership: { create: TestMock };
    emailVerificationToken: { create: TestMock; updateMany: TestMock };
  };
  let emailSender: jest.Mocked<EmailSender>;

  beforeEach(() => {
    transaction = {
      user: {
        create: createMock().mockResolvedValue({
          id: "user-1",
          email: "a@b.com",
        }),
        update: createMock().mockResolvedValue({}),
      },
      tenant: {
        create: createMock().mockResolvedValue({
          id: "tenant-1",
          name: "Acme",
        }),
      },
      tenantMembership: { create: createMock().mockResolvedValue({}) },
      emailVerificationToken: {
        create: createMock().mockResolvedValue({}),
        updateMany: createMock().mockResolvedValue({ count: 1 }),
      },
    };
    prisma = {
      $transaction: createMock().mockImplementation(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
      emailVerificationToken: {
        findUnique: createMock(),
        findFirst: createMock(),
      },
    };
    emailSender = {
      sendVerificationEmail: jest
        .fn<EmailSender["sendVerificationEmail"]>()
        .mockResolvedValue(undefined),
    };
    service = new AuthService(prisma as unknown as PrismaService, emailSender, {
      get: (_key: string, defaultValue?: string) =>
        defaultValue ?? "https://app.example.com",
    } as ConfigService);
  });

  it("creates the user, workspace, owner membership and hashed email token atomically", async () => {
    await service.register({
      email: "  A@B.com ",
      password: "a-strong-password",
      workspaceName: "  Acme ",
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "a@b.com" }),
      }),
    );
    const userData = transaction.user.create.mock.calls[0][0].data;
    expect(
      await argon2.verify(userData.passwordHash, "a-strong-password"),
    ).toBe(true);
    expect(transaction.tenant.create).toHaveBeenCalledWith({
      data: { name: "Acme" },
      select: { id: true, name: true },
    });
    expect(transaction.tenantMembership.create).toHaveBeenCalledWith({
      data: { userId: "user-1", tenantId: "tenant-1", role: "OWNER" },
    });

    const storedTokenHash =
      transaction.emailVerificationToken.create.mock.calls[0][0].data.tokenHash;
    const sentEmail = emailSender.sendVerificationEmail.mock.calls[0][0];
    const rawToken = new URL(sentEmail.verificationUrl).searchParams.get(
      "token",
    );
    expect(rawToken).toBeTruthy();
    expect(storedTokenHash).toBe(
      createHash("sha256").update(rawToken!).digest("hex"),
    );
  });

  it("marks the email verified and consumes the token in one transaction", async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValue({
      id: "token-1",
      userId: "user-1",
    });

    await expect(service.verifyEmail("token-value")).resolves.toEqual({
      message: "Email verified successfully.",
    });

    expect(
      transaction.emailVerificationToken.updateMany,
    ).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          id: "token-1",
          usedAt: null,
        }),
      }),
    );
    expect(transaction.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "user-1", emailVerifiedAt: null },
      }),
    );
  });

  it("rejects expired or already-consumed tokens", async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValue({
      id: "token-1",
      userId: "user-1",
    });
    transaction.emailVerificationToken.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(service.verifyEmail("token-value")).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(transaction.user.update).not.toHaveBeenCalled();
  });
});
