import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import type { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import { PrismaAuthSessionRepository } from "./prisma-auth-session.repository.js";

type TestMock = jest.Mock<(...args: any[]) => any>;

const createMock = (): TestMock => jest.fn<(...args: any[]) => any>();

describe("PrismaAuthSessionRepository.rotate", () => {
  let tx: {
    authSession: {
      updateMany: TestMock;
      findUnique: TestMock;
      create: TestMock;
    };
  };
  let repository: PrismaAuthSessionRepository;

  const input = (now: Date) => ({
    id: "session-1",
    userId: "user-1",
    tokenFamilyId: "family-1",
    currentHash: "current-hash",
    nextHash: "next-hash",
    now,
    expiresAt: new Date(now.getTime() + 30_000),
  });

  beforeEach(() => {
    tx = {
      authSession: {
        updateMany: createMock(),
        findUnique: createMock(),
        create: createMock().mockResolvedValue({}),
      },
    };
    repository = new PrismaAuthSessionRepository({
      $transaction: (callback: (client: typeof tx) => Promise<unknown>) =>
        callback(tx),
    } as unknown as PrismaService);
  });

  it("rotates when the current token is still active", async () => {
    tx.authSession.updateMany.mockResolvedValue({ count: 1 });
    const now = new Date("2026-11-17T10:00:00.000Z");

    await expect(repository.rotate(input(now))).resolves.toBe(true);
    expect(tx.authSession.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ refreshTokenHash: "next-hash" }),
    });
  });

  it("allows a concurrent refresh inside the grace window", async () => {
    const now = new Date("2026-11-17T10:00:00.000Z");
    tx.authSession.updateMany.mockResolvedValue({ count: 0 });
    tx.authSession.findUnique.mockResolvedValue({
      refreshTokenHash: "current-hash",
      revokedAt: new Date(now.getTime() - 2_000),
      lastUsedAt: new Date(now.getTime() - 2_000),
      expiresAt: new Date(now.getTime() + 60_000),
    });

    await expect(repository.rotate(input(now))).resolves.toBe(true);
    expect(tx.authSession.create).toHaveBeenCalledTimes(1);
  });

  it("rejects reuse outside the grace window", async () => {
    const now = new Date("2026-11-17T10:00:00.000Z");
    tx.authSession.updateMany.mockResolvedValue({ count: 0 });
    tx.authSession.findUnique.mockResolvedValue({
      refreshTokenHash: "current-hash",
      revokedAt: new Date(now.getTime() - 60_000),
      lastUsedAt: new Date(now.getTime() - 60_000),
      expiresAt: new Date(now.getTime() + 60_000),
    });

    await expect(repository.rotate(input(now))).resolves.toBe(false);
    expect(tx.authSession.create).not.toHaveBeenCalled();
  });

  it("rejects a token revoked by logout even inside the grace window", async () => {
    const now = new Date("2026-11-17T10:00:00.000Z");
    tx.authSession.updateMany.mockResolvedValue({ count: 0 });
    tx.authSession.findUnique.mockResolvedValue({
      refreshTokenHash: "current-hash",
      revokedAt: new Date(now.getTime() - 2_000),
      lastUsedAt: null,
      expiresAt: new Date(now.getTime() + 60_000),
    });

    await expect(repository.rotate(input(now))).resolves.toBe(false);
    expect(tx.authSession.create).not.toHaveBeenCalled();
  });
});
