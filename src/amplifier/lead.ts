import type { PostMessageInput } from "@render-lab/tasks-slack";
import { section, sectionMrkdwn, THREAD_MARKER, THREAD_MARKER_PATTERN } from "./template.js";

/**
 * The failure line under the lead: `SUMMARY_FAILED_LINE`, or the older form that
 * stored notes carry. The error text in the older form can span several lines,
 * so match against the whole section text.
 */
const FAILURE_LINE =
  /\n_(?:\(Summarization LLM call failed:[\s\S]*?\)|This note has no automatic summary\.)_(?=\n|$)/;

/** Index of the first section block, or -1. */
function sectionIndex(message: PostMessageInput): number {
  return (message.blocks ?? []).findIndex((block) => block["type"] === "section");
}

/** The first section block's mrkdwn, given the index `sectionIndex` reported. */
function sectionText(message: PostMessageInput, index: number): string | undefined {
  return sectionMrkdwn((message.blocks ?? [])[index]);
}

/** The same note with `text` as its first section block. */
function withSectionText(message: PostMessageInput, index: number, text: string): PostMessageInput {
  const blocks = [...(message.blocks ?? [])];
  blocks[index] = section(text);
  return { ...message, blocks };
}

/** The same note without the failure line in its first section block. */
export function withoutFailureLine(message: PostMessageInput): PostMessageInput {
  const index = sectionIndex(message);
  const text = sectionText(message, index);
  if (text === undefined) return message;
  return withSectionText(message, index, text.replace(FAILURE_LINE, ""));
}

/**
 * A note's lead line without the 🧵, which is what the modal prefills.
 *
 * It comes from the rendered message, because nothing stores the group.
 */
export function leadOf(message: PostMessageInput): string | undefined {
  const index = sectionIndex(message);
  if (index === -1) return undefined;
  const text = sectionText(message, index);
  if (text === undefined) return undefined;
  const first = text.split("\n")[0] ?? "";
  const lead = first.replace(THREAD_MARKER_PATTERN, "");
  return lead === "" ? undefined : lead;
}

/**
 * The same note with a new lead line, or null when it has no section block.
 *
 * In the first section block, the first line changes and the failure line goes,
 * because a person wrote the new lead. The links, the quoted preview, the
 * dropped-platform line and the buttons record what the run posted, so an edit
 * leaves them alone. `text` is the notification fallback, which carries no marker.
 */
export function withLead(message: PostMessageInput, lead: string): PostMessageInput | null {
  const index = sectionIndex(message);
  const text = sectionText(message, index);
  if (index === -1 || text === undefined) return null;

  // Remove the failure line before the new lead goes in, so the pattern never
  // matches text that a person wrote.
  const [first = "", ...rest] = text.replace(FAILURE_LINE, "").split("\n");
  const marker = THREAD_MARKER_PATTERN.test(first) ? THREAD_MARKER : "";

  // The submitted lead can still end in a marker, from a modal opened before
  // `leadOf` stripped the shortcode form. Strip it rather than write it twice.
  const written = lead.replace(THREAD_MARKER_PATTERN, "");

  const edited = withSectionText(message, index, [`${written}${marker}`, ...rest].join("\n"));
  return { ...edited, text: written };
}
