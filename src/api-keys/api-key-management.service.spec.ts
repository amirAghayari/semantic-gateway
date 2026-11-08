import { NotFoundException } from "@nestjs/common";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { createHash } from "node:crypto";
import { ApiKeyManagementService } from "./api-key-management.service.js";

type TestMock = jest.Mock<(...args: any[]) => any>;

const createMock = (): TestMock => jest.fn<(...args: any[]) => any>();

describe("ApiKeyManagementService", () => {
  let service: ApiKeyManagementService;
  let repository: {
    findMembershipRole: TestMock;
    listByTenant: TestMock;
    create: TestMock;
    revoke: TestMock;
    existsInTenant: TestMock;
  };

  beforeEach(() => {
    repository = {
      findMembershipRole: createMock().mockResolvedValue("OWNER"),
      listByTenant: createMock().mockResolvedValue([]),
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
      revoke: createMock().mockResolvedValue(1),
      existsInTenant: createMock().mockResolvedValue(true),
    };
    service = new ApiKeyManagementService(repository);
  });

  it("returns a generated secret once and stores only its hash", async () => {
    const result = await service.create("tenant-id", "user-id", {
      name: "production",
      cacheScope: "private",
    });

    expect(result.key).toMatch(/^sg_live_[A-Za-z0-9_-]{43}$/);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "production",
        tenantId: "tenant-id",
        createdByUserId: "user-id",
        cacheScope: "private",
        keyHash: createHash("sha256").update(result.key).digest("hex"),
      }),
    );
    expect(result.apiKey).not.toHaveProperty("keyHash");
  });

  it("does not allow a member to manage workspace keys", async () => {
    repository.findMembershipRole.mockResolvedValue("MEMBER");

    await expect(service.list("tenant-id", "user-id")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repository.listByTenant).not.toHaveBeenCalled();
  });

  it("lists only non-secret key metadata", async () => {
    await service.list("tenant-id", "user-id");

    expect(repository.listByTenant).toHaveBeenCalledWith("tenant-id");
  });

  it("revokes keys scoped to the authorized workspace", async () => {
    await service.revoke("tenant-id", "key-id", "user-id");

    expect(repository.revoke).toHaveBeenCalledWith(
      "tenant-id",
      "key-id",
      expect.any(Date),
    );
  });
});
