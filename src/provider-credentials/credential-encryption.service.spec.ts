import { ConfigService } from "@nestjs/config";
import { CredentialEncryptionService } from "./credential-encryption.service.js";

describe("CredentialEncryptionService", () => {
  const service = new CredentialEncryptionService({
    get: () => "a".repeat(64),
  } as unknown as ConfigService);

  it("encrypts and decrypts provider secrets using an authenticated envelope", () => {
    const encrypted = service.encrypt("provider-secret", "user-1:openai");

    expect(encrypted).not.toContain("provider-secret");
    expect(encrypted.split(":")).toHaveLength(4);
    expect(service.decrypt(encrypted, "user-1:openai")).toBe("provider-secret");
    expect(() => service.decrypt(encrypted, "user-2:openai")).toThrow(
      "Stored provider credential could not be decrypted",
    );
  });

  it("rejects modified ciphertext", () => {
    const encrypted = service.encrypt("provider-secret", "user-1:openai");
    const [version, iv, tag, ciphertext] = encrypted.split(":");
    const changedTag = `${tag?.startsWith("A") ? "B" : "A"}${tag?.slice(1)}`;

    expect(() =>
      service.decrypt(
        [version, iv, changedTag, ciphertext].join(":"),
        "user-1:openai",
      ),
    ).toThrow("Stored provider credential could not be decrypted");
  });

  it("rejects invalid encryption keys", () => {
    expect(
      () =>
        new CredentialEncryptionService({
          get: () => "not-a-key",
        } as unknown as ConfigService),
    ).toThrow(
      "PROVIDER_CREDENTIAL_ENCRYPTION_KEY must be 64 hexadecimal characters",
    );
  });
});
