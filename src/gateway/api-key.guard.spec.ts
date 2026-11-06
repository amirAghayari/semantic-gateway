import { UnauthorizedException } from "@nestjs/common";
import { jest, describe, it, expect } from "@jest/globals";
import type { ExecutionContext } from "@nestjs/common";
import type { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ApiKeyGuard } from "./api-key.guard.js";

describe("ApiKeyGuard", () => {
  const createContext = (apiKey: string) => {
    const request: {
      headers: Record<string, string>;
      gatewayIdentity?: {
        apiKeyId: string;
        tenantId: string | null;
        cacheScope: string;
      };
    } = { headers: { "x-api-key": apiKey } };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as ExecutionContext;
    return { context, request };
  };

  it("accepts an active unexpired key and attaches its tenant identity", async () => {
    const apiKey = {
      id: "key-id",
      isActive: true,
      tenantId: "tenant-id",
      cacheScope: "tenant",
      expiresAt: null,
      revokedAt: null,
    };
    const findUnique = jest
      .fn<PrismaService["apiKey"]["findUnique"]>()
      .mockResolvedValue(apiKey as never);
    const guard = new ApiKeyGuard({
      apiKey: { findUnique },
    } as unknown as PrismaService);
    const { context, request } = createContext(
      "sg_live_0123456789012345678901234567890123456789012",
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.gatewayIdentity).toEqual({
      apiKeyId: "key-id",
      tenantId: "tenant-id",
      cacheScope: "tenant",
    });
  });

  it.each([
    {
      label: "revoked",
      overrides: { revokedAt: new Date() },
    },
    {
      label: "expired",
      overrides: { expiresAt: new Date(Date.now() - 1_000) },
    },
    {
      label: "inactive",
      overrides: { isActive: false },
    },
  ])("rejects a $label key", async ({ overrides }) => {
    const apiKey = {
      id: "key-id",
      isActive: true,
      tenantId: "tenant-id",
      cacheScope: "private",
      expiresAt: null,
      revokedAt: null,
      ...overrides,
    };
    const findUnique = jest
      .fn<PrismaService["apiKey"]["findUnique"]>()
      .mockResolvedValue(apiKey as never);
    const guard = new ApiKeyGuard({
      apiKey: { findUnique },
    } as unknown as PrismaService);
    const { context } = createContext(
      "sg_live_0123456789012345678901234567890123456789012",
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
