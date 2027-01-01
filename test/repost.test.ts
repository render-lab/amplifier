import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { repostedKey, repostInflightKey } from "../src/amplifier/reposted.js";
import { repostImpl, type RepostInput } from "../src/amplifier/repost.js";
import { loadConfig } from "../src/config.js";
import { INFLIGHT_TTL_SECONDS } from "../src/amplifier/seen.js";
import { noteKey, type StoredNote } from "../src/amplifier/storedNote.js";
import { userTokenKey } from "../src/slack/oauth.js";
import { encryptToken, tokenKey } from "../src/slack/tokenCipher.js";
import type { TokenStore } from "../src/slack/userTokens.js";
import {
  renderChildren,
  renderParent,
  section,
  sectionMrkdwn,
  SUMMARY_FAILED_LINE,
} from "../src/amplifier/template.js";
import { group } from "./support/fixtures.js";
import { taskCtx, type TaskCall, type TaskHandlers } from "./support/taskCtx.js";
import { fakeTokenStore } from "./support/tokenStore.js";

const NOW = new Date("2026-09-11T12:00:00Z");

const env = {
  SLACK_BOT_TOKEN: "xoxb",
  SLACK_CHANNEL: "#amplify",
  AMPLIFIER_REPOST_CHANNEL: "#amplify-wider",
  SLACK_CLIENT_ID: "1234.5678",
  SLACK_SIGNING_SECRET: "signing-secret",
  AMPLIFIER_PUBLIC_URL: "https://amplifier-webhook.onrender.com",
  AMPLIFIER_TOKEN_KEY: randomBytes(32).toString("base64"),
};

const input: RepostInput = {
  channel: "C1",
  messageTs: "17580000.001",
  userId: "U9",
  noteKey: noteKey(["1"]),
  responseUrl: "https://hooks.slack.com/actions/T/1/2",
};

const crossPost = group({
  links: [
    { platform: "linkedin", url: "https://linkedin.com/b", publishedAt: "2026-09-04T15:00:00Z" },
    { platform: "x", url: "https://x.com/a", publishedAt: "2026-09-04T15:00:00Z" },
  ],
});

const stored: StoredNote = {
  parent: renderParent(crossPost, {
    channel: "#amplify",
    summary: "Cold starts are 40% faster.",
    repostChannel: "amplify-wider",
    noteKey: noteKey(["1"]),
  }),
  replies: renderChildren(crossPost, { channel: "#amplify" }),
};

/** The ephemeral messages the repost sent back through `response_url`. */
function collectReplies(): { texts: string[]; fetchImpl: typeof fetch } {
  const texts: string[] = [];
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    texts.push((JSON.parse(init.body) as { text: string }).text);
    return { ok: true, status: 200, text: async () => "ok" };
  }) as unknown as typeof fetch;
  return { texts, fetchImpl };
}

/** A store that holds U9's token, encrypted with the key in `env`. */
function storedToken(): TokenStore {
  return fakeTokenStore({
    [userTokenKey("U9")]: encryptToken("xoxp-person", "U9", tokenKey(env)),
  }).kv;
}

function handlers(overrides: TaskHandlers = {}): TaskHandlers {
  return {
    "kv.get": ({ key }: { key: string }) => {
      // Unreposted, so the claim goes through. A test about a repeat click
      // overrides this.
      if (key === repostedKey(noteKey(["1"]))) return { value: null };
      return { value: JSON.stringify(stored) };
    },
    "kv.set": () => ({ ok: true }),
    "kv.lock": () => ({ acquired: true }),
    "kv.unlock": () => ({ released: true }),
    "kv.delete": () => ({ deleted: 1 }),
    "amplifier.postNote": () => ({ delivered: true, channel: "C2", ts: "17590000.001" }),
    "slack.addReaction": () => ({ ok: true }),
    ...overrides,
  };
}

