import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

interface ModelPrice {
  inputPer1M: number;
  outputPer1M: number;
}

/**
 * Default public list prices in USD per 1M tokens. They are intentionally
 * conservative defaults: production deployments should override them through
 * PROMPT_COST_PER_1M_TOKENS and COMPLETION_COST_PER_1M_TOKENS.
 */
const DEFAULT_PRICING: Record<string, ModelPrice> = {
  "gpt-4o-mini": { inputPer1M: 0.15, outputPer1M: 0.6 },
  "gpt-4o": { inputPer1M: 2.5, outputPer1M: 10 },
  "anthropic/claude-3.5-sonnet": { inputPer1M: 3, outputPer1M: 15 },
};

@Injectable()
export class ModelPricingService {
  private readonly promptCostPer1M?: number;
  private readonly completionCostPer1M?: number;

  constructor(config: ConfigService) {
    this.promptCostPer1M = this.optionalRate(
      config.get<string | number>("PROMPT_COST_PER_1M_TOKENS"),
    );
    this.completionCostPer1M = this.optionalRate(
      config.get<string | number>("COMPLETION_COST_PER_1M_TOKENS"),
    );
  }

  estimate(
    model: string,
    promptTokens: number,
    completionTokens: number,
  ): number {
    const defaults = DEFAULT_PRICING[model] ?? {
      inputPer1M: 0,
      outputPer1M: 0,
    };
    const inputRate = this.promptCostPer1M ?? defaults.inputPer1M;
    const outputRate = this.completionCostPer1M ?? defaults.outputPer1M;
    const safePromptTokens = this.nonNegative(promptTokens);
    const safeCompletionTokens = this.nonNegative(completionTokens);

    return Number(
      (
        (safePromptTokens / 1_000_000) * inputRate +
        (safeCompletionTokens / 1_000_000) * outputRate
      ).toFixed(6),
    );
  }

  private optionalRate(value: string | number | undefined): number | undefined {
    if (value === undefined || value === "") return undefined;
    const rate = Number(value);
    return Number.isFinite(rate) && rate >= 0 ? rate : undefined;
  }

  private nonNegative(value: number): number {
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }
}
