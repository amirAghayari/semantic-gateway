import { UnauthorizedException } from "@nestjs/common";
import { jest, describe, it, expect } from "@jest/globals";
import type { ExecutionContext } from "@nestjs/common";
import type { JwtService } from "@nestjs/jwt";
import { AuthAccessGuard } from "./auth-access.guard.js";

describe("AuthAccessGuard", () => {
  const createContext = (authorization?: string) => {
    const request: {
      headers: Record<string, string>;
      user?: { sub: string };
    } = {
      headers: authorization ? { authorization } : {},
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as ExecutionContext;
    return { context, request };
  };

  it("verifies access tokens with the expected issuer, audience and algorithm", async () => {
    const verifyAsync = jest
      .fn<JwtService["verifyAsync"]>()
      .mockResolvedValue({ sub: "user-1" });
    const guard = new AuthAccessGuard({ verifyAsync } as unknown as JwtService);
    const { context, request } = createContext("Bearer valid.token.value");

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verifyAsync).toHaveBeenCalledWith("valid.token.value", {
      algorithms: ["HS256"],
      issuer: "semantic-gateway",
      audience: "semantic-gateway-api",
    });
    expect(request.user).toEqual({ sub: "user-1" });
  });

  it("rejects missing and invalid bearer tokens", async () => {
    const verifyAsync = jest
      .fn<JwtService["verifyAsync"]>()
      .mockRejectedValue(new Error("invalid token"));
    const guard = new AuthAccessGuard({ verifyAsync } as unknown as JwtService);

    await expect(
      guard.canActivate(createContext().context),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      guard.canActivate(createContext("Bearer invalid.token.value").context),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
