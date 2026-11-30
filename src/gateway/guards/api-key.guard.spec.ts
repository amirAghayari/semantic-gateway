import { UnauthorizedException } from "@nestjs/common";
import { jest, describe, it, expect } from "@jest/globals";
import type { ExecutionContext } from "@nestjs/common";
import type { IApiKeyAuthRepository } from "../interfaces/api-key-auth.repository.interface.js";
import type { ApiKeyCacheService } from "../../infrastructure/redis/api-key-cache.service.js";
import { ApiKeyGuard } from "./api-key.guard.js";

describe("ApiKeyGuard", () => {
  const createContext = (apiKey: string) => {
    const request: {
      headers: Record<string, string>;
      gatewayIdentity?: {
        apiKeyId: string;
        userId: string | null;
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
      createdByUserId: "user-id",
      isActive: true,
      tenantId: "tenant-id",
      cacheScope: "tenant",
      expiresAt: null,
      revokedAt: null,
    };
    const findUnique = jest
      .fn<IApiKeyAuthRepository["findByHash"]>()
      .mockResolvedValue(apiKey as never);
    const update = jest
      .fn<IApiKeyAuthRepository["touchLastUsed"]>()
      .mockResolvedValue(undefined);
    const cache = {
      get: jest
        .fn<ApiKeyCacheService["get"]>()
        .mockResolvedValue({ status: "miss" }),
      set: jest.fn<ApiKeyCacheService["set"]>().mockResolvedValue(undefined),
      invalidate: jest
        .fn<ApiKeyCacheService["invalidate"]>()
        .mockResolvedValue(undefined),
    };
    const guard = new ApiKeyGuard(
      {
        findByHash: findUnique,
        touchLastUsed: update,
      } as unknown as IApiKeyAuthRepository,
      cache as unknown as ApiKeyCacheService,
    );
    const { context, request } = createContext(
      "sg_live_0123456789012345678901234567890123456789012",
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.gatewayIdentity).toEqual({
      apiKeyId: "key-id",
      userId: "user-id",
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
      createdByUserId: null,
      isActive: true,
      tenantId: "tenant-id",
      cacheScope: "private",
      expiresAt: null,
      revokedAt: null,
      ...overrides,
    };
    const findUnique = jest
      .fn<IApiKeyAuthRepository["findByHash"]>()
      .mockResolvedValue(apiKey as never);
    const update = jest
      .fn<IApiKeyAuthRepository["touchLastUsed"]>()
      .mockResolvedValue(undefined);
    const cache = {
      get: jest
        .fn<ApiKeyCacheService["get"]>()
        .mockResolvedValue({ status: "miss" }),
      set: jest.fn<ApiKeyCacheService["set"]>().mockResolvedValue(undefined),
      invalidate: jest
        .fn<ApiKeyCacheService["invalidate"]>()
        .mockResolvedValue(undefined),
    };
    const guard = new ApiKeyGuard(
      {
        findByHash: findUnique,
        touchLastUsed: update,
      } as unknown as IApiKeyAuthRepository,
      cache as unknown as ApiKeyCacheService,
    );
    const { context } = createContext(
      "sg_live_0123456789012345678901234567890123456789012",
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("uses cached key metadata without querying the database", async () => {
    const findUnique = jest.fn<IApiKeyAuthRepository["findByHash"]>();
    const update = jest
      .fn<IApiKeyAuthRepository["touchLastUsed"]>()
      .mockResolvedValue(undefined);
    const cache = {
      get: jest.fn<ApiKeyCacheService["get"]>().mockResolvedValue({
        status: "hit",
        apiKey: {
          id: "key-id",
          userId: "user-id",
          tenantId: "tenant-id",
          cacheScope: "tenant",
          expiresAt: null,
        },
      }),
      set: jest.fn<ApiKeyCacheService["set"]>().mockResolvedValue(undefined),
      invalidate: jest
        .fn<ApiKeyCacheService["invalidate"]>()
        .mockResolvedValue(undefined),
    };
    const guard = new ApiKeyGuard(
      {
        findByHash: findUnique,
        touchLastUsed: update,
      } as unknown as IApiKeyAuthRepository,
      cache as unknown as ApiKeyCacheService,
    );
    const { context, request } = createContext(
      "sg_live_0123456789012345678901234567890123456789012",
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
    expect(request.gatewayIdentity).toEqual({
      apiKeyId: "key-id",
      userId: "user-id",
      tenantId: "tenant-id",
      cacheScope: "tenant",
    });
  });

  it("rejects a cached tenant-scoped key without a tenant id", async () => {
    const findUnique = jest.fn<IApiKeyAuthRepository["findByHash"]>();
    const update = jest.fn<IApiKeyAuthRepository["touchLastUsed"]>();
    const invalidate = jest
      .fn<ApiKeyCacheService["invalidate"]>()
      .mockResolvedValue(undefined);
    const cache = {
      get: jest.fn<ApiKeyCacheService["get"]>().mockResolvedValue({
        status: "hit",
        apiKey: {
          id: "key-id",
          userId: "user-id",
          tenantId: null,
          cacheScope: "tenant",
          expiresAt: null,
        },
      }),
      set: jest.fn<ApiKeyCacheService["set"]>().mockResolvedValue(undefined),
      invalidate,
    };
    const guard = new ApiKeyGuard(
      {
        findByHash: findUnique,
        touchLastUsed: update,
      } as unknown as IApiKeyAuthRepository,
      cache as unknown as ApiKeyCacheService,
    );
    const { context } = createContext(
      "sg_live_0123456789012345678901234567890123456789012",
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(invalidate).toHaveBeenCalled();
  });

  it("rejects revoked keys from the cache without querying the database", async () => {
    const findUnique = jest.fn<IApiKeyAuthRepository["findByHash"]>();
    const cache = {
      get: jest
        .fn<ApiKeyCacheService["get"]>()
        .mockResolvedValue({ status: "revoked" }),
      set: jest.fn<ApiKeyCacheService["set"]>().mockResolvedValue(undefined),
      invalidate: jest
        .fn<ApiKeyCacheService["invalidate"]>()
        .mockResolvedValue(undefined),
    };
    const guard = new ApiKeyGuard(
      {
        findByHash: findUnique,
        touchLastUsed: jest.fn(),
      } as unknown as IApiKeyAuthRepository,
      cache as unknown as ApiKeyCacheService,
    );
    const { context } = createContext(
      "sg_live_0123456789012345678901234567890123456789012",
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });
});
