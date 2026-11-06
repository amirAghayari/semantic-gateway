import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AuthAccessGuard } from "../auth/auth-access.guard.js";
import { ApiKeyManagementService } from "./api-key-management.service.js";
import { CreateApiKeyDto } from "./dtos/create-api-key.dto.js";

type AuthenticatedRequest = Request & { user?: { sub: string } };

@ApiTags("API keys")
@ApiBearerAuth()
@UseGuards(AuthAccessGuard)
@Controller("tenants/:tenantId/api-keys")
export class ApiKeyManagementController {
  constructor(private readonly apiKeys: ApiKeyManagementService) {}

  @Get()
  @ApiOperation({ summary: "List API keys for a workspace" })
  list(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.apiKeys.list(tenantId, this.getUserId(request));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Create an API key; the secret is shown once" })
  async create(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateApiKeyDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader("Cache-Control", "no-store");
    return this.apiKeys.create(tenantId, this.getUserId(request), body);
  }

  @Delete(":keyId")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke an API key" })
  revoke(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("keyId", ParseUUIDPipe) keyId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.apiKeys.revoke(tenantId, keyId, this.getUserId(request));
  }

  private getUserId(request: AuthenticatedRequest): string {
    if (!request.user?.sub) {
      throw new UnauthorizedException("An authenticated user is required");
    }
    return request.user.sub;
  }
}
