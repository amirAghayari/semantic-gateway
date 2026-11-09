import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";

export class CreateApiKeyDto {
  @ApiProperty({ example: "Production backend", minLength: 2, maxLength: 100 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    enum: ["private", "tenant", "global"],
    description:
      "Cache isolation for this key. Defaults to CACHE_SCOPE (private).",
  })
  @IsOptional()
  @IsIn(["private", "tenant", "global"])
  cacheScope?: "private" | "tenant" | "global";

  @ApiPropertyOptional({
    description: "Optional expiration timestamp in ISO 8601 format",
    example: "2027-01-01T00:00:00.000Z",
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
