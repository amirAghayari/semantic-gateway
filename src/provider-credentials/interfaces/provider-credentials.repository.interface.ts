import type { CompletionProviderName } from "../../gateway/providers/completion-provider.registry.js";

export interface ProviderCredentialSummaryRecord {
  provider: CompletionProviderName;
  keyHint: string;
  defaultModel: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProviderCredentialRecord {
  id: string;
  encryptedApiKey: string;
  defaultModel: string | null;
  updatedAt: Date;
}

export interface IProviderCredentialsRepository {
  findMembershipRole(userId: string, tenantId: string): Promise<string | null>;
  list(scopeKey: string): Promise<ProviderCredentialSummaryRecord[]>;
  find(
    scopeKey: string,
    provider: CompletionProviderName,
  ): Promise<ProviderCredentialRecord | null>;
  findDefaultModel(
    scopeKey: string,
    provider: CompletionProviderName,
  ): Promise<string | null>;
  upsert(data: {
    scopeKey: string;
    tenantId: string | null;
    actorUserId: string;
    provider: CompletionProviderName;
    encryptedApiKey: string;
    keyHint: string;
    defaultModel: string | null;
  }): Promise<ProviderCredentialSummaryRecord>;
  setDefaultModel(
    id: string,
    model: string,
  ): Promise<ProviderCredentialSummaryRecord>;
  delete(id: string): Promise<void>;
}

export const PROVIDER_CREDENTIALS_REPOSITORY = Symbol(
  "PROVIDER_CREDENTIALS_REPOSITORY",
);
