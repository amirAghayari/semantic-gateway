export interface ApiKeyAuthRecord {
  id: string;
  createdByUserId: string | null;
  isActive: boolean;
  tenantId: string | null;
  cacheScope: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export interface IApiKeyAuthRepository {
  findByHash(keyHash: string): Promise<ApiKeyAuthRecord | null>;
  touchLastUsed(apiKeyId: string): Promise<void>;
}

export const API_KEY_AUTH_REPOSITORY = Symbol("API_KEY_AUTH_REPOSITORY");
