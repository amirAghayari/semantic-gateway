import { Test } from "@nestjs/testing";
import { PrismaService } from "./infrastructure/prisma/prisma.service.js";
import { RedisService } from "./infrastructure/redis/redis.service.js";

describe("AppModule", () => {
  beforeAll(() => {
    Object.assign(process.env, {
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://localhost/test",
      REDIS_URL: "redis://localhost:6379",
      LLM_PROVIDER: "openai",
      OPENAI_API_KEY: "test-key",
      AUTH_ACCESS_TOKEN_SECRET: "a".repeat(32),
      PROVIDER_CREDENTIAL_ENCRYPTION_KEY: "b".repeat(64),
      LOG_PRETTY: "false",
      STORE_PROMPTS: "false",
      CACHE_SCOPE: "private",
      COOKIE_SAME_SITE: "strict",
      TRUST_PROXY: "0",
      SWAGGER_ENABLED: "false",
      API_PUBLIC_URL: "http://localhost:3000",
    });
  });

  it("resolves the full dependency graph", async () => {
    // Import after setting process.env because ConfigModule validates eagerly
    // when the application module is evaluated.
    const { AppModule } = await import("./app.module.js");

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(RedisService)
      .useValue({
        get: async () => null,
        set: async () => undefined,
        delete: async () => undefined,
        incrementWithExpiry: async () => ({ count: 1, ttlSeconds: 60 }),
        ping: async () => undefined,
      })
      .compile();

    expect(moduleRef).toBeDefined();
  });
});
