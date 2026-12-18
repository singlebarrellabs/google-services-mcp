// Read-only Slides adapters.
//
// Measured against the live unauthenticated `tools/list` on 2026-12-11
// (`https://slidesmcp.googleapis.com/mcp/v1`, 4 tools):
//
//   read_presentation  presentationId, fields[], commentsIncluded
//                      (output: { content: <Slides API Presentation> })
//   read_slide_page    presentationId, pageId, fields[], commentsIncluded
//                      (output: { content: <Slides API Page> })
//   read_slide_page_thumbnail  not mapped to a local tool (REST-only gap)
//   update_presentation        write tool, not bridged in read-only mode
//
// The local page argument is `pageObjectId`; upstream calls it `pageId`.
//
// Value-level audit 2026-12-17: `read_presentation` and `read_slide_page`
// matched the REST presentation and page key for key and value for value on a
// two-slide deck with a created text box and text (REST and bridge each read
// the same file). Both adapters are `exact`; they stay held from `auto` as a
// precaution for the strict surface's form-elicitation gate (docs/TOOLS.md),
// which did not prompt in the 2026-12-17 audit.

import type { BridgedToolAdapter } from "../adapter.js";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function compact(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Both readers declare the resource under `content`; accept a bare resource too. */
function contentOf(raw: unknown): unknown {
  const record = asRecord(raw);
  if (record !== undefined && record.content !== undefined) return record.content;
  return raw;
}

export const SlidesReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_slides_get",
    domain: "slides",
    googleTool: "read_presentation",
    readOnly: true,
    parity: "exact",
    // Precautionary hold: upstream may ask for form elicitation on files the
    // app cannot open directly (not triggered in the 2026-12-17 audit); keep
    // the tool on REST in auto so those files still work.
    holdFromAuto: true,
    mapArgs: (args) => compact({ presentationId: args.presentationId }),
    mapResult: (raw) => contentOf(raw),
  },
  {
    localName: "google_slides_get_page",
    domain: "slides",
    googleTool: "read_slide_page",
    readOnly: true,
    parity: "exact",
    holdFromAuto: true,
    mapArgs: (args) => compact({ presentationId: args.presentationId, pageId: args.pageObjectId }),
    mapResult: (raw) => contentOf(raw),
  },
];
