import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

@Injectable()
export class CredentialEncryptionService {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    const rawKey = config.get<string>("PROVIDER_CREDENTIAL_ENCRYPTION_KEY", "");
    if (!/^[\da-fA-F]{64}$/.test(rawKey)) {
      throw new Error(
        "PROVIDER_CREDENTIAL_ENCRYPTION_KEY must be 64 hexadecimal characters",
      );
    }
    this.key = Buffer.from(rawKey, "hex");
  }

  // Encrypts provider credentials using AES-256-GCM to ensure data confidentiality and integrity.
  encrypt(plaintext: string, associatedData: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(associatedData, "utf8"));
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    return [
      "v1",
      iv.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      ciphertext.toString("base64url"),
    ].join(":");
  }

  // Decrypts stored credentials and verifies their authenticity using the authentication tag and associated data (AAD).
  decrypt(value: string, associatedData: string): string {
    const [version, encodedIv, encodedTag, encodedCiphertext, extra] =
      value.split(":");
    if (
      version !== "v1" ||
      !encodedIv ||
      !encodedTag ||
      encodedCiphertext === undefined ||
      extra !== undefined
    ) {
      throw new Error("Stored provider credential has an invalid format");
    }

    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        Buffer.from(encodedIv, "base64url"),
      );
      decipher.setAAD(Buffer.from(associatedData, "utf8"));
      decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(encodedCiphertext, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new Error("Stored provider credential could not be decrypted");
    }
  }
}