function posted(calls: TaskCall[]) {
  return calls.filter((c) => c.name === "amplifier.postNote").map((c) => c.input);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("repostImpl, the happy path", () => {
  it("posts the parent and both replies into the repost channel as the clicker", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: true, threadTs: "17590000.001" });
    const sent = posted(calls);
    // Three into the repost channel, then the Reposted-by reply in the source.
    expect(sent.slice(0, 3).map((m) => m.channel)).toEqual([
      "amplify-wider",
      "amplify-wider",
      "amplify-wider",
    ]);
    expect(sent.slice(0, 3).every((m) => m.asUserId === "U9")).toBe(true);
    expect(texts).toEqual(["Reposted to #amplify-wider."]);
  });

  it("mentions a channel id in the confirmation, so Slack shows its name", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx } = taskCtx(handlers());
    const byId = { ...env, AMPLIFIER_REPOST_CHANNEL: "C0123ABCD" };
    await repostImpl(ctx, input, byId, { fetchImpl, now: () => NOW, kv: storedToken() });

    expect(texts).toEqual(["Reposted to <#C0123ABCD>."]);
  });

  it("keeps the replies in display order, threaded under the new parent", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    await repostImpl(ctx, input, env, { fetchImpl, now: () => NOW, kv: storedToken() });

    const sent = posted(calls);
    expect(sent[1]?.markdown).toContain("|LinkedIn post>");
    expect(sent[2]?.markdown).toContain("|X post>");
    expect(sent[1]?.threadTs).toBe("17590000.001");
    expect(sent[2]?.threadTs).toBe("17590000.001");
  });

  it("strips the button, so a repost cannot be reposted", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    await repostImpl(ctx, input, env, { fetchImpl, now: () => NOW, kv: storedToken() });

    const parent = posted(calls)[0];
    expect(parent?.blocks?.some((b: Record<string, unknown>) => b["type"] === "actions")).toBe(
      false,
    );
    expect(parent?.blocks).toHaveLength(1);
  });

  it.each([
    ["the current", SUMMARY_FAILED_LINE],
    ["the old", "_(Summarization LLM call failed: timeout\nrequest id 7)_"],
  ])("reposts a stored note without %s failure line", async (_name, line) => {
    const failed: StoredNote = {
      ...stored,
      parent: { text: "Lead", blocks: [section(`Lead\n${line}\n\n> preview`)] },
    };
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "kv.get": ({ key }: { key: string }) => ({
          value: key === repostedKey(noteKey(["1"])) ? null : JSON.stringify(failed),
        }),
      }),
    );
    await repostImpl(ctx, input, env, { fetchImpl, now: () => NOW, kv: storedToken() });

    expect(sectionMrkdwn(posted(calls)[0]?.blocks?.[0])).toBe("Lead\n\n> preview");
  });

  it("records the note as reposted, so it gets no reminder", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    const config = loadConfig({}, env);
    await repostImpl(ctx, input, env, { fetchImpl, now: () => NOW, kv: storedToken() });

    expect(
      calls.find((c) => c.name === "kv.set" && c.input.key === repostedKey(noteKey(["1"])))?.input,
    ).toEqual({
      key: repostedKey(noteKey(["1"])),
      value: "reposted",
      ttlSeconds: config.seenTtlSeconds,
    });
  });

  it("still reposts when the reposted marker cannot be written", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx } = taskCtx(
      handlers({
        "kv.set": () => {
          throw new Error("kv down");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });
    expect(result.reposted).toBe(true);
    expect(texts).toEqual(["Reposted to #amplify-wider."]);
  });

  it("reacts to the source parent with the bot token", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    await repostImpl(ctx, input, env, { fetchImpl, now: () => NOW, kv: storedToken() });

    expect(calls.find((c) => c.name === "slack.addReaction")?.input).toEqual({
      channel: "C1",
      ts: "17580000.001",
      emoji: "white_check_mark",
    });
  });

  it("takes the reaction from AMPLIFIER_REPOST_EMOJI", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    await repostImpl(
      ctx,
      input,
      { ...env, AMPLIFIER_REPOST_EMOJI: "loudspeaker" },
      {
        fetchImpl,
        now: () => NOW,
        kv: storedToken(),
      },
    );

    expect(calls.find((c) => c.name === "slack.addReaction")?.input.emoji).toBe("loudspeaker");
  });

  it("replies in the source thread naming who reposted, with the bot token", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    await repostImpl(ctx, input, env, { fetchImpl, now: () => NOW, kv: storedToken() });

    const reply = posted(calls).at(-1);
    expect(reply).toMatchObject({
      channel: "C1",
      markdown: "Reposted by <@U9>",
      threadTs: "17580000.001",
    });
    expect(reply).not.toHaveProperty("asUserId");
  });

  it("treats already_reacted as success, so the reaction does not fail the repost", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx } = taskCtx(
      handlers({
        "slack.addReaction": () => {
          throw new Error("Slack API reactions.add error: already_reacted");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });
    expect(result.reposted).toBe(true);
    expect(texts).toEqual(["Reposted to #amplify-wider."]);
  });
});

