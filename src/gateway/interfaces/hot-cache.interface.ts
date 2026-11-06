export interface IHotCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export const HOT_CACHE = Symbol("HOT_CACHE");
