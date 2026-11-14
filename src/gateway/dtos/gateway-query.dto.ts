import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsNotEmpty, IsString, MaxLength } from "class-validator";

export class GatewayQueryDto {
  @ApiProperty({
    type: String,
    required: true,
    example: "What is semantic caching in LLM gateways?",
    description:
      "The only accepted request field. Leading and trailing whitespace is removed before processing.",
    minLength: 1,
    maxLength: 4000,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString({ message: "Prompt must be a string" })
  @IsNotEmpty({ message: "Prompt cannot be empty" })
  @MaxLength(4000, { message: "Prompt is too long (max 4000 characters)" })
  prompt!: string;
}
