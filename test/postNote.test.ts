import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { postNoteImpl } from "../src/slack/postNote.js";
import { writeUserToken } from "../src/slack/userTokens.js";
import { taskCtx } from "./support/taskCtx.js";
import { fakeTokenStore } from "./support/tokenStore.js";

interface Sent {
  url: string;
  authorization?: string;
  body: Record<string, unknown>;
}

/** Stub global fetch, recording every request the Slack port makes. */
function captureFetch(json: unknown): { sent: Sent[]; restore: () => void } {
  const sent: Sent[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((async (
    url: string,
    init: { body: string; headers: Record<string, string> },
  ) => {
    sent.push({
      url: String(url),
      ...(init.headers.authorization ? { authorization: init.headers.authorization } : {}),
      body: JSON.parse(init.body) as Record<string, unknown>,
    });
    return { ok: true, status: 200, text: async () => "ok", json: async () => json };
  }) as unknown as typeof fetch);
  return { sent, restore: () => spy.mockRestore() };
}

const userEnv = {
  SLACK_BOT_TOKEN: "xoxb-test",
  AMPLIFIER_TOKEN_KEY: randomBytes(32).toString("base64"),
};

const OK = { ok: true, channel: "C1", ts: "1.1" };

describe("postNoteImpl", () => {
  const message = { text: "Origin is a supported Git provider.", markdown: "line\n\nlink" };

  it("turns off unfurling on chat.postMessage", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      const result = await postNoteImpl(
        ctx,
        { ...message, channel: "#social" },
        { SLACK_BOT_TOKEN: "xoxb-test" },
      );
      expect(result).toEqual({ delivered: true, channel: "C1", ts: "1.1" });
      expect(sent).toHaveLength(1);
      expect(sent[0]?.url).toBe("https://slack.com/api/chat.postMessage");
      expect(sent[0]?.body).toMatchObject({
        channel: "#social",
        unfurl_links: false,
        unfurl_media: false,
      });
    } finally {
      restore();
    }
  });

  it("sends the call to a loopback stub when SLACK_API_BASE_URL names one", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(
        ctx,
        { ...message, channel: "#social" },
        { SLACK_BOT_TOKEN: "xoxb-test", SLACK_API_BASE_URL: "http://localhost:8787/slack" },
      );
      expect(sent[0]?.url).toBe("http://localhost:8787/slack/chat.postMessage");
    } finally {
      restore();
    }
  });

  it("refuses to send the token to a host that is not Slack or the stub", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await expect(
        postNoteImpl(
          ctx,
          { ...message, channel: "#social" },
          { SLACK_BOT_TOKEN: "xoxb-test", SLACK_API_BASE_URL: "https://slack.com.evil.io/api" },
        ),
      ).rejects.toThrow(/SLACK_BOT_TOKEN would be sent to slack\.com\.evil\.io/);
      expect(sent).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("keeps the blocks the template built", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(ctx, { ...message, channel: "#social" }, { SLACK_BOT_TOKEN: "xoxb-test" });
      expect(sent[0]?.body["blocks"]).toEqual([
        { type: "section", text: { type: "mrkdwn", text: "line\n\nlink" } },
      ]);
    } finally {
      restore();
    }
  });

  it("adds thread_ts alongside the unfurl fields", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(
        ctx,
        { ...message, channel: "#social", threadTs: "1758000000.000100" },
        { SLACK_BOT_TOKEN: "xoxb-test" },
      );
      expect(sent[0]?.body).toMatchObject({
        thread_ts: "1758000000.000100",
        unfurl_links: false,
        unfurl_media: false,
      });
    } finally {
      restore();
    }
  });

  it("broadcasts a reply to the channel when broadcast is set", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(
        ctx,
        { ...message, channel: "#social", threadTs: "1758000000.000100", broadcast: true },
        { SLACK_BOT_TOKEN: "xoxb-test" },
      );
      expect(sent[0]?.body).toMatchObject({
        thread_ts: "1758000000.000100",
        reply_broadcast: true,
      });
    } finally {
      restore();
    }
  });

  it("sends no reply_broadcast on a message that is not a reply", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(
        ctx,
        { ...message, channel: "#social", broadcast: true },
        { SLACK_BOT_TOKEN: "xoxb-test" },
      );
      expect(sent[0]?.body).not.toHaveProperty("reply_broadcast");
    } finally {
      restore();
    }
  });

  it("sends no reply_broadcast on an ordinary reply", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(
        ctx,
        { ...message, channel: "#social", threadTs: "1758000000.000100" },
        { SLACK_BOT_TOKEN: "xoxb-test" },
      );
      expect(sent[0]?.body).not.toHaveProperty("reply_broadcast");
    } finally {
      restore();
    }
  });

  it("sends no thread_ts when the message is not a reply", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(ctx, { ...message, channel: "#social" }, { SLACK_BOT_TOKEN: "xoxb-test" });
      expect(sent[0]?.body).not.toHaveProperty("thread_ts");
    } finally {
      restore();
    }
  });

  it("authorizes with the stored token of asUserId", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx, calls } = taskCtx({});
      const { kv } = fakeTokenStore();
      await writeUserToken("U9", "xoxp-person", userEnv, kv);
      await postNoteImpl(ctx, { ...message, channel: "#social", asUserId: "U9" }, userEnv, { kv });
      expect(sent[0]?.authorization).toBe("Bearer xoxp-person");
      expect(calls).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("throws when asUserId has no usable token, and does not use the bot token", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      const { kv } = fakeTokenStore();
      await expect(
        postNoteImpl(ctx, { ...message, channel: "#social", asUserId: "U9" }, userEnv, { kv }),
      ).rejects.toThrow("No usable Slack token for U9.");
      expect(sent).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("authorizes with the bot token when asUserId is not set", async () => {
    const { sent, restore } = captureFetch(OK);
    try {
      const { ctx } = taskCtx({});
      await postNoteImpl(ctx, { ...message, channel: "#social" }, { SLACK_BOT_TOKEN: "xoxb-test" });
      expect(sent[0]?.authorization).toBe("Bearer xoxb-test");
    } finally {
      restore();
    }
  });

  it("throws with no bot token", async () => {
    const { sent, restore } = captureFetch({});
    try {
      const { ctx } = taskCtx({});
      await expect(postNoteImpl(ctx, { ...message, channel: "#social" }, {})).rejects.toThrow(
        /Slack is not configured/,
      );
      expect(sent).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("throws with a bot token and no channel", async () => {
    const { sent, restore } = captureFetch({});
    try {
      const { ctx } = taskCtx({});
      await expect(postNoteImpl(ctx, message, { SLACK_BOT_TOKEN: "xoxb-test" })).rejects.toThrow(
        /Slack is not configured/,
      );
      expect(sent).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("throws when only an incoming webhook is configured", async () => {
    const { sent, restore } = captureFetch({});
    try {
      const { ctx } = taskCtx({});
      await expect(
        postNoteImpl(
          ctx,
          { ...message, channel: "#social" },
          {
            SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T/B/X",
          },
        ),
      ).rejects.toThrow(/Slack is not configured/);
      expect(sent).toHaveLength(0);
    } finally {
      restore();
    }
  });
});
