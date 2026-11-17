import { ForbiddenException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { OriginGuard } from "./origin.guard.js";

const createContext = (origin?: string) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ headers: origin ? { origin } : {} }),
    }),
  }) as never;

const createGuard = (values: Record<string, string | undefined> = {}) =>
  new OriginGuard({
    get: (name: string, defaultValue?: string) => values[name] ?? defaultValue,
  } as unknown as ConfigService);

describe("OriginGuard", () => {
  it("allows requests without an Origin header", () => {
    expect(
      createGuard({ CORS_ORIGINS: "https://app.example.com" }).canActivate(
        createContext(),
      ),
    ).toBe(true);
  });

  it("allows an origin from CORS_ORIGINS or APP_URL", () => {
    const guard = createGuard({
      CORS_ORIGINS: "https://app.example.com,https://admin.example.com",
      APP_URL: "https://api.example.com",
    });

    expect(guard.canActivate(createContext("https://app.example.com"))).toBe(
      true,
    );
    expect(guard.canActivate(createContext("https://api.example.com"))).toBe(
      true,
    );
  });

  it("rejects an unknown browser origin", () => {
    const guard = createGuard({ CORS_ORIGINS: "https://app.example.com" });

    expect(() =>
      guard.canActivate(createContext("https://attacker.example.com")),
    ).toThrow(ForbiddenException);
  });

  it("does not block when no origins are configured outside production", () => {
    expect(
      createGuard().canActivate(createContext("https://any.example")),
    ).toBe(true);
  });
});