describe("repostImpl and the clicker's token", () => {
  it("passes only the user id to postNote", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls, results } = taskCtx(handlers());
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result.reposted).toBe(true);
    expect(JSON.stringify(calls)).not.toContain("xoxp-person");
    expect(JSON.stringify(results)).not.toContain("xoxp-person");
    expect(
      posted(calls)
        .slice(0, 3)
        .every((m) => m.asUserId === "U9"),
    ).toBe(true);
    expect(posted(calls).at(-1)).not.toHaveProperty("asUserId");
  });

  it("sends the authorize link when the stored token cannot be decrypted", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    const newKey = { ...env, AMPLIFIER_TOKEN_KEY: randomBytes(32).toString("base64") };
    const result = await repostImpl(ctx, input, newKey, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "no-token" });
    expect(posted(calls)).toHaveLength(0);
    expect(texts[0]).toContain("https://slack.com/oauth/v2/authorize?");
  });

  it.each([undefined, "too-short"])(
    "says who to ask when AMPLIFIER_TOKEN_KEY is %s",
    async (value) => {
      const { texts, fetchImpl } = collectReplies();
      const { ctx, calls } = taskCtx(handlers());
      const { AMPLIFIER_TOKEN_KEY: _dropped, ...noKey } = env;
      const result = await repostImpl(
        ctx,
        input,
        value ? { ...noKey, AMPLIFIER_TOKEN_KEY: value } : noKey,
        { fetchImpl, now: () => NOW, kv: storedToken() },
      );

      expect(result).toEqual({ reposted: false, reason: "no-authorize-link" });
      expect(posted(calls)).toHaveLength(0);
      expect(texts).toEqual([
        "Reposting is not set up. Ask the amplifier owner to set AMPLIFIER_TOKEN_KEY.",
      ]);
    },
  );
});

