import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";

@Injectable()
export class MetricsAuthGuard implements CanActivate {
  private readonly token: string | undefined;
  private readonly isProduction: boolean;

  constructor(config: ConfigService) {
    this.token = config.get<string>("METRICS_TOKEN");
    this.isProduction = config.get<string>("NODE_ENV") === "production";
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.token) {
      if (this.isProduction) {
        throw new ServiceUnavailableException(
          "Metrics access is not configured",
        );
      }
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string") {
      throw new UnauthorizedException("Metrics authorization is required");
    }
    const [scheme, providedToken, extra] = authorization.split(" ");
    if (
      scheme !== "Bearer" ||
      !providedToken ||
      extra !== undefined ||
      !this.safeEqual(providedToken, this.token)
    ) {
      throw new UnauthorizedException("Metrics authorization is invalid");
    }
    return true;
  }

  private safeEqual(provided: string, expected: string): boolean {
    const providedBytes = Buffer.from(provided);
    const expectedBytes = Buffer.from(expected);
    return (
      providedBytes.length === expectedBytes.length &&
      timingSafeEqual(providedBytes, expectedBytes)
    );
  }
}
