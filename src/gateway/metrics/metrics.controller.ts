import { Controller, Get, Res, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { GatewayMetricsService } from "./gateway-metrics.service.js";
import { MetricsAuthGuard } from "./metrics-auth.guard.js";

@Controller("metrics")
@ApiTags("Metrics")
@ApiBearerAuth()
@UseGuards(MetricsAuthGuard)
export class MetricsController {
  constructor(private readonly metrics: GatewayMetricsService) {}

  @Get()
  @ApiOperation({
    summary: "Get Prometheus metrics",
    description:
      "Returns gateway metrics in Prometheus text exposition format. Use the METRICS_TOKEN as a Bearer token when metrics authentication is enabled.",
  })
  @ApiProduces("text/plain")
  @ApiOkResponse({
    description: "Prometheus metrics",
    schema: { type: "string" },
  })
  @ApiResponse({ status: 401, description: "Missing or invalid metrics token" })
  @ApiResponse({
    status: 503,
    description: "Metrics access is not configured in production",
  })
  render(@Res() response: Response): void {
    response
      .status(200)
      .setHeader("Cache-Control", "no-store")
      .type("text/plain; version=0.0.4; charset=utf-8")
      .send(this.metrics.renderPrometheusMetrics());
  }
}
