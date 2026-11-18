import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ILLMProvider } from "../interfaces/llm-provider.interface.js";
import {
  getCompletionSettings,
  getEmbeddingModel,
} from "../config/gateway-models.config.js";
import { LlmProviderException } from "../errors/llm-provider.exception.js";
import type { ProviderModel } from "../interfaces/llm-provider.interface.js";
import { tokenLimitOptions } from "./token-limit.js";

const NON_CHAT_MODEL_PATTERN =
  /(text-embedding|dall-e|whisper|tts-|omni-moderation|sora)/i;

type EmbeddingResponse = { data?: Array<{ embedding?: unknown }> };
type ChatCompletionResponse = {
  choices?: Array<{
    message?: { content?: unknown };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

@Injectable()
export class OpenAiLlmProvider implements ILLMProvider {
  readonly providerName = "openai";
  private readonly apiKey: string;
  private readonly embeddingModel: string;
  private readonly completionSettings: ReturnType<typeof getCompletionSettings>;
  private readonly embeddingTimeoutMs: number;
  private readonly chatTimeoutMs: number;

  constructor(private readonly configService: ConfigService) {
    this.apiKey =
      this.configService.get<string>("OPENAI_API_KEY")?.trim() ?? "";
    this.embeddingModel = getEmbeddingModel(this.configService);
    this.completionSettings = getCompletionSettings(this.configService);
    this.embeddingTimeoutMs = this.getTimeout(
      "OPENAI_EMBEDDING_TIMEOUT_MS",
      30_000,
    );
    this.chatTimeoutMs = this.getTimeout("OPENAI_CHAT_TIMEOUT_MS", 60_000);
  }

  async generateEmbedding(text: string): Promise<number[]> {
    const response = await this.openAiRequest<EmbeddingResponse>(
      "/embeddings",
      {
        model: this.embeddingModel,
        input: text.trim().replace(/\n/g, " "),
      },
      this.embeddingTimeoutMs,
      this.requireApiKey(this.apiKey),
    );

    const embedding = response.data?.[0]?.embedding;
    if (
      !Array.isArray(embedding) ||
      embedding.length === 0 ||
      !embedding.every(
        (value): value is number =>
          typeof value === "number" && Number.isFinite(value),
      )
    ) {
      throw new LlmProviderException(
        "OpenAI returned an invalid embedding response",
        "openai",
      );
    }
    return embedding;
  }

  async chatCompletion(
    prompt: string,
    options: {
      systemPrompt?: string;
      temperature?: number;
      topP?: number;
      maxTokens?: number;
      model?: string;
      apiKey?: string;
    } = {},
  ): Promise<{
    content: string;
    promptTokens: number;
    completionTokens: number;
    finishReason: string | null;
  }> {
    const completion = await this.openAiRequest<ChatCompletionResponse>(
      "/chat/completions",
      {
        model: options.model ?? this.completionSettings.model,
        messages: [
          ...((options.systemPrompt ?? this.completionSettings.systemPrompt)
            ? [
                {
                  role: "system" as const,
                  content:
                    options.systemPrompt ??
                    this.completionSettings.systemPrompt,
                },
              ]
            : []),
          { role: "user", content: prompt },
        ],
        temperature: options.temperature ?? this.completionSettings.temperature,
        top_p: options.topP ?? this.completionSettings.topP,
        ...tokenLimitOptions(
          options.model ?? this.completionSettings.model,
          options.maxTokens ?? this.completionSettings.maxTokens,
        ),
      },
      this.chatTimeoutMs,
      this.requireApiKey(options.apiKey ?? this.apiKey),
    );

    const choice = completion.choices?.[0];
    if (!choice) {
      throw new LlmProviderException(
        "OpenAI returned no completion choices",
        "openai",
      );
    }
    const content = choice.message?.content;
    if (typeof content !== "string") {
      throw new LlmProviderException(
        "OpenAI returned invalid completion content",
        "openai",
      );
    }

    return {
      content,
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
      finishReason: choice.finish_reason ?? null,
    };
  }

  async listModels(apiKey: string): Promise<ProviderModel[]> {
    let response: Response;
    try {
      response = await fetch("https://api.openai.com/v1/models", {
        method: "GET",
        headers: { Authorization: `Bearer ${this.requireApiKey(apiKey)}` },
        signal: AbortSignal.timeout(this.chatTimeoutMs),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Network request failed";
      throw new LlmProviderException(
        `OpenAI network request failed: ${message}`,
        "openai",
        this.isTimeout(error) ? 504 : undefined,
        true,
      );
    }

    if (!response.ok) {
      throw new LlmProviderException(
        `OpenAI model listing failed with status ${response.status}`,
        "openai",
        response.status,
        response.status === 429 || response.status >= 500,
      );
    }
    try {
      const result = (await response.json()) as {
        data?: Array<{ id?: unknown }>;
      };
      return this.parseModels(result.data);
    } catch (error) {
      if (error instanceof LlmProviderException) throw error;
      throw new LlmProviderException(
        "OpenAI returned an invalid model list",
        "openai",
        response.status,
      );
    }
  }

  private getTimeout(key: string, defaultValue: number): number {
    const timeout = Number(
      this.configService.get<string | number>(key, defaultValue),
    );
    if (!Number.isFinite(timeout) || timeout <= 0) {
      throw new Error(`${key} must be a positive number`);
    }
    return timeout;
  }

  private isTimeout(error: unknown): boolean {
    return (
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    );
  }

  private async openAiRequest<T>(
    path: string,
    body: Record<string, unknown>,
    timeoutMs: number,
    apiKey: string,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`https://api.openai.com/v1${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Network request failed";
      throw new LlmProviderException(
        `OpenAI network request failed: ${message}`,
        "openai",
        this.isTimeout(error) ? 504 : undefined,
        true,
      );
    }

    if (!response.ok) {
      throw new LlmProviderException(
        `OpenAI API request failed with status ${response.status}`,
        "openai",
        response.status,
        response.status === 429 || response.status >= 500,
      );
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new LlmProviderException(
        "OpenAI returned an invalid JSON response",
        "openai",
        response.status,
      );
    }
  }

  private requireApiKey(apiKey: string | undefined): string {
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY is not configured");
    }
    return apiKey;
  }

  private parseModels(
    data: Array<{ id?: unknown }> | undefined,
  ): ProviderModel[] {
    if (!Array.isArray(data)) {
      throw new LlmProviderException(
        "OpenAI returned an invalid model list",
        "openai",
      );
    }
    return data
      .map((item) => item.id)
      .filter((id): id is string => typeof id === "string")
      .filter((id) => !NON_CHAT_MODEL_PATTERN.test(id))
      .map((id) => ({ id }))
      .sort((left, right) => left.id.localeCompare(right.id));
  }
}
