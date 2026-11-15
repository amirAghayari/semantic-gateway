import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { CacheScopeType, GatewayIdentity } from "../api-key.guard.js";
import type { CacheScope } from "../interfaces/gateway.repository.interface.js";
import { fingerprintCacheContext, type CacheContext } from "./cache-context.js";
import { getSystemPromptVersion } from "../gateway-models.config.js";

@Injectable()
export class CacheContextService {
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
        return { type: "global", apiKeyId: null, tenantId: null };
      default:
        throw new Error("Invalid cache scope");
    }
  }

  // create a CacheContext object from the provided input, including identity, models, system prompt, and generation parameters
  create(input: {
    identity: GatewayIdentity; //
    embeddingModel: string;
    completionModel: string;
    systemPrompt: string;
    generationParameters: CacheContext["generationParameters"];
  }): CacheContext {
    return {
      scope: this.resolveScope(input.identity), // characterize the cache scope based on the identity
      embeddingModel: input.embeddingModel,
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
