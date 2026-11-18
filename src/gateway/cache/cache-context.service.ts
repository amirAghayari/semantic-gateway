import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import type {
  CacheScopeType,
  GatewayIdentity,
} from "../guards/api-key.guard.js";
import type { CacheScope } from "../interfaces/gateway.repository.interface.js";
import { fingerprintCacheContext, type CacheContext } from "./cache-context.js";
import { getSystemPromptVersion } from "../config/gateway-models.config.js";

@Injectable()
export class CacheContextService {
  private readonly allowGlobalScope: boolean;

  constructor(config: ConfigService) {
    const allowGlobal = config.get<string | boolean>(
      "ALLOW_GLOBAL_CACHE_SCOPE",
      false,
    );
    this.allowGlobalScope = allowGlobal === true || allowGlobal === "true";
  }

  // check if the identity has a valid cache scope and return the corresponding CacheScope object
  resolveScope(identity: GatewayIdentity): CacheScope {
    const scope: CacheScopeType = identity.cacheScope;
    switch (scope) {
      case "private":
        return { type: "private", apiKeyId: identity.apiKeyId, tenantId: null };
      case "tenant":
        if (!identity.tenantId)
          throw new Error("Tenant cache scope requires a tenant ID");
        return { type: "tenant", apiKeyId: null, tenantId: identity.tenantId };
      case "global":
        // Defence in depth: a global entry is readable by every workspace, so
        // never honour it unless the deployment explicitly opted in. Existing
        // keys created before the gate are downgraded to private instead of
        // leaking their responses to other tenants.
        if (!this.allowGlobalScope) {
          return {
            type: "private",
            apiKeyId: identity.apiKeyId,
            tenantId: null,
          };
        }
        return { type: "global", apiKeyId: null, tenantId: null };
      default:
        throw new Error("Invalid cache scope");
    }
  }

  // create a CacheContext object from the provided input, including identity, models, system prompt, and generation parameters
  create(input: {
    identity: GatewayIdentity; //
    embeddingModel: string;
    completionProvider: string;
    completionCredential: string;
    completionModel: string;
    systemPrompt: string;
    generationParameters: CacheContext["generationParameters"];
  }): CacheContext {
    return {
      scope: this.resolveScope(input.identity), // characterize the cache scope based on the identity
      embeddingModel: input.embeddingModel,
      completionProvider: input.completionProvider,
      completionCredential: input.completionCredential,
      completionModel: input.completionModel,
      systemPromptVersion: getSystemPromptVersion(input.systemPrompt),
      generationParameters: input.generationParameters,
    };
  }

  // generate a unique fingerprint for the given CacheContext object
  fingerprint(context: CacheContext): string {
    return fingerprintCacheContext(context);
  }

  //hash the prompt and generate a key for hot cache in the format: gw:hot:<fingerprint>:<promptHash> => redis key
  hotKey(context: CacheContext, prompt: string): string {
    const promptHash = createHash("sha256").update(prompt).digest("hex");
    return `gw:hot:${this.fingerprint(context)}:${promptHash}`;
  }
}