describe("repostImpl, the refusals", () => {
  it("sends the authorize link when the clicker has no token", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: fakeTokenStore().kv,
    });

    expect(result).toEqual({ reposted: false, reason: "no-token" });
    expect(posted(calls)).toHaveLength(0);
    expect(texts[0]).toContain("https://slack.com/oauth/v2/authorize?");
    expect(texts[0]).toContain("user_scope=chat%3Awrite");
    expect(texts[0]).toContain(
      "redirect_uri=https%3A%2F%2Famplifier-webhook.onrender.com%2Fslack%2Foauth%2Fcallback",
    );
  });

  it("says so when the authorize link cannot be built", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx } = taskCtx(handlers());
    const { SLACK_CLIENT_ID: _dropped, ...noClientId } = env;
    const result = await repostImpl(ctx, input, noClientId, {
      fetchImpl,
      now: () => NOW,
      kv: fakeTokenStore().kv,
    });

    expect(result).toEqual({ reposted: false, reason: "no-authorize-link" });
    expect(texts[0]).toContain("SLACK_CLIENT_ID");
  });

  it("says so when the stored note has expired", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "kv.get": () => ({ value: null }),
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "no-note" });
    expect(posted(calls)).toHaveLength(0);
    expect(texts[0]).toContain("no stored text for this note");
  });

  it("asks the clicker to join the channel on not_in_channel", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error("Slack API chat.postMessage error: not_in_channel");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "not-in-channel" });
    expect(texts[0]).toContain("Join #amplify-wider");
    expect(calls.some((c) => c.name === "slack.addReaction")).toBe(false);
  });

  it("reads the code through the subtask wrapper the workflow runtime adds", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error("Subtask failed: Slack API chat.postMessage error: not_in_channel");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "not-in-channel" });
    expect(texts[0]).toContain("Join #amplify-wider");
  });

  it("reads only the parsed code, not a code the message quotes", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error(
            'Slack API chat.postMessage error: invalid_blocks, on block {"text":"not_in_channel"}',
          );
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "slack-refused" });
    expect(texts[0]).toContain("invalid_blocks");
    expect(calls.some((c) => c.name === "kv.unlock")).toBe(true);
  });

  it("does not throw on a rate limit, because a retry would find its own lock", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error("Slack API chat.postMessage error: ratelimited");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "slack-refused" });
    expect(texts).toEqual([
      "Slack refused the repost: ratelimited. Nothing was posted to #amplify-wider.",
    ]);
    expect(calls.some((c) => c.name === "kv.unlock")).toBe(true);
  });

  it.each(["token_revoked", "invalid_auth", "account_inactive"])(
    "deletes the token and sends the authorize link on %s",
    async (code) => {
      const { texts, fetchImpl } = collectReplies();
      const { ctx, calls } = taskCtx(
        handlers({
          "amplifier.postNote": () => {
            throw new Error(`Subtask failed: Slack API chat.postMessage error: ${code}`);
          },
        }),
      );
      const result = await repostImpl(ctx, input, env, {
        fetchImpl,
        now: () => NOW,
        kv: storedToken(),
      });

      expect(result).toEqual({ reposted: false, reason: "no-token" });
      expect(calls.find((c) => c.name === "kv.delete")?.input).toEqual({
        keys: [userTokenKey("U9")],
      });
      expect(calls.some((c) => c.name === "kv.unlock")).toBe(true);
      expect(texts[0]).toContain("https://slack.com/oauth/v2/authorize?");
    },
  );

  it("still sends the authorize link when the token cannot be deleted", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error("Slack API chat.postMessage error: token_revoked");
        },
        "kv.delete": () => {
          throw new Error("kv down");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "no-token" });
    expect(texts[0]).toContain("https://slack.com/oauth/v2/authorize?");
  });

  it("names any other refusal and releases the lock", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error("Slack API chat.postMessage error: msg_too_long");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "slack-refused" });
    expect(texts[0]).toContain("msg_too_long");
    expect(calls.filter((c) => c.name === "kv.unlock")).toHaveLength(1);
    expect(calls.some((c) => c.name === "kv.delete")).toBe(false);
  });

  it.each([
    "Slack API chat.postMessage error: internal_error",
    "Slack API chat.postMessage error: fatal_error",
    "Slack API chat.postMessage error: request_timeout",
    "Slack API chat.postMessage error: service_unavailable",
    "Slack API chat.postMessage error: unknown",
    "fetch failed",
  ])("holds the lock when Slack did not confirm the post: %s", async (message) => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error(message);
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "unconfirmed" });
    expect(calls.some((c) => c.name === "kv.unlock")).toBe(false);
    expect(calls.some((c) => c.name === "kv.delete")).toBe(false);
    expect(texts).toEqual([
      "Slack did not confirm the repost. Check #amplify-wider. If the note is not there, " +
        "click Repost again in 5 minutes.",
    ]);
  });

  it("says so when no repost channel is configured", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    const { AMPLIFIER_REPOST_CHANNEL: _dropped, ...noChannel } = env;
    const result = await repostImpl(ctx, input, noChannel, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "no-repost-channel" });
    expect(calls).toHaveLength(0);
    expect(texts[0]).toContain("AMPLIFIER_REPOST_CHANNEL");
  });

  it("posts nothing and skips the reaction under DRY_RUN", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    const result = await repostImpl(
      ctx,
      input,
      { ...env, DRY_RUN: "true" },
      {
        fetchImpl,
        now: () => NOW,
        kv: storedToken(),
      },
    );

    expect(result).toEqual({ reposted: false });
    expect(posted(calls)).toHaveLength(0);
    expect(calls.some((c) => c.name === "slack.addReaction")).toBe(false);
    expect(texts).toEqual([]);
  });
});

