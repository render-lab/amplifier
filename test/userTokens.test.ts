import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { userTokenKey } from "../src/slack/oauth.js";
import { readUserToken, writeUserToken } from "../src/slack/userTokens.js";
import { fakeTokenStore } from "./support/tokenStore.js";

const env = { AMPLIFIER_TOKEN_KEY: randomBytes(32).toString("base64") };

let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  logged.mockClear();
});

describe("readUserToken and writeUserToken", () => {
  it("reads back the token it wrote", async () => {
    const { kv } = fakeTokenStore();
    await writeUserToken("U9", "xoxp-person", env, kv);
    expect(await readUserToken("U9", env, kv)).toBe("xoxp-person");
  });

  it("stores an encrypted value with no expiry", async () => {
    const { kv } = fakeTokenStore();
    const set = vi.spyOn(kv, "set");
    await writeUserToken("U9", "xoxp-person", env, kv);

    expect(set.mock.calls).toEqual([[userTokenKey("U9"), expect.stringMatching(/^v1\./)]]);
    expect(JSON.stringify(set.mock.calls)).not.toContain("xoxp-person");
  });

  it("returns null when no token is stored", async () => {
    expect(await readUserToken("U9", env, fakeTokenStore().kv)).toBeNull();
    expect(logged).not.toHaveBeenCalled();
  });

  it("returns null and logs the user id when the record cannot be decrypted", async () => {
    const { kv } = fakeTokenStore({ [userTokenKey("U9")]: "not-a-record" });
    expect(await readUserToken("U9", env, kv)).toBeNull();

    const output = JSON.stringify(logged.mock.calls);
    expect(output).toContain("U9");
    expect(output).not.toContain("not-a-record");
  });

  it("throws without a key, before it calls the store", async () => {
    const { kv } = fakeTokenStore();
    const get = vi.spyOn(kv, "get");
    await expect(readUserToken("U9", {}, kv)).rejects.toThrow(/AMPLIFIER_TOKEN_KEY/);
    expect(get).not.toHaveBeenCalled();
  });
});
