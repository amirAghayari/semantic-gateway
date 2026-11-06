import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { EMAIL_SENDER } from "./interfaces/email-sender.interface.js";
import { SmtpEmailSender } from "./smtp-email.sender.js";

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    SmtpEmailSender,
    { provide: EMAIL_SENDER, useExisting: SmtpEmailSender },
  ],
})
export class AuthModule {}
