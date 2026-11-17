type Environment = Record<string, unknown>;

const SUPPORTED_NODE_ENVS = new Set(["development", "test", "production"]);
const SUPPORTED_LLM_PROVIDERS = new Set(["openai", "openrouter"]);
const SUPPORTED_CACHE_SCOPES = new Set(["private", "tenant", "global"]);
const SUPPORTED_SAME_SITE_VALUES = new Set(["strict", "lax", "none"]);
const SUPPORTED_LOG_LEVELS = new Set([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);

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
  const providerCredentialKey = String(
    config.PROVIDER_CREDENTIAL_ENCRYPTION_KEY ?? "",
  ).trim();
  if (!/^[\da-fA-F]{64}$/.test(providerCredentialKey)) {
    throw new Error(
      "PROVIDER_CREDENTIAL_ENCRYPTION_KEY must be 64 hexadecimal characters",
    );
  }
  validated.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = providerCredentialKey;
  if (!String(config.DATABASE_URL ?? "").trim()) {
    throw new Error("DATABASE_URL is required");
  }
  validatePositiveInteger(validated, "PORT", 3000);
  validatePositiveInteger(validated, "GATEWAY_REQUEST_LIMIT", 60);
  validatePositiveInteger(validated, "GATEWAY_REQUEST_WINDOW_SECONDS", 60);
  validatePositiveInteger(validated, "GATEWAY_MAX_CONCURRENT_REQUESTS", 5);
  validatePositiveInteger(validated, "COMPLETION_MAX_TOKENS", 1024);
  validatePositiveInteger(validated, "HOT_CACHE_TTL_SECONDS", 3600);
  validatePositiveInteger(validated, "EMBEDDING_CACHE_TTL_SECONDS", 86_400);
  validatePositiveInteger(validated, "API_KEY_CACHE_TTL_SECONDS", 30);
  validatePositiveInteger(validated, "API_KEY_MAX_ACTIVE_PER_TENANT", 10);
  validatePositiveInteger(validated, "API_KEY_CREATE_LIMIT", 5);
  validatePositiveInteger(validated, "API_KEY_CREATE_WINDOW_SECONDS", 3600);
  validatePositiveInteger(validated, "AUTH_MAX_ACTIVE_SESSIONS", 10);
  validatePositiveInteger(validated, "DATABASE_POOL_MAX", 10);
  validatePositiveInteger(validated, "DATABASE_CONNECTION_TIMEOUT_MS", 5000);
  validatePositiveInteger(validated, "DATABASE_STATEMENT_TIMEOUT_MS", 15000);
  validateRatio(validated, "SEMANTIC_THRESHOLD", 0.92, 0, 1, true);
  validateRatio(validated, "COMPLETION_TEMPERATURE", 0.2, 0, 2, true);
  validateRatio(validated, "COMPLETION_TOP_P", 1, 0, 1, false);
  validateOptionalNonNegativeNumber(validated, "PROMPT_COST_PER_1M_TOKENS");
  validateOptionalNonNegativeNumber(validated, "COMPLETION_COST_PER_1M_TOKENS");
  validateChoice(validated, "CACHE_SCOPE", "private", SUPPORTED_CACHE_SCOPES);
  validated.ALLOW_GLOBAL_CACHE_SCOPE = validateBoolean(
    config.ALLOW_GLOBAL_CACHE_SCOPE,
    false,
    "ALLOW_GLOBAL_CACHE_SCOPE",
  );
  if (
    validated.CACHE_SCOPE === "global" &&
    validated.ALLOW_GLOBAL_CACHE_SCOPE !== true
  ) {
    throw new Error(
      "CACHE_SCOPE=global requires ALLOW_GLOBAL_CACHE_SCOPE=true because global cache entries are shared across workspaces",
    );
  }
  validateChoice(
    validated,
    "COOKIE_SAME_SITE",
    "strict",
    SUPPORTED_SAME_SITE_VALUES,
  );
  validateChoice(
    validated,
    "LOG_LEVEL",
    nodeEnv === "production" ? "info" : "debug",
    SUPPORTED_LOG_LEVELS,
  );
  validated.TRUST_PROXY = validateTrustProxy(config.TRUST_PROXY);
  validated.SWAGGER_ENABLED = validateBoolean(
    config.SWAGGER_ENABLED,
    nodeEnv !== "production",
    "SWAGGER_ENABLED",
  );
  validated.STORE_PROMPTS = validateBoolean(
    config.STORE_PROMPTS,
    false,
    "STORE_PROMPTS",
  );
  validateOptionalUrl(validated, "API_PUBLIC_URL", nodeEnv);
  validateOptionalUrl(validated, "FRONTEND_URL", nodeEnv);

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

function validateOptionalNonNegativeNumber(
  config: Environment,
  key: string,
): void {
  const raw = config[key];
  if (raw === undefined || raw === null || raw === "") return;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${key} must be a non-negative number`);
  }
  config[key] = value;
}

function validateChoice(
  config: Environment,
  key: string,
  defaultValue: string,
  allowed: Set<string>,
): void {
  const value = String(config[key] ?? defaultValue)
    .trim()
    .toLowerCase();
  if (!allowed.has(value)) {
    throw new Error(`${key} must be one of: ${[...allowed].join(", ")}`);
  }
  config[key] = value;
}

function validateRatio(
  config: Environment,
  key: string,
  defaultValue: number,
  min: number,
  max: number,
  allowMin: boolean,
): void {
  const raw = config[key] ?? defaultValue;
  const value = Number(raw);
  const inRange = allowMin ? value >= min : value > min;
  if (!Number.isFinite(value) || !inRange || value > max) {
    throw new Error(
      `${key} must be a number ${allowMin ? "between" : "greater than"} ${min} and at most ${max}`,
    );
  }
  config[key] = value;
}

function validateBoolean(
  raw: unknown,
  defaultValue: boolean,
  key: string,
): boolean {
  if (raw === undefined || raw === null || raw === "") return defaultValue;
  if (raw === true || raw === "true") return true;
  if (raw === false || raw === "false") return false;
  throw new Error(`${key} must be true or false`);
}

function validateTrustProxy(value: unknown): number | false {
  if (
    value === undefined ||
    value === null ||
    value === "" ||
    value === false ||
    value === "false"
  ) {
    return false;
  }
  if (value === true || value === "true") return 1;
  const hops = Number(value);
  if (!Number.isSafeInteger(hops) || hops < 0) {
    throw new Error("TRUST_PROXY must be false or a non-negative integer");
  }
  return hops;
}

function validateOptionalUrl(
  config: Environment,
  key: string,
  nodeEnv: string,
): void {
  const raw = String(config[key] ?? "").trim();
  if (!raw) return;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${key} must be a valid absolute URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${key} must use HTTP or HTTPS`);
  }
  if (nodeEnv === "production" && parsed.protocol !== "https:") {
    throw new Error(`${key} must use HTTPS in production`);
  }
  config[key] = raw;
}
