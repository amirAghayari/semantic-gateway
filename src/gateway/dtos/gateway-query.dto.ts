import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";

export class GatewayQueryDto {
  @ApiProperty({
    type: String,
    required: true,
    example: "What is semantic caching in LLM gateways?",
    description:
      "Prompt to process. Leading and trailing whitespace is removed.",
    minLength: 1,
    maxLength: 4000,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString({ message: "Prompt must be a string" })
  @IsNotEmpty({ message: "Prompt cannot be empty" })
  @MaxLength(4000, { message: "Prompt is too long (max 4000 characters)" })
  prompt!: string;

  @ApiProperty({
    type: String,
    required: false,
    enum: ["openai", "openrouter"],
    description:
      "Optional connected provider. If omitted, the server's configured default provider is used.",
  })
  @IsOptional()
  @IsString()
  @IsIn(["openai", "openrouter"], {
    message: "Provider must be openai or openrouter",
  })
  provider?: "openai" | "openrouter";

  @ApiProperty({
    type: String,
    required: false,
    example: "gpt-4o-mini",
    description:
      "Optional model ID from the selected provider. If omitted, its saved default model is used.",
    maxLength: 200,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(200)
  @Matches(/^[a-zA-Z0-9._:/-]+$/, {
    message: "Model identifier contains unsupported characters",
  })
  model?: string;
}
