import { Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";

@Injectable()
export class TokenService {
  generateRandomToken(): string {
    return randomBytes(32).toString("base64url");
  }

  hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  generateTokenHash(): { token: string; tokenHash: string } {
    const token = this.generateRandomToken();
    return { token, tokenHash: this.hashToken(token) };
  }
}
