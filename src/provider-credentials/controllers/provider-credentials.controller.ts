import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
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
import {
  parseCompletionProvider,
  type CompletionProviderName,
} from "../../gateway/providers/completion-provider.registry.js";
import { ConnectProviderDto } from "../dtos/connect-provider.dto.js";
import { SetDefaultModelDto } from "../dtos/set-default-model.dto.js";
import { ProviderCredentialsService } from "../services/provider-credentials.service.js";

@ApiTags("Provider credentials")
@ApiBearerAuth()
@UseGuards(AuthAccessGuard, AuthRateLimitGuard)
@Controller("me/provider-credentials")
export class ProviderCredentialsController {
  constructor(private readonly credentials: ProviderCredentialsService) {}

  @Get()
  @AuthRateLimit({ limit: 60, windowSeconds: 60 })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List connected LLM providers" })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.credentials.list(user.sub);
  }

  @Put(":provider")
  @AuthRateLimit({ limit: 5, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Connect or replace a provider API key",
    description:
      "Validates the key against the provider and stores it encrypted. The secret is never returned.",
  })
  @ApiResponse({ status: 200, description: "Provider connected." })
  connect(
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ConnectProviderDto,
  ) {
    return this.credentials.connect(
      user.sub,
      parseCompletionProvider(provider),
      body.apiKey,
    );
  }

  @Get(":provider/models")
  @AuthRateLimit({ limit: 20, windowSeconds: 5 * 60 })
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "List models available to a connected provider key",
  })
  listModels(
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.credentials.listModels(
      user.sub,
      parseCompletionProvider(provider),
    );
  }

  @Patch(":provider/default-model")
  @AuthRateLimit({ limit: 20, windowSeconds: 5 * 60 })
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Set a connected provider's default model" })
  setDefaultModel(
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SetDefaultModelDto,
  ) {
    return this.credentials.setDefaultModel(
      user.sub,
      parseCompletionProvider(provider),
      body.model,
    );
  }

  @Delete(":provider")
  @AuthRateLimit({ limit: 60, windowSeconds: 60 })
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Disconnect a provider and delete its API key" })
  disconnect(
    @Param("provider") provider: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.credentials.disconnect(
      user.sub,
      parseCompletionProvider(provider),
    );
  }
}
