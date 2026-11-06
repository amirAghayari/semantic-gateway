import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class ConfirmPasswordResetDto {
  @ApiProperty({ description: "Single-use password reset token" })
  @IsString()
  @MinLength(32)
  @MaxLength(256)
  token!: string;

  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @Matches(/\S/, { message: "Password cannot contain only whitespace" })
  @MinLength(12)
  @MaxLength(128)
  newPassword!: string;
}
