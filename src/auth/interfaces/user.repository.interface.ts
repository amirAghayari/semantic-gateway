export interface IUserRepository {
  register(data: {
    email: string;
    passwordHash: string;
    workspaceName: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{
    user: { id: string; email: string };
    tenant: { id: string; name: string };
  }>;
  findByEmailForVerification(
    email: string,
  ): Promise<{
    id: string;
    emailVerifiedAt: Date | null;
    memberships: { tenant: { name: string } }[];
  } | null>;
  findCredentials(
    email: string,
  ): Promise<{
    id: string;
    passwordHash: string;
    emailVerifiedAt: Date | null;
  } | null>;
  findCurrentUser(id: string): Promise<unknown | null>;
  findResetTarget(
    email: string,
  ): Promise<{ id: string; emailVerifiedAt: Date | null } | null>;
}
export const USER_REPOSITORY = Symbol("USER_REPOSITORY");
