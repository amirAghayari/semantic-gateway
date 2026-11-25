import { Injectable } from "@nestjs/common";
import type { GatewayResult } from "../services/gateway.service.js";

// histogram buckets for request duration in seconds
const DURATION_BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60];

@Injectable()
export class GatewayMetricsService {
  private readonly requestCounts = new Map<string, number>();
  private readonly durationBucketCounts = new Map<number, number>();
  private durationCount = 0;
  private durationSumSeconds = 0;
  private promptTokens = 0;
  private completionTokens = 0;

  recordSuccess(result: GatewayResult, latencyMs: number): void {
    const cacheType = result.cacheType ?? "none";
    this.increment(this.requestCounts, `success|${result.source}|${cacheType}`);
    this.recordDuration(latencyMs);
  }

  recordFailure(latencyMs: number): void {
    this.increment(this.requestCounts, "failure|none|none");
    this.recordDuration(latencyMs);
  }

  recordProviderUsage(promptTokens: number, completionTokens: number): void {
    this.promptTokens += this.nonNegativeInteger(promptTokens);
    this.completionTokens += this.nonNegativeInteger(completionTokens);
  }

  /**
   * Renders Prometheus' text exposition format. Each metric family declares a
   * human-readable HELP description and its TYPE before its samples.
   */

  renderPrometheusMetrics(): string {
    const lines = [
      "# HELP semantic_gateway_requests_total Gateway requests by outcome and source.",
      "# TYPE semantic_gateway_requests_total counter",
    ];

    for (const [key, count] of this.requestCounts) {
      const [outcome, source, cacheType] = key.split("|");
      lines.push(
        `semantic_gateway_requests_total{outcome="${outcome}",source="${source}",cache_type="${cacheType}"} ${count}`,
      );
    }

    lines.push(
      "# HELP semantic_gateway_request_duration_seconds Request duration in seconds.",
      "# TYPE semantic_gateway_request_duration_seconds histogram",
    );
    for (const bucket of DURATION_BUCKETS) {
      const count = this.durationBucketCounts.get(bucket) ?? 0;
      lines.push(
        `semantic_gateway_request_duration_seconds_bucket{le="${bucket}"} ${count}`,
      );
    }
    lines.push(
      `semantic_gateway_request_duration_seconds_bucket{le="+Inf"} ${this.durationCount}`,
      `semantic_gateway_request_duration_seconds_sum ${this.durationSumSeconds}`,
      `semantic_gateway_request_duration_seconds_count ${this.durationCount}`,
      "# HELP semantic_gateway_prompt_tokens_total Prompt tokens reported by providers.",
      "# TYPE semantic_gateway_prompt_tokens_total counter",
      `semantic_gateway_prompt_tokens_total ${this.promptTokens}`,
      "# HELP semantic_gateway_completion_tokens_total Completion tokens reported by providers.",
      "# TYPE semantic_gateway_completion_tokens_total counter",
      `semantic_gateway_completion_tokens_total ${this.completionTokens}`,
    );

    return `${lines.join("\n")}\n`;
  }

  private recordDuration(latencyMs: number): void {
    const durationSeconds = Math.max(0, latencyMs) / 1000;
    this.durationCount += 1;
    this.durationSumSeconds += durationSeconds;
    for (const bucket of DURATION_BUCKETS) {
      if (durationSeconds <= bucket) {
        this.increment(this.durationBucketCounts, bucket);
      }
    }
  }

  private increment<TKey>(counts: Map<TKey, number>, key: TKey): void {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  private nonNegativeInteger(value: number): number {
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  }
}
