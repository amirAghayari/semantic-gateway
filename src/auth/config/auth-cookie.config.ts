import type { ConfigService } from "@nestjs/config";

export const REFRESH_COOKIE_NAME = "sg_refresh";

export function getRefreshCookieOptions(config: ConfigService) {
  return {
    httpOnly: true as const,
    secure: config.get<string>("NODE_ENV", "development") === "production",
    sameSite: "strict" as const,
    path: "/api/auth",
  };
}
