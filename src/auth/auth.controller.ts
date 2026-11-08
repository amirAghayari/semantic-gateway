import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { AuthService, REFRESH_TOKEN_TTL_MS } from "./services/auth.service.js";
import {
  getRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
} from "./config/auth-cookie.config.js";
import { AuthTokenResponseDto } from "./dtos/auth-token-response.dto.js";
import { LoginDto } from "./dtos/login.dto.js";
import { RegisterDto } from "./dtos/register.dto.js";
import { VerifyEmailDto } from "./dtos/verify-email.dto.js";
import { ResendVerificationDto } from "./dtos/resend-verification.dto.js";
import { RequestPasswordResetDto } from "./dtos/request-password-reset.dto.js";
import { ConfirmPasswordResetDto } from "./dtos/confirm-password-reset.dto.js";
import { PasswordRecoveryService } from "./services/password-recovery.service.js";
import { AuthRateLimit } from "./decorators/auth-rate-limit.decorator.js";
import { AuthRateLimitGuard } from "./guards/auth-rate-limit.guard.js";
import { AuthAccessGuard } from "./guards/auth-access.guard.js";

@ApiTags("Authentication")
@Controller("auth")
@UseGuards(AuthRateLimitGuard)
export class AuthController {
  private readonly refreshCookieOptions: ReturnType<
    typeof getRefreshCookieOptions
  >;

  constructor(
    private readonly authService: AuthService,
    private readonly passwordRecoveryService: PasswordRecoveryService,
    config: ConfigService,
  ) {
    this.refreshCookieOptions = getRefreshCookieOptions(config);
  }

  @Post("login")
  @AuthRateLimit({ limit: 10, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Authenticate and create a session" })
  @ApiResponse({
    status: 200,
    description: "Session created.",
    type: AuthTokenResponseDto,
  })
  @ApiResponse({ status: 401, description: "Invalid email or password." })
  @ApiResponse({ status: 429, description: "Too many login attempts." })
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.authService.login(body.email, body.password);
    response.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
      ...this.refreshCookieOptions,
      maxAge: REFRESH_TOKEN_TTL_MS,
    });
    response.setHeader("Cache-Control", "no-store");
    return {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
    };
  }

  @Post("refresh")
  @AuthRateLimit({ limit: 30, windowSeconds: 60 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rotate the current refresh token" })
  @ApiResponse({
    status: 200,
    description: "Refresh token rotated.",
    type: AuthTokenResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: "Missing, expired, or invalid refresh token.",
  })
  @ApiResponse({ status: 429, description: "Too many refresh attempts." })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = request.cookies?.[REFRESH_COOKIE_NAME];
    if (typeof refreshToken !== "string") {
      throw new UnauthorizedException("A valid refresh token is required");
    }

    const tokens = await this.authService.refresh(refreshToken);
    response.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
      ...this.refreshCookieOptions,
      maxAge: REFRESH_TOKEN_TTL_MS,
    });
    response.setHeader("Cache-Control", "no-store");
    return {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
    };
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke the current refresh session" })
  @ApiResponse({ status: 200, description: "Session revoked." })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = request.cookies?.[REFRESH_COOKIE_NAME];
    await this.authService.logout(
      typeof refreshToken === "string" ? refreshToken : undefined,
    );
    response.clearCookie(REFRESH_COOKIE_NAME, this.refreshCookieOptions);
    return { message: "Logged out successfully." };
  }

  @Get("me")
  @UseGuards(AuthAccessGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Return the authenticated user and workspaces" })
  @ApiResponse({
    status: 200,
    description: "Authenticated user and workspaces.",
  })
  @ApiResponse({ status: 401, description: "Missing or invalid access token." })
  me(@Req() request: Request) {
    if (!request.user?.sub) {
      throw new UnauthorizedException("An authenticated user is required");
    }
    return this.authService.getCurrentUser(request.user.sub);
  }

  @Post("register")
  @AuthRateLimit({ limit: 5, windowSeconds: 60 * 60 })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Register an account and workspace" })
  @ApiResponse({
    status: 202,
    description: "Registration accepted; verification email may be sent.",
  })
  @ApiResponse({ status: 400, description: "Invalid registration details." })
  @ApiResponse({ status: 429, description: "Too many registration attempts." })
  register(@Body() body: RegisterDto) {
    return this.authService.register(body);
  }

  @Post("verify-email")
  @AuthRateLimit({ limit: 10, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Verify an email address" })
  @ApiResponse({ status: 200, description: "Email address verified." })
  @ApiResponse({
    status: 400,
    description: "Invalid or expired verification token.",
  })
  @ApiResponse({ status: 429, description: "Too many verification attempts." })
  verifyEmail(@Body() body: VerifyEmailDto) {
    return this.authService.verifyEmail(body.token);
  }

  @Post("resend-verification")
  @AuthRateLimit({ limit: 3, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Request another email verification message" })
  @ApiResponse({ status: 202, description: "Request accepted." })
  @ApiResponse({ status: 429, description: "Too many resend requests." })
  resendVerification(@Body() body: ResendVerificationDto) {
    return this.authService.resendVerification(body.email);
  }

  @Post("password-reset/request")
  @AuthRateLimit({ limit: 3, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Request password reset instructions" })
  @ApiResponse({ status: 202, description: "Request accepted." })
  @ApiResponse({
    status: 429,
    description: "Too many password reset requests.",
  })
  requestPasswordReset(@Body() body: RequestPasswordResetDto) {
    return this.passwordRecoveryService.requestReset(body.email);
  }

  @Post("password-reset/confirm")
  @AuthRateLimit({ limit: 10, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Set a new password with a reset token" })
  @ApiResponse({ status: 200, description: "Password updated." })
  @ApiResponse({ status: 400, description: "Invalid or expired reset token." })
  @ApiResponse({
    status: 429,
    description: "Too many password reset attempts.",
  })
  confirmPasswordReset(@Body() body: ConfirmPasswordResetDto) {
    return this.passwordRecoveryService.confirmReset(
      body.token,
      body.newPassword,
    );
  }
}