describe("repostImpl and a repeat click", () => {
  it("claims the note before it posts the parent", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    await repostImpl(ctx, input, env, { fetchImpl, now: () => NOW, kv: storedToken() });

    const names = calls.map((c) => c.name);
    expect(names.indexOf("kv.lock")).toBeLessThan(names.indexOf("amplifier.postNote"));
    expect(calls.find((c) => c.name === "kv.lock")?.input).toEqual({
      key: repostInflightKey(noteKey(["1"])),
      token: expect.stringMatching(/^amplifier:run:/),
      ttlSeconds: INFLIGHT_TTL_SECONDS,
    });
  });

  it("keeps the lock once the thread is posted, so a retry cannot post it twice", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result.reposted).toBe(true);
    expect(calls.some((c) => c.name === "kv.unlock")).toBe(false);
  });

  it("posts nothing when the note is already reposted, and says so", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "kv.get": ({ key }: { key: string }) => {
          if (key === repostedKey(noteKey(["1"]))) return { value: "reposted" };
          return { value: JSON.stringify(stored) };
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "already-reposted" });
    expect(posted(calls)).toEqual([]);
    expect(texts).toEqual(["Somebody already reposted this note to #amplify-wider."]);
  });

  it("posts nothing while another click is reposting, and says so", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers({ "kv.lock": () => ({ acquired: false }) }));
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result).toEqual({ reposted: false, reason: "repost-in-flight" });
    expect(posted(calls)).toEqual([]);
    expect(texts).toEqual([
      "This note is being reposted to #amplify-wider right now. Check the channel in a few " +
        "minutes, and click again if nothing landed.",
    ]);
  });

  it("releases the lock when Slack refuses the clicker the channel", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error("Slack API chat.postMessage error: not_in_channel");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result.reason).toBe("not-in-channel");
    // Released, so the same person can join the channel and click again.
    expect(calls.find((c) => c.name === "kv.unlock")?.input).toEqual({
      key: repostInflightKey(noteKey(["1"])),
      token: expect.stringMatching(/^amplifier:run:/),
    });
    expect(texts[0]).toContain("Join #amplify-wider");
  });

  it("refuses a reposted note before it asks the clicker to authorize", async () => {
    const { texts, fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "kv.get": ({ key }: { key: string }) => {
          if (key === repostedKey(noteKey(["1"]))) return { value: "reposted" };
          return { value: JSON.stringify(stored) };
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: fakeTokenStore().kv,
    });

    expect(result).toEqual({ reposted: false, reason: "already-reposted" });
    expect(texts).toEqual(["Somebody already reposted this note to #amplify-wider."]);
    expect(calls.some((c) => c.name === "kv.lock")).toBe(false);
  });

  it("releases the lock when Slack refuses the post, so the next click can try", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(
      handlers({
        "amplifier.postNote": () => {
          throw new Error("Slack API chat.postMessage error: ratelimited");
        },
      }),
    );
    const result = await repostImpl(ctx, input, env, {
      fetchImpl,
      now: () => NOW,
      kv: storedToken(),
    });

    expect(result.reason).toBe("slack-refused");
    expect(calls.find((c) => c.name === "kv.unlock")?.input).toEqual({
      key: repostInflightKey(noteKey(["1"])),
      token: expect.stringMatching(/^amplifier:run:/),
    });
  });

  it("takes no lock in a dry run", async () => {
    const { fetchImpl } = collectReplies();
    const { ctx, calls } = taskCtx(handlers());
    await repostImpl(
      ctx,
      input,
      { ...env, DRY_RUN: "true" },
      { fetchImpl, now: () => NOW, kv: storedToken() },
    );

    expect(calls.some((c) => c.name === "kv.lock")).toBe(false);
  });
});
