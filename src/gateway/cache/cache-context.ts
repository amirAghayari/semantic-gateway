import { createHash } from "node:crypto";
import type { CacheScope } from "../interfaces/gateway.repository.interface.js";

export interface CacheContext {
  scope: CacheScope;
  embeddingModel: string;
  completionProvider: string;
  completionCredential: string;
  completionModel: string;
  systemPromptVersion: string;
  generationParameters: Record<string, number | string | boolean | null>;
}

// Sorts object keys and processes nested objects and arrays
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

// this function generates a unique fingerprint for a given cache context by creating a SHA-256 hash of the canonicalized JSON representation of the context. This ensures that different contexts produce different hashes, which can be used for efficient cache lookups.
export function fingerprintCacheContext(context: CacheContext): string {
  const cacheContext = {
    scope: context.scope,
    embeddingModel: context.embeddingModel,
    completionProvider: context.completionProvider,
    completionCredential: context.completionCredential,
    completionModel: context.completionModel,
    systemPromptVersion: context.systemPromptVersion,
    generationParameters: context.generationParameters,
  };

  return createHash("sha256")
    .update(JSON.stringify(canonicalize(cacheContext)))
    .digest("hex");
}
