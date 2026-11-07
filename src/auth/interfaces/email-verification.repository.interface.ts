export interface IEmailVerificationRepository {
  invalidate(tokenHash: string, now: Date): Promise<void>;
  findToken(hash: string): Promise<{ id: string; userId: string } | null>;
  verifyToken(id: string, userId: string, now: Date): Promise<boolean>;
  createResendToken(
    userId: string,
    hash: string,
    now: Date,
    cooldownMs: number,
    ttlMs: number,
  ): Promise<boolean>;
}
export const EMAIL_VERIFICATION_REPOSITORY = Symbol(
  "EMAIL_VERIFICATION_REPOSITORY",
);
