export interface ApiKeyListItem {
  id: string;
  name: string;
  keyPrefix: string;
  cacheScope: string;
  isActive: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export interface IApiKeyManagementRepository {
  findMembershipRole(userId: string, tenantId: string): Promise<string | null>;
  listByTenant(tenantId: string, limit: number): Promise<ApiKeyListItem[]>;
  countActiveByTenant(tenantId: string, now: Date): Promise<number>;
  create(
    data: {
      keyHash: string;
      keyPrefix: string;
      name: string;
      cacheScope: "private" | "tenant" | "global";
      tenantId: string;
      createdByUserId: string;
      expiresAt: Date | null;
    },
    maxActiveKeys: number,
    now: Date,
  ): Promise<ApiKeyListItem | null>;
  revoke(tenantId: string, keyId: string, revokedAt: Date): Promise<number>;
  existsInTenant(tenantId: string, keyId: string): Promise<boolean>;
  findKeyHash(tenantId: string, keyId: string): Promise<string | null>;
}

export const API_KEY_MANAGEMENT_REPOSITORY = Symbol(
  "API_KEY_MANAGEMENT_REPOSITORY",
);
