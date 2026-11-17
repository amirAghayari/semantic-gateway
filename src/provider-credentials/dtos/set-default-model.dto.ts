import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class SetDefaultModelDto {
  @ApiProperty({
    description: "Model identifier returned by the connected provider.",
    example: "gpt-4o-mini",
    maxLength: 200,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Matches(/^[a-zA-Z0-9._:/-]+$/, {
    message: "Model identifier contains unsupported characters",
  })
  model!: string;
}
