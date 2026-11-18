import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthAccessGuard } from "../../auth/guards/auth-access.guard.js";
import { AuthRateLimitGuard } from "../../auth/guards/auth-rate-limit.guard.js";
import { AuthRateLimit } from "../../auth/decorators/auth-rate-limit.decorator.js";
import {
  CurrentUser,
  type AuthenticatedUser,
} from "../../auth/decorators/current-user.decorator.js";
import { parseCompletionProvider } from "../../gateway/providers/completion-provider.registry.js";
import { ConnectProviderDto } from "../dtos/connect-provider.dto.js";
import { SetDefaultModelDto } from "../dtos/set-default-model.dto.js";
import { ProviderCredentialsService } from "../services/provider-credentials.service.js";

/**
 * Workspace-owned provider credentials. These keep working when the member that
 * connected them leaves the workspace, unlike personal credentials.
 */
@ApiTags("Workspace provider credentials")
@ApiBearerAuth()
@UseGuards(AuthAccessGuard, AuthRateLimitGuard)
@Controller("tenants/:tenantId/provider-credentials")
export class TenantProviderCredentialsController {
  constructor(private readonly credentials: ProviderCredentialsService) {}

  @Get()
  @AuthRateLimit({ limit: 60, windowSeconds: 60 })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List workspace-level LLM providers" })
  list(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.credentials.listForTenant(tenantId, user.sub);
  }

  @Put(":provider")
  @AuthRateLimit({ limit: 5, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Connect or replace a workspace provider API key",
    description:
      "Validates the key against the provider and stores it encrypted. Only workspace owners and admins can manage credentials.",
  })
  @ApiResponse({ status: 200, description: "Provider connected." })
  connect(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ConnectProviderDto,
  ) {
    return this.credentials.connectForTenant(
      tenantId,
      user.sub,
      parseCompletionProvider(provider),
      body.apiKey,
    );
  }

  @Get(":provider/models")
  @AuthRateLimit({ limit: 20, windowSeconds: 5 * 60 })
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "List models available to the workspace provider key",
  })
  listModels(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.credentials.listModelsForTenant(
      tenantId,
      user.sub,
      parseCompletionProvider(provider),
    );
  }

  @Patch(":provider/default-model")
  @AuthRateLimit({ limit: 20, windowSeconds: 5 * 60 })
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Set a workspace provider's default model" })
  setDefaultModel(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SetDefaultModelDto,
  ) {
    return this.credentials.setDefaultModelForTenant(
      tenantId,
      user.sub,
      parseCompletionProvider(provider),
      body.model,
    );
  }

  @Delete(":provider")
  @AuthRateLimit({ limit: 60, windowSeconds: 60 })
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Disconnect a workspace provider and delete its key",
  })
  disconnect(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.credentials.disconnectForTenant(
      tenantId,
      user.sub,
      parseCompletionProvider(provider),
    );
  }
}
