import type { ConfigService } from "@nestjs/config";
import { LlmProvider } from "@prisma/client";
import type { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import type { CompletionProviderRegistry } from "../gateway/completion-provider.registry.js";
import { CredentialEncryptionService } from "./credential-encryption.service.js";
import { ProviderCredentialsService } from "./provider-credentials.service.js";

describe("ProviderCredentialsService", () => {
  const encryption = new CredentialEncryptionService({
    get: () => "b".repeat(64),
  } as unknown as ConfigService);

  it("validates and encrypts user API keys before upserting them", async () => {
    const now = new Date();
    let persisted: unknown;
    const upsert = async (args: unknown) => {
      persisted = args;
      return {
        provider: LlmProvider.OPENAI,
        keyHint: "cret",
        defaultModel: null,
        createdAt: now,
        updatedAt: now,
      };
    };
    let listedCredential: { provider: string; apiKey: string } | undefined;
    const listModels: CompletionProviderRegistry["listModels"] = async (
      provider,
      apiKey,
    ) => {
      listedCredential = { provider, apiKey };
      return [{ id: "gpt-4o-mini" }];
    };
    const service = new ProviderCredentialsService(
      {
        providerCredential: {
          findUnique: async () => null,
          upsert,
        },
      } as unknown as PrismaService,
      encryption,
      { listModels } as unknown as CompletionProviderRegistry,
    );

    const result = await service.connect("user-1", "openai", "user-api-secret");
    const createData = (
      persisted as
        { create: { encryptedApiKey: string; keyHint: string } } | undefined
    )?.create;

    expect(listedCredential).toEqual({
      provider: "openai",
      apiKey: "user-api-secret",
    });
    expect(createData?.encryptedApiKey).not.toContain("user-api-secret");
    expect(createData?.keyHint).toBe("cret");
    expect(result).toMatchObject({
      provider: "openai",
      keyHint: "cret",
      defaultModel: null,
    });
    expect(result).not.toHaveProperty("apiKey");
  });

  it("resolves a user's decrypted credential and saved model for Gateway calls", async () => {
    const findUnique = async () => ({
      id: "credential-1",
      encryptedApiKey: encryption.encrypt("user-api-secret", "user-1:openai"),
      defaultModel: "gpt-4o-mini",
      updatedAt: new Date(123),
    });
    const service = new ProviderCredentialsService(
      {
        providerCredential: { findUnique },
      } as unknown as PrismaService,
      encryption,
      {} as CompletionProviderRegistry,
    );

    await expect(
      service.resolveForGateway(null, "user-1", "openai"),
    ).resolves.toEqual({
      apiKey: "user-api-secret",
      model: "gpt-4o-mini",
      cacheIdentity: expect.stringMatching(/^credential-1:/),
    });
  });

  it("prefers a workspace credential over the key creator's personal credential", async () => {
    const findUnique = async (args: {
      where: { scopeKey_provider: { scopeKey: string } };
    }) => {
      const scopeKey = args.where.scopeKey_provider.scopeKey;
      const isTenant = scopeKey.startsWith("tenant:");
      return {
        id: `cred-${scopeKey}`,
        encryptedApiKey: encryption.encrypt(
          isTenant ? "tenant-secret" : "user-secret",
          isTenant ? "tenant:tenant-1:openai" : "user-1:openai",
        ),
        defaultModel: null,
        updatedAt: new Date(1),
      };
    };
    const service = new ProviderCredentialsService(
      { providerCredential: { findUnique } } as unknown as PrismaService,
      encryption,
      {} as CompletionProviderRegistry,
    );

    await expect(
      service.resolveForGateway("tenant-1", "user-1", "openai"),
    ).resolves.toMatchObject({ apiKey: "tenant-secret" });
  });
});
