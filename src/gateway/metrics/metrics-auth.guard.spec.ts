import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MetricsAuthGuard } from "./metrics-auth.guard.js";

describe("MetricsAuthGuard", () => {
  const createGuard = (values: Record<string, string>) =>
    new MetricsAuthGuard({
      get: (name: string) => values[name],
    } as unknown as ConfigService);
  const createContext = (authorization?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { authorization },
        }),
      }),
    }) as ExecutionContext;

  it("allows local metrics without a token outside production", () => {
    const guard = createGuard({ NODE_ENV: "development" });

    expect(guard.canActivate(createContext())).toBe(true);
  });

  it("requires the configured bearer token", () => {
    const guard = createGuard({
      NODE_ENV: "production",
      METRICS_TOKEN: "a-secure-metrics-token",
    });

    expect(() => guard.canActivate(createContext("Bearer incorrect"))).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      guard.canActivate(createContext("Bearer a-secure-metrics-token extra")),
    ).toThrow(UnauthorizedException);
    expect(
      guard.canActivate(createContext("Bearer a-secure-metrics-token")),
    ).toBe(true);
  });

  it("fails closed when production metrics access is not configured", () => {
    const guard = createGuard({ NODE_ENV: "production" });

    expect(() => guard.canActivate(createContext())).toThrow(
      ServiceUnavailableException,
    );
  });
});
