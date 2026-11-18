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

const NON_CHAT_MODEL_PATTERN = /embedding/i;

type EmbeddingResponse = {
  data?: Array<{ embedding?: unknown }>;
};

type ChatCompletionResponse = {
  choices?: Array<{
    message?: { content?: unknown };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

@Injectable()
export class OpenRouterLlmProvider implements ILLMProvider {
  readonly providerName = "openrouter";
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly siteUrl: string;
  private readonly siteName: string;
  private readonly embeddingModel: string;
  private readonly completionSettings: ReturnType<typeof getCompletionSettings>;
  private readonly embeddingTimeoutMs: number;
  private readonly chatTimeoutMs: number;

  constructor(private readonly configService: ConfigService) {
    this.apiKey =
      this.configService.get<string>("OPENROUTER_API_KEY")?.trim() ?? "";
    this.baseUrl = this.configService
      .get<string>("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
      .replace(/\/+$/, "");
    this.siteUrl = this.configService
      .get<string>("OPENROUTER_SITE_URL", "")
      .trim();
    this.siteName = this.configService.get<string>(
      "OPENROUTER_SITE_NAME",
      "openrouter",
    );
    this.embeddingModel = getEmbeddingModel(this.configService);
    this.embeddingTimeoutMs = this.getTimeout(
      "OPENROUTER_EMBEDDING_TIMEOUT_MS",
      30_000,
    );
    this.chatTimeoutMs = this.getTimeout("OPENROUTER_CHAT_TIMEOUT_MS", 60_000);
    this.completionSettings = getCompletionSettings(this.configService);
  }

  async generateEmbedding(text: string): Promise<number[]> {
    const response = await this.openRouterRequest<EmbeddingResponse>(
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
        "OpenRouter returned an invalid embedding response",
        "openrouter",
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
    const completion = await this.openRouterRequest<ChatCompletionResponse>(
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
        "OpenRouter returned no completion choices",
        "openrouter",
      );
    }
    const content = choice.message?.content;
    if (typeof content !== "string") {
      throw new LlmProviderException(
        "OpenRouter returned invalid completion content",
        "openrouter",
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
    let validationResponse: Response;
    try {
      validationResponse = await fetch(`${this.baseUrl}/auth/key`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.requireApiKey(apiKey)}`,
          "X-OpenRouter-Title": this.siteName,
          ...(this.siteUrl ? { "HTTP-Referer": this.siteUrl } : {}),
        },
        signal: AbortSignal.timeout(this.chatTimeoutMs),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Network request failed";
      throw new LlmProviderException(
        `OpenRouter network request failed: ${message}`,
        "openrouter",
        this.isTimeout(error) ? 504 : undefined,
        true,
      );
    }
    if (!validationResponse.ok) {
      throw new LlmProviderException(
        `OpenRouter rejected the API key with status ${validationResponse.status}`,
        "openrouter",
        validationResponse.status,
        validationResponse.status === 429 || validationResponse.status >= 500,
      );
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.requireApiKey(apiKey)}`,
          "X-OpenRouter-Title": this.siteName,
          ...(this.siteUrl ? { "HTTP-Referer": this.siteUrl } : {}),
        },
        signal: AbortSignal.timeout(this.chatTimeoutMs),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Network request failed";
      throw new LlmProviderException(
        `OpenRouter network request failed: ${message}`,
        "openrouter",
        this.isTimeout(error) ? 504 : undefined,
        true,
      );
    }

    if (!response.ok) {
      throw new LlmProviderException(
        `OpenRouter model listing failed with status ${response.status}`,
        "openrouter",
        response.status,
        response.status === 429 || response.status >= 500,
      );
    }
    try {
      const result = (await response.json()) as {
        data?: Array<{ id?: unknown }>;
      };
      if (!Array.isArray(result.data)) {
        throw new LlmProviderException(
          "OpenRouter returned an invalid model list",
          "openrouter",
        );
      }
      return result.data
        .map((item) => item.id)
        .filter((id): id is string => typeof id === "string")
        .filter((id) => !NON_CHAT_MODEL_PATTERN.test(id))
        .map((id) => ({ id }))
        .sort((left, right) => left.id.localeCompare(right.id));
    } catch (error) {
      if (error instanceof LlmProviderException) throw error;
      throw new LlmProviderException(
        "OpenRouter returned an invalid model list",
        "openrouter",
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

  private async openRouterRequest<T>(
    endpoint: string,
    body: Record<string, unknown>,
    timeoutMs: number,
    apiKey: string,
  ): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "X-OpenRouter-Title": this.siteName,
    };
    if (this.siteUrl) headers["HTTP-Referer"] = this.siteUrl;

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${endpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Network request failed";
      throw new LlmProviderException(
        `OpenRouter network request failed: ${message}`,
        "openrouter",
        this.isTimeout(error) ? 504 : undefined,
        true,
      );
    }

    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      throw new LlmProviderException(
        `OpenRouter API request failed with status ${response.status}`,
        "openrouter",
        response.status,
        retryable,
      );
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new LlmProviderException(
        "OpenRouter returned an invalid JSON response",
        "openrouter",
        response.status,
      );
    }
  }

  private requireApiKey(apiKey: string | undefined): string {
    if (!apiKey) {
      throw new Error("OPENROUTER_API_KEY is not configured");
    }
    return apiKey;
  }
}
