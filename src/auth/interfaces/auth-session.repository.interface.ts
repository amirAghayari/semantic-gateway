export interface IAuthSessionRepository {
  find(hash: string): Promise<{
    id: string;
    userId: string;
    tokenFamilyId: string;
    expiresAt: Date;
    revokedAt: Date | null;
    user: { emailVerifiedAt: Date | null };
  } | null>;
  rotate(input: {
    id: string;
    userId: string;
    tokenFamilyId: string;
    currentHash: string;
    nextHash: string;
    now: Date;
    expiresAt: Date;
  }): Promise<boolean>;
  create(input: {
    userId: string;
    tokenFamilyId: string;
    refreshTokenHash: string;
    expiresAt: Date;
  }): Promise<void>;
  revokeByHash(hash: string, now: Date): Promise<void>;
  revokeFamily(tokenFamilyId: string, now: Date): Promise<void>;
  enforceLimit(
    userId: string,
    maxActiveSessions: number,
    now: Date,
  ): Promise<void>;
}
export const AUTH_SESSION_REPOSITORY = Symbol("AUTH_SESSION_REPOSITORY");
