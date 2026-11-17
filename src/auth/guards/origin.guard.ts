import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request } from "express";

/**
 * Cookie-authenticated endpoints (refresh/logout) are vulnerable to CSRF when
 * the refresh cookie uses SameSite=None for a cross-site frontend. Rejecting
 * state-changing browser requests from unknown origins closes that gap without
 * requiring a token exchange. Non-browser clients that send no Origin header
 * are unaffected.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowedOrigins: Set<string>;

  constructor(config: ConfigService) {
    const origins = new Set<string>();
    for (const configured of String(
      config.get<string>("CORS_ORIGINS", ""),
    ).split(",")) {
      const origin = configured.trim();
      if (origin) origins.add(origin);
    }
    const appUrl = config.get<string>("APP_URL");
    if (appUrl) {
      try {
        origins.add(new URL(appUrl).origin);
      } catch {
        // APP_URL is validated during configuration loading.
      }
    }
    this.allowedOrigins = origins;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.origin;
    const origin = Array.isArray(header) ? header[0] : header;
    if (!origin) return true;
    if (this.allowedOrigins.size === 0 || this.allowedOrigins.has(origin)) {
      return true;
    }
    throw new ForbiddenException("Request origin is not allowed");
  }
}
