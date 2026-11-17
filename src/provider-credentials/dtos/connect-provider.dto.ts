import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class ConnectProviderDto {
  @ApiProperty({
    description:
      "API key issued by the selected provider. It is validated and encrypted before storage.",
    minLength: 16,
    maxLength: 512,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(16)
  @MaxLength(512)
  @Matches(/^\S+$/, { message: "API key must not contain whitespace" })
  apiKey!: string;
}
