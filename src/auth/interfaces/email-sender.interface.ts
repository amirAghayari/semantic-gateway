export interface VerificationEmail {
  to: string;
  workspaceName: string;
  verificationUrl: string;
}

export interface EmailSender {
  sendVerificationEmail(email: VerificationEmail): Promise<void>;
}

export const EMAIL_SENDER = Symbol("EMAIL_SENDER");
