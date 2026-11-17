/**
 * OpenAI's reasoning models reject `max_tokens` and require
 * `max_completion_tokens`; older chat models only accept `max_tokens`.
 * OpenRouter model ids are namespaced (`openai/gpt-5`), so the final segment
 * decides which field to use.
 */
export function tokenLimitOptions(
  model: string,
  maxTokens: number,
): Record<string, number> {
  const name = model.toLowerCase().split("/").at(-1) ?? model;
  return /^(o1|o3|o4|gpt-5)/.test(name)
    ? { max_completion_tokens: maxTokens }
    : { max_tokens: maxTokens };
}
