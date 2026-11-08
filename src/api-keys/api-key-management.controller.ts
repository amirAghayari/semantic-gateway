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
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AuthAccessGuard } from "../auth/guards/auth-access.guard.js";
import { ApiKeyManagementService } from "./api-key-management.service.js";
import { CreateApiKeyDto } from "./dtos/create-api-key.dto.js";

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
    @Req() request: Request,
  ) {
    return this.apiKeys.list(tenantId, this.getUserId(request));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Create an API key; the secret is shown once" })
  @ApiResponse({
    status: 201,
    description: "API key created; the secret is returned once.",
  })
  @ApiConflictResponse({
    description: "Workspace has reached its active API key limit.",
  })
  @ApiResponse({
    status: 429,
    description: "API key creation rate limit reached.",
  })
  async create(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Req() request: Request,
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
    @Req() request: Request,
  ) {
    return this.apiKeys.revoke(tenantId, keyId, this.getUserId(request));
  }

  private getUserId(request: Request): string {
    if (!request.user?.sub) {
      throw new UnauthorizedException("An authenticated user is required");
    }
    return request.user.sub;
  }
}
