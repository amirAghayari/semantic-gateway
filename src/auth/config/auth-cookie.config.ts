import type { ConfigService } from "@nestjs/config";

export const REFRESH_COOKIE_NAME = "sg_refresh";

export function getRefreshCookieOptions(config: ConfigService) {
  const sameSiteValue = config
    .get<string>("COOKIE_SAME_SITE", "strict")
    .trim()
    .toLowerCase();
  const sameSite: "strict" | "lax" | "none" =
    sameSiteValue === "lax" || sameSiteValue === "none"
      ? sameSiteValue
      : "strict";
  const domain = config.get<string>("COOKIE_DOMAIN")?.trim();

  return {
    httpOnly: true as const,
    secure: config.get<string>("NODE_ENV", "development") === "production",
    sameSite,
    path: "/api/auth",
    ...(domain ? { domain } : {}),
  };
}
