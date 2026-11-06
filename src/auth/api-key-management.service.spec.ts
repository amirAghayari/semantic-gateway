import { NotFoundException } from "@nestjs/common";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { createHash } from "node:crypto";
import type { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ApiKeyManagementService } from "./api-key-management.service.js";

type TestMock = jest.Mock<(...args: any[]) => any>;

const createMock = (): TestMock => jest.fn<(...args: any[]) => any>();

describe("ApiKeyManagementService", () => {
  let service: ApiKeyManagementService;
  let prisma: {
    tenantMembership: { findUnique: TestMock };
    apiKey: {
      findMany: TestMock;
      create: TestMock;
      updateMany: TestMock;
      findFirst: TestMock;
    };
  };

  beforeEach(() => {
    prisma = {
      tenantMembership: {
        findUnique: createMock().mockResolvedValue({ role: "OWNER" }),
      },
      apiKey: {
        findMany: createMock().mockResolvedValue([]),
        create: createMock().mockResolvedValue({
          id: "key-id",
          name: "production",
          keyPrefix: "sg_live_abc",
          cacheScope: "private",
          isActive: true,
          createdAt: new Date(),
          expiresAt: null,
          revokedAt: null,
        }),
        updateMany: createMock().mockResolvedValue({ count: 1 }),
        findFirst: createMock().mockResolvedValue({ id: "key-id" }),
      },
    };
    service = new ApiKeyManagementService(prisma as unknown as PrismaService);
  });

  it("returns a generated secret once and stores only its hash", async () => {
    const result = await service.create("tenant-id", "user-id", {
      name: "production",
      cacheScope: "private",
    });

    expect(result.key).toMatch(/^sg_live_[A-Za-z0-9_-]{43}$/);
    expect(prisma.apiKey.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "production",
          tenantId: "tenant-id",
          createdByUserId: "user-id",
          cacheScope: "private",
          keyHash: createHash("sha256").update(result.key).digest("hex"),
        }),
      }),
    );
    expect(prisma.apiKey.create.mock.calls[0][0].data.keyHash).not.toBe(
      result.key,
    );
    expect(result.apiKey).not.toHaveProperty("keyHash");
  });

  it("does not allow a member to manage workspace keys", async () => {
    prisma.tenantMembership.findUnique.mockResolvedValue({ role: "MEMBER" });

    await expect(service.list("tenant-id", "user-id")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.apiKey.findMany).not.toHaveBeenCalled();
  });

  it("lists only non-secret key metadata", async () => {
    await service.list("tenant-id", "user-id");

    expect(prisma.apiKey.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: "tenant-id" },
        select: expect.not.objectContaining({ keyHash: true }),
      }),
    );
  });

  it("revokes keys scoped to the authorized workspace", async () => {
    await service.revoke("tenant-id", "key-id", "user-id");

    expect(prisma.apiKey.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "key-id",
          tenantId: "tenant-id",
          isActive: true,
          revokedAt: null,
        },
        data: expect.objectContaining({
          isActive: false,
          revokedAt: expect.any(Date),
        }),
      }),
    );
  });
});
