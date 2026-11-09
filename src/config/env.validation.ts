type Environment = Record<string, unknown>;

const SUPPORTED_NODE_ENVS = new Set(["development", "test", "production"]);
const SUPPORTED_LLM_PROVIDERS = new Set(["openai", "openrouter"]);

export function validateEnvironment(config: Environment): Environment {
  const nodeEnv = String(config.NODE_ENV ?? "development")
    .trim()
    .toLowerCase();
  if (!SUPPORTED_NODE_ENVS.has(nodeEnv)) {
    throw new Error("NODE_ENV must be development, test, or production");
  }

  const llmProvider = String(config.LLM_PROVIDER ?? "openai")
    .trim()
    .toLowerCase();
  if (!SUPPORTED_LLM_PROVIDERS.has(llmProvider)) {
    throw new Error("LLM_PROVIDER must be openai or openrouter");
  }

  const apiKeyName =
    llmProvider === "openrouter" ? "OPENROUTER_API_KEY" : "OPENAI_API_KEY";
  if (!String(config[apiKeyName] ?? "").trim()) {
    throw new Error(
      `${apiKeyName} is required for LLM_PROVIDER=${llmProvider}`,
    );
  }

  const validated: Environment = {
    ...config,
    NODE_ENV: nodeEnv,
    LLM_PROVIDER: llmProvider,
  };
  if (!String(config.DATABASE_URL ?? "").trim()) {
    throw new Error("DATABASE_URL is required");
  }
  validatePositiveInteger(validated, "GATEWAY_REQUEST_LIMIT", 60);
  validatePositiveInteger(validated, "GATEWAY_REQUEST_WINDOW_SECONDS", 60);
  validatePositiveInteger(validated, "GATEWAY_MAX_CONCURRENT_REQUESTS", 5);

  const configuredOrigins = String(config.CORS_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  for (const origin of configuredOrigins) {
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error("CORS_ORIGINS must contain valid origin URLs");
    }
    if (parsedOrigin.origin !== origin) {
      throw new Error(
        "CORS_ORIGINS entries must be origins without paths or trailing slashes",
      );
    }
    if (nodeEnv === "production" && parsedOrigin.protocol !== "https:") {
      throw new Error("CORS_ORIGINS must use HTTPS in production");
    }
  }

  if (nodeEnv === "production") {
    if (configuredOrigins.length === 0) {
      throw new Error("CORS_ORIGINS must be configured in production");
    }
    if (!String(config.REDIS_URL ?? "").trim()) {
      throw new Error("REDIS_URL is required in production");
    }
    if (Buffer.byteLength(String(config.METRICS_TOKEN ?? ""), "utf8") < 32) {
      throw new Error(
        "METRICS_TOKEN must contain at least 32 bytes in production",
      );
    }

    const secret = String(config.AUTH_ACCESS_TOKEN_SECRET ?? "");
    if (Buffer.byteLength(secret, "utf8") < 32) {
      throw new Error(
        "AUTH_ACCESS_TOKEN_SECRET must contain at least 32 bytes in production",
      );
    }

    const appUrl = String(config.APP_URL ?? "");
    let parsedAppUrl: URL;
    try {
      parsedAppUrl = new URL(appUrl);
    } catch {
      throw new Error("APP_URL must be a valid HTTPS URL in production");
    }
    if (parsedAppUrl.protocol !== "https:") {
      throw new Error("APP_URL must use HTTPS in production");
    }

    if (
      !String(config.SMTP_HOST ?? "").trim() ||
      !String(config.SMTP_FROM ?? "").trim()
    ) {
      throw new Error("SMTP_HOST and SMTP_FROM are required in production");
    }
    const smtpPort = Number(config.SMTP_PORT ?? 587);
    if (!Number.isSafeInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
      throw new Error("SMTP_PORT must be between 1 and 65535");
    }
    if (
      config.SMTP_SECURE !== undefined &&
      config.SMTP_SECURE !== "true" &&
      config.SMTP_SECURE !== "false"
    ) {
      throw new Error("SMTP_SECURE must be true or false");
    }
    if (Boolean(config.SMTP_USER) !== Boolean(config.SMTP_PASSWORD)) {
      throw new Error(
        "SMTP_USER and SMTP_PASSWORD must be configured together",
      );
    }
  }

  return validated;
}

function validatePositiveInteger(
  config: Environment,
  key: string,
  defaultValue: number,
): void {
  const raw = config[key] ?? defaultValue;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${key} must be a positive safe integer`);
  }
  config[key] = value;
}
