export interface VerificationEmail {
  to: string;
  workspaceName: string;
  verificationUrl: string;
}

export interface PasswordResetEmail {
  to: string;
  resetUrl: string;
}

export interface EmailSender {
  sendVerificationEmail(email: VerificationEmail): Promise<void>;
  sendPasswordResetEmail(email: PasswordResetEmail): Promise<void>;
}

export const EMAIL_SENDER = Symbol("EMAIL_SENDER");
