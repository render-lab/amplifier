import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Read the encryption key. The error names the variable and never its value. */
export function tokenKey(env: NodeJS.ProcessEnv): Buffer {
  const value = env.AMPLIFIER_TOKEN_KEY?.trim() ?? "";
  const key = Buffer.from(value, "base64");
  // `Buffer.from` skips characters that are not base64, so compare the round trip too.
  if (key.length !== KEY_BYTES || key.toString("base64") !== value) {
    throw new Error(
      "AMPLIFIER_TOKEN_KEY must be 32 bytes of base64. Make one with `openssl rand -base64 32`.",
    );
  }
  return key;
}

/**
 * Encrypt a token as `v1.<iv>.<tag>.<ciphertext>`, each part base64url.
 *
 * The user id is authenticated with the token, so a record copied to another
 * person's key does not decrypt.
 */
export function encryptToken(token: string, userId: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(userId));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url"));
  return [VERSION, ...parts].join(".");
}

/** Decrypt a stored token, or return null when the value, the user id or the key does not match. */
export function decryptToken(sealed: string, userId: string, key: Buffer): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  const [iv, tag, data] = parts.slice(1).map((part) => Buffer.from(part, "base64url")) as [
    Buffer,
    Buffer,
    Buffer,
  ];
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
