// Google Tasks MCP ids and Google Tasks REST ids encode the same value
// differently: the REST API returns unpadded base64url, while the MCP endpoint
// returns the raw string. Measured 2026-12-14 on live tasks and task lists:
// REST `QU5kMkZzams0ZWwtclU3Tw` decodes to MCP `ANd2Fsjk4el-rU7O`, and the
// round trip is exact. An unauthenticated `tools/list` against
// https://tasksmcp.googleapis.com/mcp/v1 on 2026-12-14 describes the Task `id`
// field as: "Task IDs are not interchangeable with those of the Google Tasks
// REST API."
//
// In a live sample on 2026-12-14, 63 of 64 task ids and the named-list id were
// 16 base64url characters; the remaining task id, in the default list, used a
// `digits:digits:digits` shape. Only the 16-character raw shape is converted:
// accepting the digits shape as well would overlap with 16-character raw ids,
// because some 16-character base64url strings decode to a digits-shaped value.
// The digits-shaped id is returned unchanged with a warning and refused on
// writes; use --mode rest for that task. The argument path accepts only
// canonical base64url whose decoded value is a 16-character raw id, so any
// other shape is refused before an upstream call. A result path leaves an
// unrecognized id unchanged and adds a warning rather than failing after a
// write or failing an entire list. The default list itself uses `~default` (or
// `@default` locally).

// `(?![\s\S])` asserts exact end-of-input explicitly: `$` has the
// same meaning without the `m` flag, but the lookahead cannot be misread.
const BASE64URL = /^[A-Za-z0-9_-]+(?![\s\S])/;
const RAW_TASK_OR_LIST_ID = /^[A-Za-z0-9_-]{16}(?![\s\S])/;

/** Whether a raw id from Google matches the observed task and list id shape. */
export function isRecognizedTasksId(raw: string): boolean {
  return RAW_TASK_OR_LIST_ID.test(raw);
}

/** Warning added when an upstream result carries an id outside the observed shapes. */
export const UNRECOGNIZED_TASK_ID_WARNING =
  "Google returned a Tasks id outside the observed raw-id shapes; it is shown unchanged and must not be reused on bridged Tasks writes.";

function invalidRestId(label: string): Error {
  return new Error(
    `${label} is not a Google Tasks REST id. Expected the base64url id of a task or list returned by a google_tasks_ tool; use @default for the default list.`,
  );
}

/** Convert a Google Tasks REST id to the raw id Google's MCP tools take. */
export function restIdToMcp(encoded: string, label: string): string {
  if (!BASE64URL.test(encoded)) throw invalidRestId(label);
  const raw = Buffer.from(encoded, "base64url").toString("utf8");
  if (!isRecognizedTasksId(raw) || Buffer.from(raw, "utf8").toString("base64url") !== encoded) {
    throw invalidRestId(label);
  }
  return raw;
}

/**
 * Convert a local REST-encoded Tasks id to the raw id Google's MCP tools take,
 * leaving a value that is not a recognized REST encoding unchanged. Use this
 * where the same field also accepts an upstream raw id, such as a Google-only
 * proxy whose caller may pass an id from either surface.
 */
export function restIdToMcpIfEncoded(encoded: string): string {
  if (!BASE64URL.test(encoded)) return encoded;
  const raw = Buffer.from(encoded, "base64url").toString("utf8");
  if (!isRecognizedTasksId(raw) || Buffer.from(raw, "utf8").toString("base64url") !== encoded) {
    return encoded;
  }
  return raw;
}

/**
 * Convert a raw id from Google's MCP tools to the REST id local tools use.
 * Returns an unrecognized id unchanged; callers flag it with
 * `UNRECOGNIZED_TASK_ID_WARNING`.
 */
export function mcpIdToRest(raw: string): string {
  if (!isRecognizedTasksId(raw)) return raw;
  return Buffer.from(raw, "utf8").toString("base64url");
}
