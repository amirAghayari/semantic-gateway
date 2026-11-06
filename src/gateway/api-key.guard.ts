import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";

export interface GatewayIdentity {
  apiKeyId: string;
  tenantId: string | null;
  cacheScope: string;
}

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  gatewayIdentity?: GatewayIdentity;
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const providedKey = request.headers["x-api-key"];

    if (typeof providedKey !== "string" || providedKey.length < 32) {
      throw new UnauthorizedException("A valid API key is required");
    }

    const keyHash = createHash("sha256").update(providedKey).digest("hex");
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      select: {
        id: true,
        isActive: true,
        tenantId: true,
        cacheScope: true,
        expiresAt: true,
        revokedAt: true,
      },
    });

    if (
      !apiKey?.isActive ||
      apiKey.revokedAt !== null ||
      (apiKey.expiresAt !== null && apiKey.expiresAt <= new Date())
    ) {
      throw new UnauthorizedException("A valid API key is required");
    }

    request.gatewayIdentity = {
      apiKeyId: apiKey.id,
      tenantId: apiKey.tenantId,
      cacheScope: apiKey.cacheScope,
    };
    return true;
  }
}
