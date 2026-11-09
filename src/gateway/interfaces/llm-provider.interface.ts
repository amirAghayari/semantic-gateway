export interface ILLMProvider {
  readonly providerName: string;
  generateEmbedding(text: string): Promise<number[]>;
  chatCompletion(
    prompt: string,
    options?: {
      systemPrompt?: string;
      temperature?: number;
      topP?: number;
      maxTokens?: number;
    },
  ): Promise<{
    content: string;
    promptTokens: number;
    completionTokens: number;
    finishReason: string | null;
  }>;
}

export const LLM_PROVIDER = Symbol("LLM_PROVIDER");
