import { Injectable } from "@nestjs/common";
import { LlmProvider } from "@prisma/client";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { CompletionProviderName } from "../../gateway/providers/completion-provider.registry.js";
import type {
  IProviderCredentialsRepository,
  ProviderCredentialRecord,
  ProviderCredentialSummaryRecord,
} from "../interfaces/provider-credentials.repository.interface.js";

const SUMMARY_SELECT = {
  provider: true,
  keyHint: true,
  defaultModel: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class PrismaProviderCredentialsRepository implements IProviderCredentialsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findMembershipRole(
    userId: string,
    tenantId: string,
  ): Promise<string | null> {
    const membership = await this.prisma.tenantMembership.findUnique({
      where: { userId_tenantId: { userId, tenantId } },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  async list(scopeKey: string): Promise<ProviderCredentialSummaryRecord[]> {
    const rows = await this.prisma.providerCredential.findMany({
      where: { scopeKey },
      select: SUMMARY_SELECT,
      orderBy: { provider: "asc" },
    });
    return rows.map((row) => ({
      ...row,
      provider: this.toProviderName(row.provider),
    }));
  }

  async find(
    scopeKey: string,
    provider: CompletionProviderName,
  ): Promise<ProviderCredentialRecord | null> {
    return this.prisma.providerCredential.findUnique({
      where: {
        scopeKey_provider: { scopeKey, provider: this.toProviderId(provider) },
      },
      select: {
        id: true,
        encryptedApiKey: true,
        defaultModel: true,
        updatedAt: true,
      },
    });
  }

  async findDefaultModel(
    scopeKey: string,
    provider: CompletionProviderName,
  ): Promise<string | null> {
    const row = await this.prisma.providerCredential.findUnique({
      where: {
        scopeKey_provider: { scopeKey, provider: this.toProviderId(provider) },
      },
      select: { defaultModel: true },
    });
    return row?.defaultModel ?? null;
  }

  // The upsert method either creates a new provider credential or updates an existing one based on the provided scopeKey and provider. It returns a summary of the credential after the operation.
  async upsert(data: {
    scopeKey: string;
    tenantId: string | null;
    actorUserId: string;
    provider: CompletionProviderName;
    encryptedApiKey: string;
    keyHint: string;
    defaultModel: string | null;
  }): Promise<ProviderCredentialSummaryRecord> {
    const credential = await this.prisma.providerCredential.upsert({
      where: {
        scopeKey_provider: {
          scopeKey: data.scopeKey,
          provider: this.toProviderId(data.provider),
        },
      },
      create: {
        scopeKey: data.scopeKey,
        tenantId: data.tenantId,
        userId: data.actorUserId,
        provider: this.toProviderId(data.provider),
        encryptedApiKey: data.encryptedApiKey,
        keyHint: data.keyHint,
        defaultModel: data.defaultModel,
      },
      update: {
        userId: data.actorUserId,
        encryptedApiKey: data.encryptedApiKey,
        keyHint: data.keyHint,
        defaultModel: data.defaultModel,
      },
      select: SUMMARY_SELECT,
    });
    return {
      ...credential,
      provider: this.toProviderName(credential.provider),
    };
  }

  async setDefaultModel(
    id: string,
    model: string,
  ): Promise<ProviderCredentialSummaryRecord> {
    const credential = await this.prisma.providerCredential.update({
      where: { id },
      data: { defaultModel: model },
      select: SUMMARY_SELECT,
    });
    return {
      ...credential,
      provider: this.toProviderName(credential.provider),
    };
  }

  async delete(id: string): Promise<void> {
    await this.prisma.providerCredential.delete({ where: { id } });
  }

  private toProviderId(provider: CompletionProviderName): LlmProvider {
    return provider === "openai" ? LlmProvider.OPENAI : LlmProvider.OPENROUTER;
  }

  private toProviderName(provider: LlmProvider): CompletionProviderName {
    return provider === LlmProvider.OPENAI ? "openai" : "openrouter";
  }
}
