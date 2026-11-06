import type { ConfigService } from "@nestjs/config";

export function getAppUrl(config: ConfigService): string {
  const appUrl = config.get<string>("APP_URL", "http://localhost:3000");
  try {
    const url = new URL(appUrl);
    const isProduction =
      config.get<string>("NODE_ENV", "development") === "production";
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      (isProduction && url.protocol !== "https:")
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(
      "APP_URL must be an absolute HTTP or HTTPS URL (HTTPS is required in production)",
    );
  }
  return appUrl;
}
