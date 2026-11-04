export interface ILLMProvider {
  generateEmbedding(text: string): Promise<number[]>;
  chatCompletion(
    prompt: string,
    options?: {
      systemPrompt?: string;
      temperature?: number;
      topP?: number;
    },
  ): Promise<{
    content: string;
    promptTokens: number;
    completionTokens: number;
  }>;
}

export const LLM_PROVIDER = Symbol("LLM_PROVIDER");
