import { validateEnvironment } from "./env.validation.js";

describe("validateEnvironment", () => {
  const validDevelopmentConfig = {
    NODE_ENV: "development",
    LLM_PROVIDER: "openrouter",
    OPENROUTER_API_KEY: "test-key",
    DATABASE_URL: "postgresql://localhost/app",
  };

  it("normalizes provider settings and supplies gateway traffic defaults", () => {
    expect(validateEnvironment(validDevelopmentConfig)).toMatchObject({
      NODE_ENV: "development",
      LLM_PROVIDER: "openrouter",
      GATEWAY_REQUEST_LIMIT: 60,
      GATEWAY_REQUEST_WINDOW_SECONDS: 60,
      GATEWAY_MAX_CONCURRENT_REQUESTS: 5,
    });
  });

  it("rejects unsupported LLM providers instead of silently selecting OpenAI", () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentConfig,
        LLM_PROVIDER: "openrouterr",
      }),
    ).toThrow("LLM_PROVIDER must be openai or openrouter");
  });

  it("requires the credential for the selected provider", () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: "development",
        LLM_PROVIDER: "openai",
      }),
    ).toThrow("OPENAI_API_KEY is required for LLM_PROVIDER=openai");
  });

  it("rejects non-positive Gateway request limits", () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentConfig,
        GATEWAY_REQUEST_LIMIT: "0",
      }),
    ).toThrow("GATEWAY_REQUEST_LIMIT must be a positive safe integer");
  });

  it("rejects CORS entries that are not exact origins", () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentConfig,
        CORS_ORIGINS: "https://app.example.com/path",
      }),
    ).toThrow(
      "CORS_ORIGINS entries must be origins without paths or trailing slashes",
    );
  });

  it("requires production secrets and HTTPS app URLs", () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentConfig,
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://localhost/app",
        REDIS_URL: "redis://localhost",
        METRICS_TOKEN: "m".repeat(32),
        AUTH_ACCESS_TOKEN_SECRET: "a".repeat(32),
        APP_URL: "http://app.example.com",
        CORS_ORIGINS: "https://app.example.com",
        SMTP_HOST: "smtp.example.com",
        SMTP_FROM: "no-reply@example.com",
      }),
    ).toThrow("APP_URL must use HTTPS in production");
  });
});
