import { Controller, Get, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { GatewayMetricsService } from "./gateway-metrics.service.js";
import { MetricsAuthGuard } from "./metrics-auth.guard.js";

@Controller("metrics")
@UseGuards(MetricsAuthGuard)
export class MetricsController {
  constructor(private readonly metrics: GatewayMetricsService) {}

  @Get()
  render(@Res() response: Response): void {
    response
      .status(200)
      .setHeader("Cache-Control", "no-store")
      .type("text/plain; version=0.0.4; charset=utf-8")
      .send(this.metrics.renderPrometheusMetrics());
  }
}
