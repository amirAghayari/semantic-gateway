import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ILLMProvider } from "../interfaces/llm-provider.interface";
import {
  getCompletionSettings,
  getEmbeddingModel,
} from "../gateway-models.config.js";

@Injectable()
export class OpenAiLlmProvider implements ILLMProvider {
  private readonly apiKey: string;
  private readonly embeddingModel: string;
  private readonly completionSettings: ReturnType<typeof getCompletionSettings>;

  constructor(private readonly configService: ConfigService) {
    this.apiKey = this.configService.get<string>("OPENAI_API_KEY", "");
    this.embeddingModel = getEmbeddingModel(this.configService);
    this.completionSettings = getCompletionSettings(this.configService);
  }

  async generateEmbedding(text: string): Promise<number[]> {
    const response = await this.openAiRequest<{
      data: Array<{ embedding: number[] }>;
    }>("/embeddings", {
      model: this.embeddingModel,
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
  ) : Promise<{
    content: string;
    promptTokens: number;
    completionTokens: number;
  }> {
    const completion = await this.openAiRequest<{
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

  private async openAiRequest<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`https://api.openai.com/v1${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw new Error(
        `OpenAI API request failed: ${response.status} ${response.statusText}`,
      );
    }

    return response.json() as Promise<T>;
  }
}
