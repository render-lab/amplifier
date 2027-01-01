import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken, tokenKey } from "../src/slack/tokenCipher.js";

const key = randomBytes(32);
const TOKEN = "xoxp-person";

describe("encryptToken and decryptToken", () => {
  it("round-trips a token", () => {
    expect(decryptToken(encryptToken(TOKEN, "U9", key), "U9", key)).toBe(TOKEN);
  });

  it("never contains the token in the stored value", () => {
    const sealed = encryptToken(TOKEN, "U9", key);
    expect(sealed).toMatch(/^v1(\.[A-Za-z0-9_-]+){3}$/);
    expect(sealed).not.toContain(TOKEN);
    expect(sealed).not.toContain(Buffer.from(TOKEN).toString("base64url"));
  });

  it("uses a new IV for each call", () => {
    expect(encryptToken(TOKEN, "U9", key)).not.toBe(encryptToken(TOKEN, "U9", key));
  });

  it("returns null for another user's id", () => {
    expect(decryptToken(encryptToken(TOKEN, "U9", key), "U8", key)).toBeNull();
  });

  it("returns null for a different key", () => {
    expect(decryptToken(encryptToken(TOKEN, "U9", key), "U9", randomBytes(32))).toBeNull();
  });

  it("returns null when one byte of the ciphertext changed", () => {
    const sealed = encryptToken(TOKEN, "U9", key);
    const dataStart = sealed.lastIndexOf(".") + 1;
    const data = Buffer.from(sealed.slice(dataStart), "base64url");
    data.writeUInt8(data.readUInt8(0) ^ 1, 0);
    const changed = sealed.slice(0, dataStart) + data.toString("base64url");
    expect(decryptToken(changed, "U9", key)).toBeNull();
  });

  it("returns null for a value that is not in the v1 format", () => {
    const sealed = encryptToken(TOKEN, "U9", key);
    const [, iv, tag, data] = sealed.split(".") as [string, string, string, string];
    const shortTag = Buffer.from(tag, "base64url").subarray(0, 4).toString("base64url");
    for (const value of [
      "",
      TOKEN,
      "v1...",
      sealed.replace(/^v1/, "v2"),
      `${sealed}.extra`,
      `v1.${iv}.${shortTag}.${data}`,
    ]) {
      expect(decryptToken(value, "U9", key)).toBeNull();
    }
  });
});

describe("tokenKey", () => {
  it("reads 32 bytes of base64", () => {
    expect(tokenKey({ AMPLIFIER_TOKEN_KEY: ` ${key.toString("base64")}\n` })).toEqual(key);
  });

  it("names AMPLIFIER_TOKEN_KEY when it is missing or not 32 bytes", () => {
    expect(() => tokenKey({})).toThrow(/AMPLIFIER_TOKEN_KEY/);
    for (const value of [
      " ",
      randomBytes(16).toString("base64"),
      randomBytes(33).toString("base64"),
      `!${key.toString("base64")}`,
    ]) {
      expect(() => tokenKey({ AMPLIFIER_TOKEN_KEY: value })).toThrow(/AMPLIFIER_TOKEN_KEY/);
    }
  });

  it("does not repeat a bad value in the error", () => {
    expect(() => tokenKey({ AMPLIFIER_TOKEN_KEY: "bad-value" })).toThrow(
      expect.not.objectContaining({ message: expect.stringContaining("bad-value") }),
    );
  });
});
