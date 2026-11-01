import { IsString, IsNotEmpty, IsOptional, MaxLength } from "class-validator";

export class GatewayQueryDto {
  @IsString({ message: "Prompt must be a string" })
  @IsNotEmpty({ message: "Prompt cannot be empty" })
  @MaxLength(4000, { message: "Prompt is too long (max 4000 characters)" })
  prompt!: string;

  @IsString({ message: "API Key ID must be a valid string" })
  @IsOptional()
  apiKeyId?: string;
}
