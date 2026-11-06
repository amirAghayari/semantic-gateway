import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { AuthService } from "./auth.service.js";
import { RegisterDto } from "./dtos/register.dto.js";
import { VerifyEmailDto } from "./dtos/verify-email.dto.js";
import { ResendVerificationDto } from "./dtos/resend-verification.dto.js";

@ApiTags("Authentication")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("register")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Register an account and workspace" })
  @ApiResponse({
    status: 202,
    description: "Registration accepted; verification email may be sent.",
  })
  register(@Body() body: RegisterDto) {
    return this.authService.register(body);
  }

  @Post("verify-email")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Verify an email address" })
  verifyEmail(@Body() body: VerifyEmailDto) {
    return this.authService.verifyEmail(body.token);
  }

  @Post("resend-verification")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Request another email verification message" })
  resendVerification(@Body() body: ResendVerificationDto) {
    return this.authService.resendVerification(body.email);
  }
}
