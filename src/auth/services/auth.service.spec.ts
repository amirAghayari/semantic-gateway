import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { createHash } from "node:crypto";
import * as argon2 from "argon2";
import type { ConfigService } from "@nestjs/config";
import type { EmailSender } from "../interfaces/email-sender.interface.js";
import { AuthService } from "./auth.service.js";
import { PasswordService } from "./password.service.js";
import { TokenService } from "./token.service.js";

type TestMock = jest.Mock<(...args: any[]) => any>;

function createMock(): TestMock {
  return jest.fn<(...args: any[]) => any>();
}

describe("AuthService", () => {
  let service: AuthService;
  let prisma: {
    $transaction: TestMock;
    user: { findUnique: TestMock };
    authSession: {
      findUnique: TestMock;
      create: TestMock;
      updateMany: TestMock;
    };
    emailVerificationToken: {
      findUnique: TestMock;
      findFirst: TestMock;
      updateMany: TestMock;
    };
  };
  let transaction: {
    $queryRaw: TestMock;
    user: { create: TestMock; update: TestMock };
    tenant: { create: TestMock };
    tenantMembership: { create: TestMock };
    emailVerificationToken: {
      create: TestMock;
      updateMany: TestMock;
      findFirst: TestMock;
    };
    authSession: { create: TestMock; updateMany: TestMock };
  };
  let emailSender: jest.Mocked<EmailSender>;
  let jwt: { signAsync: TestMock };

  beforeEach(() => {
    transaction = {
      $queryRaw: createMock().mockResolvedValue([{ id: "user-1" }]),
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
        findFirst: createMock().mockResolvedValue(null),
      },
      authSession: {
        create: createMock().mockResolvedValue({}),
        updateMany: createMock().mockResolvedValue({ count: 1 }),
      },
    };
    prisma = {
      $transaction: createMock().mockImplementation(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
      user: { findUnique: createMock() },
      authSession: {
        findUnique: createMock(),
        create: createMock().mockResolvedValue({}),
        updateMany: createMock().mockResolvedValue({ count: 1 }),
      },
      emailVerificationToken: {
        findUnique: createMock(),
        findFirst: createMock(),
        updateMany: createMock().mockResolvedValue({ count: 1 }),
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
    jwt = { signAsync: createMock().mockResolvedValue("access-token") };
    service = new AuthService(
      {
        register: (data: {
          email: string;
          passwordHash: string;
          workspaceName: string;
          tokenHash: string;
          expiresAt: Date;
        }) =>
          prisma.$transaction(async (tx: typeof transaction) => {
            const user = await tx.user.create({
              data,
              select: { id: true, email: true },
            });
            const tenant = await tx.tenant.create({
              data: { name: data.workspaceName },
              select: { id: true, name: true },
            });
            await tx.tenantMembership.create({
              data: { userId: user.id, tenantId: tenant.id, role: "OWNER" },
            });
            await tx.emailVerificationToken.create({
              data: {
                userId: user.id,
                tokenHash: data.tokenHash,
                expiresAt: data.expiresAt,
              },
            });
            return { user, tenant };
          }),
        findByEmailForVerification: (email: string) =>
          prisma.user.findUnique({ where: { email } }),
        findCredentials: (email: string) =>
          prisma.user.findUnique({ where: { email } }),
        findCurrentUser: (id: string) =>
          prisma.user.findUnique({ where: { id } }),
        findResetTarget: (email: string) =>
          prisma.user.findUnique({ where: { email } }),
      } as any,
      {
        invalidate: async (hash: string, now: Date) => {
          await prisma.emailVerificationToken.updateMany({
            where: { tokenHash: hash },
            data: { usedAt: now },
          });
        },
        findToken: (hash: string) =>
          prisma.emailVerificationToken.findUnique({
            where: { tokenHash: hash },
          }),
        verifyToken: async (id: string, userId: string, now: Date) =>
          prisma.$transaction(async (tx: typeof transaction) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
            const used = await tx.emailVerificationToken.updateMany({
              where: { id, usedAt: null, expiresAt: { gt: now } },
              data: { usedAt: now },
            });
            if (used.count !== 1) return false;
            await tx.user.update({
              where: { id: userId, emailVerifiedAt: null },
              data: { emailVerifiedAt: now },
            });
            await tx.emailVerificationToken.updateMany({
              where: { userId, usedAt: null },
              data: { usedAt: now },
            });
            return true;
          }),
        createResendToken: async (
          userId: string,
          tokenHash: string,
          now: Date,
        ) =>
          prisma.$transaction(async (tx: typeof transaction) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
            const recent = await tx.emailVerificationToken.findFirst({
              where: { userId, usedAt: null },
            });
            if (recent) return false;
            await tx.emailVerificationToken.updateMany({
              where: { userId, usedAt: null },
              data: { usedAt: now },
            });
            await tx.emailVerificationToken.create({
              data: {
                userId,
                tokenHash,
                expiresAt: new Date(now.getTime() + 86400000),
              },
            });
            return true;
          }),
      },
      {
        find: (hash: string) =>
          prisma.authSession.findUnique({ where: { refreshTokenHash: hash } }),
        rotate: async (input: any) =>
          prisma.$transaction(async (tx: typeof transaction) => {
            const consumed = await tx.authSession.updateMany({
              where: { id: input.id, revokedAt: null },
              data: { revokedAt: input.now },
            });
            if (consumed.count !== 1) return false;
            await tx.authSession.create({
              data: {
                userId: input.userId,
                tokenFamilyId: input.tokenFamilyId,
                refreshTokenHash: input.nextHash,
                expiresAt: input.expiresAt,
              },
            });
            return true;
          }),
        create: async (input: any) => {
          await prisma.authSession.create({ data: input });
        },
        revokeByHash: async (hash: string, now: Date) => {
          await prisma.authSession.updateMany({
            where: { refreshTokenHash: hash },
            data: { revokedAt: now },
          });
        },
        revokeFamily: async (tokenFamilyId: string, now: Date) => {
          await prisma.authSession.updateMany({
            where: { tokenFamilyId, revokedAt: null },
            data: { revokedAt: now },
          });
        },
        enforceLimit: async () => undefined,
      },
      new PasswordService(),
      new TokenService(),
      emailSender,
      jwt as never,
      {
        get: (_key: string, defaultValue?: string) =>
          defaultValue ?? "https://app.example.com",
      } as ConfigService,
    );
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

  it("serializes resend cooldown checks on the user row", async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: "user-1",
      emailVerifiedAt: null,
      memberships: [{ tenant: { name: "Acme" } }],
    });

    await service.resendVerification("a@b.com");

    expect(transaction.$queryRaw).toHaveBeenCalledTimes(1);
    expect(transaction.emailVerificationToken.findFirst).toHaveBeenCalledTimes(
      1,
    );
    expect(transaction.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      transaction.emailVerificationToken.findFirst.mock.invocationCallOrder[0],
    );
    expect(transaction.emailVerificationToken.create).toHaveBeenCalledTimes(1);

    transaction.emailVerificationToken.findFirst.mockResolvedValue({
      id: "recent-token",
    });
    await service.resendVerification("a@b.com");

    expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
    expect(transaction.emailVerificationToken.create).toHaveBeenCalledTimes(1);
    expect(emailSender.sendVerificationEmail).toHaveBeenCalledTimes(1);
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

  it("creates a refresh session only for a verified user with the right password", async () => {
    const passwordHash = await argon2.hash("correct-password");
    prisma.user.findUnique.mockResolvedValue({
      id: "user-1",
      passwordHash,
      emailVerifiedAt: new Date(),
    });

    const result = await service.login(" A@B.COM ", "correct-password");

    expect(result.accessToken).toBe("access-token");
    expect(result.expiresIn).toBe(900);
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: "user-1" },
      { expiresIn: 900 },
    );
    expect(result.refreshToken).toHaveLength(43);
    const storedHash =
      prisma.authSession.create.mock.calls[0][0].data.refreshTokenHash;
    expect(storedHash).toBe(
      createHash("sha256").update(result.refreshToken).digest("hex"),
    );
    expect(storedHash).not.toBe(result.refreshToken);
  });

  it("does not create sessions for unverified accounts or invalid passwords", async () => {
    const passwordHash = await argon2.hash("correct-password");
    prisma.user.findUnique
      .mockResolvedValueOnce({
        id: "user-1",
        passwordHash,
        emailVerifiedAt: null,
      })
      .mockResolvedValueOnce({
        id: "user-1",
        passwordHash,
        emailVerifiedAt: new Date(),
      });

    await expect(
      service.login("a@b.com", "correct-password"),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.login("a@b.com", "wrong-password"),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.authSession.create).not.toHaveBeenCalled();
  });

  it("rotates refresh tokens and stores only the replacement hash", async () => {
    const refreshToken = "existing-refresh-token";
    const tokenFamilyId = "family-1";
    prisma.authSession.findUnique.mockResolvedValue({
      id: "session-1",
      userId: "user-1",
      tokenFamilyId,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: { emailVerifiedAt: new Date() },
    });

    const result = await service.refresh(refreshToken);

    expect(transaction.authSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "session-1", revokedAt: null }),
      }),
    );
    const replacement = transaction.authSession.create.mock.calls[0][0].data;
    expect(replacement.tokenFamilyId).toBe(tokenFamilyId);
    expect(replacement.refreshTokenHash).toBe(
      createHash("sha256").update(result.refreshToken).digest("hex"),
    );
    expect(replacement.refreshTokenHash).not.toBe(result.refreshToken);
  });

  it("revokes a token family when a refresh token is reused", async () => {
    prisma.authSession.findUnique.mockResolvedValue({
      id: "session-1",
      userId: "user-1",
      tokenFamilyId: "family-1",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: { emailVerifiedAt: new Date() },
    });
    transaction.authSession.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.refresh("reused-token")).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.authSession.updateMany).toHaveBeenCalledWith({
      where: { tokenFamilyId: "family-1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
