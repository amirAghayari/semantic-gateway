import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";

import { CredentialEncryptionService } from "./credential-encryption.service.js";
import {
  type CompletionProviderName,
  CompletionProviderRegistry,
} from "../../gateway/providers/completion-provider.registry.js";
import type { ProviderModel } from "../../gateway/interfaces/llm-provider.interface.js";
import {
  type IProviderCredentialsRepository,
  PROVIDER_CREDENTIALS_REPOSITORY,
} from "../interfaces/provider-credentials.repository.interface.js";
import { LlmProviderException } from "../../gateway/errors/llm-provider.exception.js";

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

@Injectable()
export class ProviderCredentialsService {
  // Listing models is an outbound provider call; cache it briefly so repeated
  // UI loads do not hit the provider (and its rate limits) every time.
  private readonly modelCache = new Map<
    string,
    { expiresAt: number; models: ProviderModel[] }
  >();

  constructor(
    @Inject(PROVIDER_CREDENTIALS_REPOSITORY)
    private readonly repository: IProviderCredentialsRepository,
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
   * Resolve the credential used for a Gateway completion. This policy checks
   * workspace credentials first, then falls back to the API key creator's
   * personal credential. That fallback uses the creator's provider account and
   * billing, so operators should configure a workspace credential when they
   * want workspace usage charged to a workspace-owned provider account.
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
    return this.repository.list(this.scopeKey(scope));
  }

  private async connectScope(
    scope: CredentialScope,
    actorUserId: string,
    provider: CompletionProviderName,
    apiKey: string,
  ): Promise<ProviderCredentialSummary> {
    if (!apiKey || !apiKey.trim()) {
      throw new BadRequestException("API key is required");
    }

    const models = await this.listAvailableModels(provider, apiKey);
    if (models.length === 0) {
      throw new BadRequestException(
        "The provider returned no available models for this API key",
      );
    }

    const scopeKey = this.scopeKey(scope);
    const previousDefaultModel = await this.repository.findDefaultModel(
      scopeKey,
      provider,
    );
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
    const credential = await this.repository.upsert({
      scopeKey,
      tenantId: scope.type === "tenant" ? scope.tenantId : null,
      actorUserId,
      provider,
      encryptedApiKey,
      keyHint: apiKey.slice(-4),
      defaultModel: preservedDefaultModel,
    });
    this.invalidateModelCache(scope, provider);
    return credential;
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

    const updated = await this.repository.setDefaultModel(credential.id, model);
    this.invalidateModelCache(scope, provider);
    return updated;
  }

  private async disconnectScope(
    scope: CredentialScope,
    provider: CompletionProviderName,
  ): Promise<{ message: string }> {
    const credential = await this.repository.find(
      this.scopeKey(scope),
      provider,
    );
    if (!credential) {
      throw new NotFoundException("Provider credential not found");
    }
    await this.repository.delete(credential.id);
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
    return this.repository.find(this.scopeKey(scope), provider);
  }

  private async assertCanManageTenant(
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const role = await this.repository.findMembershipRole(userId, tenantId);
    if (role !== "OWNER" && role !== "ADMIN") {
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
}
