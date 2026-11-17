import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { LlmProvider, MembershipRole } from "@prisma/client";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import {
  CompletionProviderRegistry,
  type CompletionProviderName,
} from "../gateway/completion-provider.registry.js";
import type { ProviderModel } from "../gateway/interfaces/llm-provider.interface.js";
import { LlmProviderException } from "../gateway/errors/llm-provider.exception.js";
import { CredentialEncryptionService } from "./credential-encryption.service.js";

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const MODEL_CACHE_MAX_ENTRIES = 200;

export interface ProviderCredentialSummary {
  provider: CompletionProviderName;
  keyHint: string;
  defaultModel: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type CredentialScope =
  { type: "user"; userId: string } | { type: "tenant"; tenantId: string };

type CredentialRow = {
  id: string;
  encryptedApiKey: string;
  defaultModel: string | null;
  updatedAt: Date;
};

const SUMMARY_SELECT = {
  provider: true,
  keyHint: true,
  defaultModel: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class ProviderCredentialsService {
  // Listing models is an outbound provider call; cache it briefly so repeated
  // UI loads do not hit the provider (and its rate limits) every time.
  private readonly modelCache = new Map<
    string,
    { expiresAt: number; models: ProviderModel[] }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: CredentialEncryptionService,
    private readonly providers: CompletionProviderRegistry,
  ) {}

  async list(userId: string): Promise<ProviderCredentialSummary[]> {
    return this.listScope({ type: "user", userId });
  }

  async listForTenant(
    tenantId: string,
    userId: string,
  ): Promise<ProviderCredentialSummary[]> {
    await this.assertCanManageTenant(tenantId, userId);
    return this.listScope({ type: "tenant", tenantId });
  }

  async connect(
    userId: string,
    provider: CompletionProviderName,
    apiKey: string,
  ): Promise<ProviderCredentialSummary> {
    return this.connectScope(
      { type: "user", userId },
      userId,
      provider,
      apiKey,
    );
  }

  async connectForTenant(
    tenantId: string,
    userId: string,
    provider: CompletionProviderName,
    apiKey: string,
  ): Promise<ProviderCredentialSummary> {
    await this.assertCanManageTenant(tenantId, userId);
    return this.connectScope(
      { type: "tenant", tenantId },
      userId,
      provider,
      apiKey,
    );
  }

  async listModels(
    userId: string,
    provider: CompletionProviderName,
  ): Promise<{ models: ProviderModel[] }> {
    return this.listModelsScope({ type: "user", userId }, provider);
  }

  async listModelsForTenant(
    tenantId: string,
    userId: string,
    provider: CompletionProviderName,
  ): Promise<{ models: ProviderModel[] }> {
    await this.assertCanManageTenant(tenantId, userId);
    return this.listModelsScope({ type: "tenant", tenantId }, provider);
  }

  async setDefaultModel(
    userId: string,
    provider: CompletionProviderName,
    model: string,
  ): Promise<ProviderCredentialSummary> {
    return this.setDefaultModelScope({ type: "user", userId }, provider, model);
  }

  async setDefaultModelForTenant(
    tenantId: string,
    userId: string,
    provider: CompletionProviderName,
    model: string,
  ): Promise<ProviderCredentialSummary> {
    await this.assertCanManageTenant(tenantId, userId);
    return this.setDefaultModelScope(
      { type: "tenant", tenantId },
      provider,
      model,
    );
  }

  async disconnect(
    userId: string,
    provider: CompletionProviderName,
  ): Promise<{ message: string }> {
    return this.disconnectScope({ type: "user", userId }, provider);
  }

  async disconnectForTenant(
    tenantId: string,
    userId: string,
    provider: CompletionProviderName,
  ): Promise<{ message: string }> {
    await this.assertCanManageTenant(tenantId, userId);
    return this.disconnectScope({ type: "tenant", tenantId }, provider);
  }

  /**
   * Resolve the credential used for a Gateway completion. Workspace-owned
   * credentials win over the personal credential of the user that created the
   * API key, so a workspace keeps working after that user leaves.
   */
  async resolveForGateway(
    tenantId: string | null,
    userId: string | null,
    provider: CompletionProviderName,
  ): Promise<{ apiKey: string; model: string | null; cacheIdentity: string }> {
    const scopes: CredentialScope[] = [];
    if (tenantId) scopes.push({ type: "tenant", tenantId });
    if (userId) scopes.push({ type: "user", userId });
    if (scopes.length === 0) {
      throw new ForbiddenException(
        "This Gateway API key is not associated with a user or workspace",
      );
    }

    for (const scope of scopes) {
      const credential = await this.findCredential(scope, provider);
      if (!credential) continue;
      return {
        apiKey: this.decrypt(credential, scope, provider),
        model: credential.defaultModel,
        cacheIdentity: `${credential.id}:${credential.updatedAt.getTime()}`,
      };
    }

    throw new NotFoundException(
      `No ${provider} credential is connected to this workspace or account`,
    );
  }

  private async listScope(
    scope: CredentialScope,
  ): Promise<ProviderCredentialSummary[]> {
    const credentials = await this.prisma.providerCredential.findMany({
      where: { scopeKey: this.scopeKey(scope) },
      select: SUMMARY_SELECT,
      orderBy: { provider: "asc" },
    });
    return credentials.map((credential) => ({
      ...credential,
      provider: this.toProviderName(credential.provider),
    }));
  }

  private async connectScope(
    scope: CredentialScope,
    actorUserId: string,
    provider: CompletionProviderName,
    apiKey: string,
  ): Promise<ProviderCredentialSummary> {
    const models = await this.listAvailableModels(provider, apiKey);
    if (models.length === 0) {
      throw new BadRequestException(
        "The provider returned no available models for this API key",
      );
    }

    const providerId = this.toProviderId(provider);
    const scopeKey = this.scopeKey(scope);
    const previousDefaultModel =
      (
        await this.prisma.providerCredential.findUnique({
          where: { scopeKey_provider: { scopeKey, provider: providerId } },
          select: { defaultModel: true },
        })
      )?.defaultModel ?? null;
    // Keep the saved default when the replacement key can still use it; only
    // force a reselection when the model is no longer available.
    const preservedDefaultModel =
      previousDefaultModel &&
      models.some((model) => model.id === previousDefaultModel)
        ? previousDefaultModel
        : null;
    const encryptedApiKey = this.encryption.encrypt(
      apiKey,
      this.credentialContext(scope, provider),
    );
    const credential = await this.prisma.providerCredential.upsert({
      where: { scopeKey_provider: { scopeKey, provider: providerId } },
      create: {
        scopeKey,
        tenantId: scope.type === "tenant" ? scope.tenantId : null,
        userId: actorUserId,
        provider: providerId,
        encryptedApiKey,
        keyHint: apiKey.slice(-4),
        defaultModel: preservedDefaultModel,
      },
      update: {
        userId: actorUserId,
        encryptedApiKey,
        keyHint: apiKey.slice(-4),
        defaultModel: preservedDefaultModel,
      },
      select: SUMMARY_SELECT,
    });
    this.invalidateModelCache(scope, provider);
    return {
      ...credential,
      provider: this.toProviderName(credential.provider),
    };
  }

  private async listModelsScope(
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): Promise<{ models: ProviderModel[] }> {
    const credential = await this.requireCredential(scope, provider);
    const apiKey = this.decrypt(credential, scope, provider);
    return {
      models: await this.listAvailableModels(
        provider,
        apiKey,
        this.modelCacheKey(scope, provider, credential.updatedAt),
      ),
    };
  }

  private async setDefaultModelScope(
    scope: CredentialScope,
    provider: CompletionProviderName,
    model: string,
  ): Promise<ProviderCredentialSummary> {
    const credential = await this.requireCredential(scope, provider);
    const apiKey = this.decrypt(credential, scope, provider);
    const models = await this.listAvailableModels(
      provider,
      apiKey,
      this.modelCacheKey(scope, provider, credential.updatedAt),
    );
    if (!models.some((availableModel) => availableModel.id === model)) {
      throw new BadRequestException(
        "The selected model is not available for this provider credential",
      );
    }

    const updated = await this.prisma.providerCredential.update({
      where: { id: credential.id },
      data: { defaultModel: model },
      select: SUMMARY_SELECT,
    });
    this.invalidateModelCache(scope, provider);
    return {
      ...updated,
      provider: this.toProviderName(updated.provider),
    };
  }

  private async disconnectScope(
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): Promise<{ message: string }> {
    const credential = await this.prisma.providerCredential.findUnique({
      where: {
        scopeKey_provider: {
          scopeKey: this.scopeKey(scope),
          provider: this.toProviderId(provider),
        },
      },
      select: { id: true },
    });
    if (!credential) {
      throw new NotFoundException("Provider credential not found");
    }
    await this.prisma.providerCredential.delete({
      where: { id: credential.id },
    });
    this.invalidateModelCache(scope, provider);
    return { message: "Provider credential disconnected." };
  }

  private async requireCredential(
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): Promise<CredentialRow> {
    const credential = await this.findCredential(scope, provider);
    if (!credential) {
      throw new NotFoundException(
        `No ${provider} credential is connected to this ${
          scope.type === "tenant" ? "workspace" : "account"
        }`,
      );
    }
    return credential;
  }

  private findCredential(
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): Promise<CredentialRow | null> {
    return this.prisma.providerCredential.findUnique({
      where: {
        scopeKey_provider: {
          scopeKey: this.scopeKey(scope),
          provider: this.toProviderId(provider),
        },
      },
      select: {
        id: true,
        encryptedApiKey: true,
        defaultModel: true,
        updatedAt: true,
      },
    });
  }

  private async assertCanManageTenant(
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const membership = await this.prisma.tenantMembership.findUnique({
      where: { userId_tenantId: { userId, tenantId } },
      select: { role: true },
    });
    if (
      membership?.role !== MembershipRole.OWNER &&
      membership?.role !== MembershipRole.ADMIN
    ) {
      throw new NotFoundException("Workspace not found");
    }
  }

  private decrypt(
    credential: CredentialRow,
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): string {
    return this.encryption.decrypt(
      credential.encryptedApiKey,
      this.credentialContext(scope, provider),
    );
  }

  private async listAvailableModels(
    provider: CompletionProviderName,
    apiKey: string,
    cacheKey?: string,
  ): Promise<ProviderModel[]> {
    if (cacheKey) {
      const cached = this.modelCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cached.models;
    }

    try {
      const models = await this.providers.listModels(provider, apiKey);
      if (cacheKey) this.storeModels(cacheKey, models);
      return models;
    } catch (error) {
      if (!(error instanceof LlmProviderException)) throw error;
      if (error.statusCode === 401 || error.statusCode === 403) {
        throw new BadRequestException("The provider rejected this API key");
      }
      if (error.retryable) {
        throw new ServiceUnavailableException(
          "The provider is temporarily unavailable",
        );
      }
      throw new BadGatewayException("Could not retrieve provider models");
    }
  }

  private storeModels(cacheKey: string, models: ProviderModel[]): void {
    const now = Date.now();
    for (const [key, entry] of this.modelCache) {
      if (entry.expiresAt <= now) this.modelCache.delete(key);
    }
    if (this.modelCache.size >= MODEL_CACHE_MAX_ENTRIES) {
      const oldest = this.modelCache.keys().next().value;
      if (oldest !== undefined) this.modelCache.delete(oldest);
    }
    this.modelCache.set(cacheKey, {
      expiresAt: now + MODEL_CACHE_TTL_MS,
      models,
    });
  }

  private invalidateModelCache(
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): void {
    const prefix = `${this.scopeKey(scope)}:${provider}:`;
    for (const key of this.modelCache.keys()) {
      if (key.startsWith(prefix)) this.modelCache.delete(key);
    }
  }

  private modelCacheKey(
    scope: CredentialScope,
    provider: CompletionProviderName,
    updatedAt: Date,
  ): string {
    return `${this.scopeKey(scope)}:${provider}:${updatedAt.getTime()}`;
  }

  private scopeKey(scope: CredentialScope): string {
    return scope.type === "tenant"
      ? `tenant:${scope.tenantId}`
      : `user:${scope.userId}`;
  }

  private toProviderId(provider: CompletionProviderName): LlmProvider {
    return provider === "openai" ? LlmProvider.OPENAI : LlmProvider.OPENROUTER;
  }

  private credentialContext(
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): string {
    // Personal credentials keep the historical "<userId>:<provider>" AAD so
    // already-stored secrets remain decryptable after this migration.
    return scope.type === "tenant"
      ? `tenant:${scope.tenantId}:${provider}`
      : `${scope.userId}:${provider}`;
  }

  private toProviderName(provider: LlmProvider): CompletionProviderName {
    return provider === LlmProvider.OPENAI ? "openai" : "openrouter";
  }
}
