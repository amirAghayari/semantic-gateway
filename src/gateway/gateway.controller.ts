import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { GatewayQueryDto } from "./dtos/gateway-query.dto.js";
import { GatewayService } from "./gateway.service.js";
import { ApiKeyGuard, type GatewayIdentity } from "./api-key.guard.js";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from "@nestjs/swagger";
import { BadRequestException } from "@nestjs/common";

interface GatewayRequest {
  gatewayIdentity: GatewayIdentity;
}

@ApiTags("Gateway")
@Controller("gateway")
export class GatewayController {
  constructor(private readonly gatewayService: GatewayService) {}

  @Post("query")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  @UseGuards(ApiKeyGuard)
  @ApiSecurity("api-key")
  @ApiOperation({
    summary: "Process LLM prompt via Semantic Cache or Provider",
  })
  @ApiBody({
    type: GatewayQueryDto,
    required: true,
    description:
      "Send a JSON object with `prompt` and optionally a connected `provider` and `model`. Unknown fields are rejected.",
  })
  @ApiResponse({ status: 200, description: "Query processed successfully." })
  @ApiBadRequestResponse({
    description:
      "Invalid prompt, unsupported provider/model selection, or unknown request fields.",
  })
  @ApiResponse({ status: 401, description: "Missing or invalid API key." })
  processQuery(@Body() body: GatewayQueryDto, @Req() request: GatewayRequest) {
    if (body.model && !body.provider) {
      throw new BadRequestException(
        "Provider must be specified when selecting a model",
      );
    }
    return this.gatewayService.processRequest(
      body.prompt,
      request.gatewayIdentity,
      { provider: body.provider, model: body.model },
    );
  }
}
