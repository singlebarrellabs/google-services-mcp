// Read-only Docs adapters.
//
// Measured against the live unauthenticated `tools/list` on 2026-12-11
// (`https://docsmcp.googleapis.com/mcp/v1`, 2 tools):
//
//   read_doc     documentId, commentsIncluded
//                (output: { content: <JSON representation of the document> })
//   update_doc   write tool, not bridged in read-only mode
//
// Both local tools are `documentId`, so mapArgs is a straight pass-through.
// `google_docs_get` wants the structural JSON; `google_docs_read` wants plain
// text, which is derived from the same body the REST text helper reads.
//
// Value-level audit 2026-12-17: `read_doc` returns the document in tabs form
// (`content.tabs[].documentTab`), while the REST `documents.get` result the
// local tool returns carries the first tab's `body`, `documentStyle` and
// `namedStyles` at the top level and no `tabs`. Lifting those three fields from
// the first tab matches REST key for key and value for value on a single-tab
// document and on a document with three tabs (REST also reports only the first
// tab). Derived text matched REST, including table flattening. Both adapters
// are `exact`; they stay held from `auto` as a precaution for the strict
// surface's form-elicitation gate (docs/TOOLS.md), which did not prompt in the
// 2026-12-17 audit.

import { documentTextFromContent } from "../../services/docs.js";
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

/** read_doc declares the document under `content`; accept a bare document too. */
function documentContent(raw: unknown): unknown {
  if (typeof raw === "string") return raw;
  const record = asRecord(raw);
  if (record !== undefined && record.content !== undefined) return record.content;
  return raw;
}

/**
 * Project the upstream tabs representation onto the REST document shape:
 * the first tab's `body`, `documentStyle` and `namedStyles` sit at the top
 * level and `tabs` is absent.
 */
function normalizeDocument(raw: unknown): unknown {
  const content = documentContent(raw);
  const record = asRecord(content);
  if (record === undefined) return content;
  const tabs = record.tabs;
  if (!Array.isArray(tabs) || tabs.length === 0) return content;
  const documentTab = asRecord(asRecord(tabs[0])?.documentTab);
  if (documentTab === undefined) return content;
  const { tabs: _tabs, ...rest } = record;
  return compact({
    ...rest,
    body: documentTab.body,
    documentStyle: documentTab.documentStyle,
    namedStyles: documentTab.namedStyles,
  });
}

function documentText(raw: unknown): string {
  const content = normalizeDocument(raw);
  if (typeof content === "string") return content;
  const record = asRecord(content);
  if (record !== undefined) {
    for (const key of ["text", "plainText"]) {
      const value = record[key];
      if (typeof value === "string") return value;
    }
    const body = asRecord(record.body);
    if (body !== undefined) {
      return documentTextFromContent(body.content as Parameters<typeof documentTextFromContent>[0]);
    }
  }
  // Nothing recognizable: return the structure rather than claiming the read failed.
  return JSON.stringify(content, null, 2);
}

export const DocsReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_docs_get",
    domain: "docs",
    googleTool: "read_doc",
    readOnly: true,
    parity: "exact",
    // Precautionary hold: upstream may ask for form elicitation on files the
    // app cannot open directly (not triggered in the 2026-12-17 audit); keep
    // the tool on REST in auto so those files still work.
    holdFromAuto: true,
    mapArgs: (args) => compact({ documentId: args.documentId }),
    mapResult: normalizeDocument,
  },
  {
    localName: "google_docs_read",
    domain: "docs",
    googleTool: "read_doc",
    readOnly: true,
    parity: "exact",
    holdFromAuto: true,
    mapArgs: (args) => compact({ documentId: args.documentId }),
    mapResult: documentText,
  },
];
