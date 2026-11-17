import { tokenLimitOptions } from "./token-limit.js";

describe("tokenLimitOptions", () => {
  it("uses max_completion_tokens for reasoning models", () => {
    expect(tokenLimitOptions("gpt-5", 100)).toEqual({
      max_completion_tokens: 100,
    });
    expect(tokenLimitOptions("openai/o3-mini", 100)).toEqual({
      max_completion_tokens: 100,
    });
  });

  it("keeps max_tokens for chat models", () => {
    expect(tokenLimitOptions("gpt-4o-mini", 100)).toEqual({ max_tokens: 100 });
    expect(tokenLimitOptions("anthropic/claude-sonnet-4.6", 100)).toEqual({
      max_tokens: 100,
    });
  });
});
