import { GatewayMetricsService } from "./gateway-metrics.service.js";

describe("GatewayMetricsService", () => {
  it("exports request latency and token usage in Prometheus format", () => {
    const metrics = new GatewayMetricsService();
    metrics.recordSuccess(
      {
        source: "cache",
        cacheType: "semantic",
        similarity: 0.95,
        response: "cached",
        latencyMs: 800,
      },
      800,
    );
    metrics.recordFailure(1200);
    metrics.recordProviderUsage(12, 34);
    metrics.recordProviderUsage(-1, 2.5);

    const output = metrics.renderPrometheusMetrics();

    expect(output).toContain(
      'semantic_gateway_requests_total{outcome="success",source="cache",cache_type="semantic"} 1',
    );
    expect(output).toContain(
      'semantic_gateway_request_duration_seconds_bucket{le="1"} 1',
    );
    expect(output).toContain(
      'semantic_gateway_request_duration_seconds_bucket{le="2.5"} 2',
    );
    expect(output).toContain("semantic_gateway_prompt_tokens_total 12");
    expect(output).toContain("semantic_gateway_completion_tokens_total 34");
  });
});
