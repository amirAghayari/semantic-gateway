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
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from "@nestjs/swagger";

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
  @ApiResponse({ status: 200, description: "Query processed successfully." })
  @ApiResponse({ status: 400, description: "Invalid input DTO." })
  @ApiResponse({ status: 401, description: "Missing or invalid API key." })
  processQuery(@Body() body: GatewayQueryDto, @Req() request: GatewayRequest) {
    return this.gatewayService.processRequest(
      body.prompt,
      request.gatewayIdentity,
    );
  }
}
