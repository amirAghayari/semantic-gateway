import { ApiProperty } from "@nestjs/swagger";

export class AuthTokenResponseDto {
  @ApiProperty({ description: "Bearer access token" })
  accessToken!: string;

  @ApiProperty({
    description: "Access token lifetime in seconds",
    example: 900,
  })
  expiresIn!: number;
}
