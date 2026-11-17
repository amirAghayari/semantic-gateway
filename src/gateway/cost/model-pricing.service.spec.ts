import type { ConfigService } from "@nestjs/config";
import { ModelPricingService } from "./model-pricing.service.js";

describe("ModelPricingService", () => {
  const createService = (values: Record<string, string | undefined> = {}) =>
    new ModelPricingService({
      get: (name: string, defaultValue?: string) =>
        values[name] ?? defaultValue,
    } as ConfigService);

  it("estimates cost from the built-in model price", () => {
    const service = createService();

    expect(service.estimate("gpt-4o-mini", 1_000_000, 1_000_000)).toBe(0.75);
  });

  it("uses configured rates when provided", () => {
    const service = createService({
      PROMPT_COST_PER_1M_TOKENS: "2",
      COMPLETION_COST_PER_1M_TOKENS: "4",
    });

    expect(service.estimate("unknown-model", 500_000, 500_000)).toBe(3);
  });

  it("returns null for unknown models without configured rates", () => {
    const service = createService();

    expect(service.estimate("unknown-model", 100, 100)).toBeNull();
  });
});
