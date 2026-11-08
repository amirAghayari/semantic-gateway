export interface ApiKeyListItem {
  id: string;
  name: string;
  keyPrefix: string;
  cacheScope: string;
  isActive: boolean;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export interface IApiKeyManagementRepository {
  findMembershipRole(userId: string, tenantId: string): Promise<string | null>;
  listByTenant(tenantId: string): Promise<ApiKeyListItem[]>;
  create(
    data: {
      keyHash: string;
      keyPrefix: string;
      name: string;
      cacheScope: "private" | "tenant";
      tenantId: string;
      createdByUserId: string;
      expiresAt: Date | null;
    },
    maxActiveKeys: number,
    now: Date,
  ): Promise<ApiKeyListItem | null>;
  revoke(tenantId: string, keyId: string, revokedAt: Date): Promise<number>;
  existsInTenant(tenantId: string, keyId: string): Promise<boolean>;
}

export const API_KEY_MANAGEMENT_REPOSITORY = Symbol(
  "API_KEY_MANAGEMENT_REPOSITORY",
);
