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
import { AuthAccessGuard } from "./auth-access.guard.js";
import { AuthService, REFRESH_TOKEN_TTL_MS } from "./auth.service.js";
import { LoginDto } from "./dtos/login.dto.js";
import { RegisterDto } from "./dtos/register.dto.js";
import { VerifyEmailDto } from "./dtos/verify-email.dto.js";
import { ResendVerificationDto } from "./dtos/resend-verification.dto.js";
import { RequestPasswordResetDto } from "./dtos/request-password-reset.dto.js";
import { ConfirmPasswordResetDto } from "./dtos/confirm-password-reset.dto.js";
import { PasswordRecoveryService } from "./password-recovery.service.js";
import { AuthRateLimit } from "./auth-rate-limit.decorator.js";
import { AuthRateLimitGuard } from "./auth-rate-limit.guard.js";

@ApiTags("Authentication")
@Controller("auth")
@UseGuards(AuthRateLimitGuard)
export class AuthController {
  private readonly refreshCookieOptions: {
    httpOnly: true;
    secure: boolean;
    sameSite: "strict";
    path: string;
  };

  constructor(
    private readonly authService: AuthService,
    private readonly passwordRecoveryService: PasswordRecoveryService,
    config: ConfigService,
  ) {
    this.refreshCookieOptions = {
      httpOnly: true,
      secure: config.get<string>("NODE_ENV", "development") === "production",
      sameSite: "strict",
      path: "/api/auth",
    };
  }

  @Post("login")
  @AuthRateLimit({ limit: 10, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Authenticate and create a session" })
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.authService.login(body.email, body.password);
    response.cookie("sg_refresh", tokens.refreshToken, {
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
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = request.cookies?.sg_refresh;
    if (typeof refreshToken !== "string") {
      throw new UnauthorizedException("A valid refresh token is required");
    }

    const tokens = await this.authService.refresh(refreshToken);
    response.cookie("sg_refresh", tokens.refreshToken, {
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
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = request.cookies?.sg_refresh;
    await this.authService.logout(
      typeof refreshToken === "string" ? refreshToken : undefined,
    );
    response.clearCookie("sg_refresh", this.refreshCookieOptions);
    return { message: "Logged out successfully." };
  }

  @Get("me")
  @UseGuards(AuthAccessGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Return the authenticated user and workspaces" })
  me(@Req() request: Request & { user?: { sub: string } }) {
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
  register(@Body() body: RegisterDto) {
    return this.authService.register(body);
  }

  @Post("verify-email")
  @AuthRateLimit({ limit: 10, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Verify an email address" })
  verifyEmail(@Body() body: VerifyEmailDto) {
    return this.authService.verifyEmail(body.token);
  }

  @Post("resend-verification")
  @AuthRateLimit({ limit: 3, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Request another email verification message" })
  resendVerification(@Body() body: ResendVerificationDto) {
    return this.authService.resendVerification(body.email);
  }

  @Post("password-reset/request")
  @AuthRateLimit({ limit: 3, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Request password reset instructions" })
  requestPasswordReset(@Body() body: RequestPasswordResetDto) {
    return this.passwordRecoveryService.requestReset(body.email);
  }

  @Post("password-reset/confirm")
  @AuthRateLimit({ limit: 10, windowSeconds: 15 * 60 })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Set a new password with a reset token" })
  confirmPasswordReset(@Body() body: ConfirmPasswordResetDto) {
    return this.passwordRecoveryService.confirmReset(
      body.token,
      body.newPassword,
    );
  }
}
