import { describe, expect, it } from "vitest";
import type { PostMessageInput } from "@render-lab/tasks-slack";
import { leadOf, withLead, withoutFailureLine } from "../src/amplifier/lead.js";
import {
  repostBlock,
  section,
  SUMMARY_FAILED_LINE,
  THREAD_MARKER,
} from "../src/amplifier/template.js";

/** A thread parent, the shape `renderParent` builds with a summary. */
function parent(): PostMessageInput {
  return {
    text: "Old summary",
    blocks: [
      section(
        `Old summary${THREAD_MARKER}\n\n_X had not published yet, so there is no link for it._`,
      ),
      repostBlock("amplify-queue", "amplifier:note:1"),
    ],
  };
}

/** The same parent as Slack echoes it back, with the marker as a shortcode. */
function echoedParent(): PostMessageInput {
  return {
    text: "Old summary",
    blocks: [
      section("Old summary :thread:\n\n_X had not published yet, so there is no link for it._"),
      repostBlock("amplify-queue", "amplifier:note:1"),
    ],
  };
}

/** The failure line as notes stored by an earlier version carry it. */
const OLD_LINE = "_(Summarization LLM call failed: timeout)_";

/** Every form of the failure line that a stored note can carry. */
const FAILURE_LINES = [
  ["the current line", SUMMARY_FAILED_LINE],
  ["the old line", OLD_LINE],
  ["an old line of several lines", "_(Summarization LLM call failed: timeout\nrequest id 7)_"],
] as const;

/** A flat note whose summary failed, the shape `renderFlatNote` builds. */
function fallback(failureLine: string = SUMMARY_FAILED_LINE): PostMessageInput {
  return {
    text: "New Render social post!",
    blocks: [
      section(`New Render social post!\n${failureLine}\n\n> preview\n\n<https://x.com/1|X>`),
    ],
  };
}

describe("leadOf", () => {
  it("reads the lead line without the thread marker", () => {
    expect(leadOf(parent())).toBe("Old summary");
  });

  it("reads the lead line of a note whose summary failed", () => {
    expect(leadOf(fallback())).toBe("New Render social post!");
  });

  it("strips the marker Slack echoed back as a shortcode", () => {
    expect(leadOf(echoedParent())).toBe("Old summary");
  });

  it("has no lead for a message with no section block", () => {
    expect(leadOf({ text: "hi" })).toBeUndefined();
  });
});

describe("withLead", () => {
  it("replaces the lead line and keeps the marker and the rest of the block", () => {
    const edited = withLead(parent(), "A new lead line");

    expect(edited?.blocks?.[0]).toEqual(
      section(
        `A new lead line${THREAD_MARKER}\n\n_X had not published yet, so there is no link for it._`,
      ),
    );
  });

  it("keeps the buttons, so an edited note is still repostable", () => {
    const edited = withLead(parent(), "A new lead line");

    expect(edited?.blocks?.[1]).toEqual(repostBlock("amplify-queue", "amplifier:note:1"));
  });

  it("rewrites the notification fallback without the marker", () => {
    expect(withLead(parent(), "A new lead line")?.text).toBe("A new lead line");
  });

  it.each(FAILURE_LINES)("drops %s, because a person wrote the lead", (_name, line) => {
    const edited = withLead(fallback(line), "A new lead line");

    expect(edited?.blocks?.[0]).toEqual(
      section("A new lead line\n\n> preview\n\n<https://x.com/1|X>"),
    );
  });

  it("keeps a submitted lead that contains the failure line", () => {
    const lead = `A new lead line\n${SUMMARY_FAILED_LINE}`;

    const edited = withLead(fallback(OLD_LINE), lead);

    expect(edited?.blocks?.[0]).toEqual(section(`${lead}\n\n> preview\n\n<https://x.com/1|X>`));
  });

  it("writes one marker when the submitted lead still carries the shortcode", () => {
    const edited = withLead(parent(), "A new lead line :thread:");

    expect(edited?.blocks?.[0]).toEqual(
      section(
        `A new lead line${THREAD_MARKER}\n\n_X had not published yet, so there is no link for it._`,
      ),
    );
    expect(edited?.text).toBe("A new lead line");
  });

  it("keeps the marker when the stored line carries the shortcode", () => {
    const edited = withLead(echoedParent(), "A new lead line");

    expect(edited?.blocks?.[0]).toEqual(
      section(
        `A new lead line${THREAD_MARKER}\n\n_X had not published yet, so there is no link for it._`,
      ),
    );
  });

  it("has nothing to edit in a message with no section block", () => {
    expect(withLead({ text: "hi" }, "A new lead line")).toBeNull();
  });
});

describe("withoutFailureLine", () => {
  it.each(FAILURE_LINES)("removes %s and keeps the preview and the links", (_name, line) => {
    expect(withoutFailureLine(fallback(line))).toEqual({
      text: "New Render social post!",
      blocks: [section("New Render social post!\n\n> preview\n\n<https://x.com/1|X>")],
    });
  });

  it("returns a message with no section block unchanged", () => {
    expect(withoutFailureLine({ text: "hi" })).toEqual({ text: "hi" });
  });
});
