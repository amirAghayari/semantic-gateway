import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";

interface AccessTokenPayload {
  sub: string;
}

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  user?: AccessTokenPayload;
}

@Injectable()
export class AuthAccessGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string") {
      throw new UnauthorizedException("A valid access token is required");
    }

    const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(authorization);
    if (!match) {
      throw new UnauthorizedException("A valid access token is required");
    }

    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(match[1], {
        algorithms: ["HS256"],
        issuer: "semantic-gateway",
        audience: "semantic-gateway-api",
      });
      if (typeof payload.sub !== "string" || payload.sub.length === 0) {
        throw new UnauthorizedException("A valid access token is required");
      }
      request.user = { sub: payload.sub };
      return true;
    } catch {
      throw new UnauthorizedException("A valid access token is required");
    }
  }
}
