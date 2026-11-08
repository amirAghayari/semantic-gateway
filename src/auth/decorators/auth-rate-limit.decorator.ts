import { SetMetadata } from "@nestjs/common";

export const AUTH_RATE_LIMIT_METADATA = "auth-rate-limit";

export interface AuthRateLimitOptions {
  limit: number;
  windowSeconds: number;
}

export const AuthRateLimit = (options: AuthRateLimitOptions) =>
  SetMetadata(AUTH_RATE_LIMIT_METADATA, options);
