//  strategy pattern for LLM providers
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
      model?: string;
      apiKey?: string;
    },
  ): Promise<{
    content: string;
    promptTokens: number;
    completionTokens: number;
    finishReason: string | null;
  }>;
}

export interface ProviderModel {
  id: string;
}

export interface ICompletionProvider {
  readonly providerName: string;
  chatCompletion(
    prompt: string,
    options: {
      systemPrompt?: string;
      temperature?: number;
      topP?: number;
      maxTokens?: number;
      model?: string;
      apiKey?: string;
    },
  ): ReturnType<ILLMProvider["chatCompletion"]>;
  listModels(apiKey: string): Promise<ProviderModel[]>;
}

export const LLM_PROVIDER = Symbol("LLM_PROVIDER");
