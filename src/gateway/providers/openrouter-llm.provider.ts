import { Injectable } from "@nestjs/common";
import { ILLMProvider } from "../interfaces/llm-provider.interface";
import { getCompletionSettings } from "../gateway-models.config";
import { ConfigService } from "@nestjs/config";

@Injectable()
export class OpenRouterLlmProvider implements ILLMProvider {
  private readonly apiKey: string;
  private readonly siteUrl: string;
  private readonly siteName: string;
  private readonly embeddingModel: string;
  private readonly completionSettings: ReturnType<typeof getCompletionSettings>;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.get("OPENROUTER_API_KEY");

    if (!apiKey) {
      throw new Error(
        "OPENROUTER_API_KEY is not set. Please set it in your environment variables.",
      );
    }

    this.apiKey = apiKey;
    this.siteUrl = this.configService.get(
      "OPENROUTER_SITE_URL",
      "https://openrouter.ai",
    );
    this.siteName = this.configService.get(
      "OPENROUTER_SITE_NAME",
      "openrouter",
    );
    this.embeddingModel = this.configService.get(
      "OPENROUTER_EMBEDDING_MODEL",
      "text-embedding-3-small",
    );
    this.completionSettings = getCompletionSettings(this.configService);
  }

  async generateEmbedding(text: string): Promise<number[]> {
    const response = await this.openRouterRequest<{
      data: Array<{ embedding: number[] }>;
    }>("/embeddings", {
      model: this.embeddingModel || "text-embedding-3-small",
      input: text.trim().replace(/\n/g, " "),
    });
    return response.data[0].embedding;
  }

  async chatCompletion(
    prompt: string,
    options: {
      systemPrompt?: string;
      temperature?: number;
      topP?: number;
    } = {},
  ): Promise<{
    content: string;
    promptTokens: number;
    completionTokens: number;
  }> {
    const completion = await this.openRouterRequest<{
      choices: Array<{ message: { content: string | null } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    }>("/chat/completions", {
      model: this.completionSettings.model,
      messages: [
        ...((options.systemPrompt ?? this.completionSettings.systemPrompt)
          ? [
              {
                role: "system" as const,
                content:
                  options.systemPrompt ?? this.completionSettings.systemPrompt,
              },
            ]
          : []),
        { role: "user", content: prompt },
      ],
      temperature: options.temperature ?? this.completionSettings.temperature,
      top_p: options.topP ?? this.completionSettings.topP,
    });

    return {
      content: completion.choices[0].message.content || "",
      promptTokens: completion.usage?.prompt_tokens || 0,
      completionTokens: completion.usage?.completion_tokens || 0,
    };
  }

  private async openRouterRequest<T>(
    endpoint: string,
    body: Record<string, any>,
  ): Promise<T> {
    const response = await fetch(`${this.siteUrl}/v1/${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
        "X-Title": this.siteName,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `OpenRouter API request failed with status ${response.status}: ${errorText}`,
      );
    }

    const data = (await response.json()) as Promise<T>;
    return data;
  }
}
