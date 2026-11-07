export interface IPasswordResetRepository {
  request(
    userId: string,
    hash: string,
    now: Date,
    cooldownMs: number,
    ttlMs: number,
  ): Promise<boolean>;
  findToken(hash: string): Promise<{ id: string; userId: string } | null>;
  invalidate(hash: string, now: Date): Promise<void>;
  confirm(input: {
    id: string;
    userId: string;
    passwordHash: string;
    now: Date;
  }): Promise<boolean>;
}
export const PASSWORD_RESET_REPOSITORY = Symbol("PASSWORD_RESET_REPOSITORY");
