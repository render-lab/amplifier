import { task, type TaskContext } from "@renderinc/sdk/workflows";
import {
  postMessageImpl,
  SLACK_RETRY,
  webApiPort,
  type PostMessageInput,
  type PostMessageResult,
  type SlackDeps,
  type SlackPort,
} from "@render-lab/tasks-slack";
import { SLACK_API_BASE_URL, slackBaseUrl } from "./api.js";
import { readUserToken, type TokenStore } from "./userTokens.js";

export interface PostNoteInput extends PostMessageInput {
  /** Parent message `ts`, to post this message as a reply in that thread. */
  threadTs?: string;
  /** Slack id of the person to post as. The bot posts when this is not set. */
  asUserId?: string;
  /** Whether a threaded reply also shows in the channel. Ignored without `threadTs`. */
  broadcast?: boolean;
}

export interface PostNoteDeps {
  /** Where the user token of `asUserId` is stored. */
  kv?: TokenStore;
}

/**
 * Slack unfurls every link it finds, including links inside a section block's
 * mrkdwn, so emptying `text` of URLs is not enough to stop the preview cards.
 * `chat.postMessage` accepts `unfurl_links` and `unfurl_media`, but
 * `@render-lab/tasks-slack` 0.3.0 sends neither and exposes no option for them.
 * Until it does, add them to the request body on the way out.
 *
 * `thread_ts` and `reply_broadcast` ride the same rewrite. `PostMessageInput`
 * has no field for either in 0.3.0 and `postMessageImpl` builds the Web API
 * body from `channel`, `text` and `blocks` alone, so the body is the only place
 * to add them.
 */
const UNFURL_OFF = { unfurl_links: false, unfurl_media: false };

/** The fields `rewriteBody` adds to a reply, beyond what the vendor sends. */
interface ReplyFields {
  threadTs?: string;
  broadcast?: boolean;
}

function rewriteBody(body: string, reply: ReplyFields): string {
  const parsed = JSON.parse(body) as Record<string, unknown>;
  return JSON.stringify({
    ...parsed,
    ...UNFURL_OFF,
    ...(reply.threadTs ? { thread_ts: reply.threadTs } : {}),
    ...(reply.threadTs && reply.broadcast ? { reply_broadcast: true } : {}),
  });
}

/**
 * `WebFetchLike` and `FetchLike` take the same `init` shape and differ only in
 * the response shape (`WebFetchLike` also requires `json()`), so one function
 * satisfies both without a cast.
 *
 * `slackBaseUrl` redirects the call to a local stub, the way
 * `TYPEFULLY_BASE_URL` does for Typefully. `webApiPort` builds the Slack host
 * into the URL itself, so rewriting the URL here is the only route.
 */
function outgoingFetch(reply: ReplyFields, env: NodeJS.ProcessEnv) {
  const base = slackBaseUrl(env);
  return (url: string, init: { body: string }) =>
    fetch(url.replace(SLACK_API_BASE_URL, base), {
      ...init,
      body: rewriteBody(init.body, reply),
    });
}

/**
 * The incoming-webhook port, which amplifier no longer uses.
 *
 * `SlackDeps.slack` is required, and `postMessageImpl` reaches for it only when
 * a channel or a bot token is missing. `postNoteImpl` throws before that, so
 * this port is unreachable — it throws rather than logging to the console,
 * because a silent `delivered: false` is how the webhook path used to report
 * that nothing was posted.
 */
const noWebhookPort: SlackPort = {
  post() {
    throw new Error(
      "amplifier posts through the Slack Web API only. Set SLACK_BOT_TOKEN and SLACK_CHANNEL.",
    );
  },
};

/**
 * The vendor's Web API port with unfurling off, and `thread_ts` and
 * `reply_broadcast` added.
 *
 * Built per call, so SLACK_BOT_TOKEN is read at call time and never at import.
 * A user token is applied by handing `webApiPort` a copy of the environment
 * with SLACK_BOT_TOKEN replaced, which keeps posting-as-a-person inside the
 * vendor's own client instead of adding a second HTTP path.
 */
function slackDeps(
  env: NodeJS.ProcessEnv,
  input: PostNoteInput,
  asUserToken: string | undefined,
): SlackDeps {
  const tokenEnv = asUserToken ? { ...env, SLACK_BOT_TOKEN: asUserToken } : env;
  return {
    slack: noWebhookPort,
    web: webApiPort({
      fetchImpl: outgoingFetch(
        {
          ...(input.threadTs ? { threadTs: input.threadTs } : {}),
          ...(input.broadcast ? { broadcast: true } : {}),
        },
        env,
      ),
      env: tokenEnv,
    }),
  };
}

/**
 * Raw implementation of amplifier.postNote.
 *
 * Throws when Slack is not configured, instead of letting the port log the note
 * to the console and return `delivered: false`. A run that cannot post must not
 * report success.
 *
 * Both a channel and a bot token are required, because `postMessageImpl` takes
 * the Web API route only when it has both, and only that route returns the `ts`
 * a thread reply needs.
 *
 * Also throws when `asUserId` has no usable token. The bot token is not a
 * fallback, because the note would then post under the wrong name.
 */
export async function postNoteImpl(
  ctx: TaskContext,
  input: PostNoteInput,
  env: NodeJS.ProcessEnv = process.env,
  deps: PostNoteDeps = {},
): Promise<PostMessageResult> {
  if (!input.channel || !env.SLACK_BOT_TOKEN) {
    throw new Error(
      "Slack is not configured, so the note was not posted. Set SLACK_BOT_TOKEN together " +
        "with SLACK_CHANNEL.",
    );
  }
  let asUserToken: string | undefined;
  if (input.asUserId !== undefined) {
    // Read inside the task that uses it.
    const stored = await readUserToken(input.asUserId, env, deps.kv);
    if (stored === null) throw new Error(`No usable Slack token for ${input.asUserId}.`);
    asUserToken = stored;
  }
  return postMessageImpl(ctx, input, slackDeps(env, input, asUserToken));
}

/**
 * Post one note, threaded when `threadTs` is set and as a person when
 * `asUserId` is. A threaded reply also shows in the channel when `broadcast`
 * is set.
 */
export const postNote = task({ name: "amplifier.postNote", retry: SLACK_RETRY }, postNoteImpl);
