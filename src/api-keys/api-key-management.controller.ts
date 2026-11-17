import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthAccessGuard } from "../auth/guards/auth-access.guard.js";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/decorators/current-user.decorator.js";
import type { Response } from "express";
import { ApiKeyManagementService } from "./api-key-management.service.js";
import { CreateApiKeyDto } from "./dtos/create-api-key.dto.js";

@ApiTags("API keys")
@ApiBearerAuth()
@UseGuards(AuthAccessGuard)
@Controller("tenants/:tenantId/api-keys")
export class ApiKeyManagementController {
  constructor(private readonly apiKeys: ApiKeyManagementService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List API keys for a workspace" })
  list(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query("limit", new DefaultValuePipe(100), ParseIntPipe) limit: number,
  ) {
    return this.apiKeys.list(tenantId, user.sub, limit);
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
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateApiKeyDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader("Cache-Control", "no-store");
    return this.apiKeys.create(tenantId, user.sub, body);
  }

  @Delete(":keyId")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke an API key" })
  revoke(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("keyId", ParseUUIDPipe) keyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.apiKeys.revoke(tenantId, keyId, user.sub);
  }
}
