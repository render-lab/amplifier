import type { TokenStore } from "../../src/slack/userTokens.js";

/** An in-memory `TokenStore`, and the records it holds. */
export function fakeTokenStore(records: Record<string, string> = {}): {
  kv: TokenStore;
  records: Map<string, string>;
} {
  const map = new Map(Object.entries(records));
  const kv: TokenStore = {
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => {
      map.set(key, value);
    },
  };
  return { kv, records: map };
}
