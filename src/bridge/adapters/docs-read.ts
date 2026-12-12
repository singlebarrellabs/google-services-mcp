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
// text, which is derived here from the document's `textRun` nodes.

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

/** Collect every `textRun.content` in document order (paragraphs, tables, list items). */
function collectTextRuns(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectTextRuns(item, out);
    return;
  }
  const record = asRecord(node);
  if (record === undefined) return;
  for (const [key, value] of Object.entries(record)) {
    if (key === "textRun") {
      const run = asRecord(value);
      if (typeof run?.content === "string") out.push(run.content);
      continue;
    }
    collectTextRuns(value, out);
  }
}

function documentText(raw: unknown): string {
  const content = documentContent(raw);
  if (typeof content === "string") return content;
  const record = asRecord(content);
  if (record !== undefined) {
    for (const key of ["text", "plainText"]) {
      const value = record[key];
      if (typeof value === "string") return value;
    }
  }
  const runs: string[] = [];
  collectTextRuns(content, runs);
  const text = runs.join("");
  if (text.length > 0) return text;
  // Nothing recognizable: return the structure rather than claiming the read failed.
  return JSON.stringify(content, null, 2);
}

export const DocsReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_docs_get",
    domain: "docs",
    googleTool: "read_doc",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => compact({ documentId: args.documentId }),
    mapResult: (raw) => documentContent(raw),
  },
  {
    localName: "google_docs_read",
    domain: "docs",
    // Mapping-table note: this is marked direct, but read_doc answers with the
    // structural document, so plain text is derived from its textRun nodes
    // instead of being returned by Google verbatim.
    googleTool: "read_doc",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => compact({ documentId: args.documentId }),
    mapResult: (raw) => documentText(raw),
  },
];
