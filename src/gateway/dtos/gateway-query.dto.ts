import { ApiProperty } from "@nestjs/swagger";
import { IsString, IsNotEmpty, MaxLength } from "class-validator";

export class GatewayQueryDto {
  @ApiProperty({
    example: "What is semantic caching in LLM gateways?",
    description: "The prompt to send to the LLM",
  })
  @IsString({ message: "Prompt must be a string" })
  @IsNotEmpty({ message: "Prompt cannot be empty" })
  @MaxLength(4000, { message: "Prompt is too long (max 4000 characters)" })
  prompt!: string;
}
