import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { AuthAccessGuard } from "./auth-access.guard.js";
import { ACCESS_TOKEN_TTL_SECONDS } from "./auth.constants.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { EMAIL_SENDER } from "./interfaces/email-sender.interface.js";
import { SmtpEmailSender } from "./smtp-email.sender.js";
import { ApiKeyManagementController } from "./api-key-management.controller.js";
import { ApiKeyManagementService } from "./api-key-management.service.js";

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>("AUTH_ACCESS_TOKEN_SECRET");
        if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
          throw new Error(
            "AUTH_ACCESS_TOKEN_SECRET must contain at least 32 bytes",
          );
        }
        return {
          secret,
          signOptions: {
            algorithm: "HS256" as const,
            expiresIn: ACCESS_TOKEN_TTL_SECONDS,
            issuer: "semantic-gateway",
            audience: "semantic-gateway-api",
          },
        };
      },
    }),
  ],
  controllers: [AuthController, ApiKeyManagementController],
  providers: [
    AuthService,
    ApiKeyManagementService,
    AuthAccessGuard,
    SmtpEmailSender,
    { provide: EMAIL_SENDER, useExisting: SmtpEmailSender },
  ],
  exports: [AuthAccessGuard],
})
export class AuthModule {}
