import type { ConfigService } from "@nestjs/config";

export function getAppUrl(config: ConfigService): string {
  return validateUrl(
    config.get<string>("APP_URL", "http://localhost:3000"),
    "APP_URL",
    config,
  );
}

export function getApiPublicUrl(config: ConfigService): string {
  const configured = config.get<string>("API_PUBLIC_URL")?.trim();
  if (configured) return validateUrl(configured, "API_PUBLIC_URL", config);
  return getAppUrl(config);
}

export function getFrontendUrl(config: ConfigService): string | null {
  const configured = config.get<string>("FRONTEND_URL")?.trim();
  if (!configured) return null;
  return validateUrl(configured, "FRONTEND_URL", config);
}

function validateUrl(
  appUrl: string,
  key: string,
  config: ConfigService,
): string {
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
      `${key} must be an absolute HTTP or HTTPS URL (HTTPS is required in production)`,
    );
  }
  return appUrl.replace(/\/+$/, "");
}
