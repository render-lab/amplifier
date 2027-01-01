import { defaultDeps, type KvPort } from "@render-lab/tasks-render-kv";
import { userTokenKey } from "./oauth.js";
import { decryptToken, encryptToken, tokenKey } from "./tokenCipher.js";
import * as log from "../log.js";

/** The Key Value calls a user token needs. They run inside the task that uses the token. */
export type TokenStore = Pick<KvPort, "get" | "set">;

/**
 * Read one person's Slack user token, or null when there is no usable one.
 *
 * A record that does not decrypt counts as absent, so that the person can
 * authorize again and replace it.
 */
export async function readUserToken(
  userId: string,
  env: NodeJS.ProcessEnv,
  kv: TokenStore = defaultDeps.kv,
): Promise<string | null> {
  const key = tokenKey(env);
  const sealed = await kv.get(userTokenKey(userId));
  if (sealed === null) return null;
  const token = decryptToken(sealed, userId, key);
  if (token === null) {
    log.error(`[amplifier] Could not decrypt the stored Slack token of ${userId}.`);
  }
  return token;
}

/** Encrypt one person's Slack user token and store it with no expiry. */
export async function writeUserToken(
  userId: string,
  token: string,
  env: NodeJS.ProcessEnv,
  kv: TokenStore = defaultDeps.kv,
): Promise<void> {
  await kv.set(userTokenKey(userId), encryptToken(token, userId, tokenKey(env)));
}
