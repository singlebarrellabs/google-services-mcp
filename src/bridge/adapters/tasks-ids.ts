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
// 16 base64url characters; the remaining task id used the default list's
// `digits:digits:digits` shape. The conversion accepts only canonical
// base64url whose decoded value matches one of those observed shapes, so an id
// in any other shape fails closed instead of being re-decoded. The default
// list itself uses `~default` (or `@default` locally).

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const RAW_TASK_OR_LIST_ID = /^[A-Za-z0-9_-]{16}$/;
const RAW_DEFAULT_LIST_ID = /^\d+:\d+:\d+$/;

function isRawTasksId(raw: string): boolean {
  return RAW_TASK_OR_LIST_ID.test(raw) || RAW_DEFAULT_LIST_ID.test(raw);
}

function invalidRestId(label: string): Error {
  return new Error(
    `${label} is not a Google Tasks REST id. Expected the base64url id of a task or list returned by a google_tasks_ tool; use @default for the default list.`,
  );
}

/** Convert a Google Tasks REST id to the raw id Google's MCP tools take. */
export function restIdToMcp(encoded: string, label: string): string {
  if (!BASE64URL.test(encoded)) throw invalidRestId(label);
  const raw = Buffer.from(encoded, "base64url").toString("utf8");
  if (!isRawTasksId(raw) || Buffer.from(raw, "utf8").toString("base64url") !== encoded) {
    throw invalidRestId(label);
  }
  return raw;
}

/** Convert a raw id from Google's MCP tools to the REST id local tools use. */
export function mcpIdToRest(raw: string): string {
  if (!isRawTasksId(raw)) {
    throw new Error(
      "Google returned a Tasks id in an unrecognized format; use --mode rest to read it.",
    );
  }
  return Buffer.from(raw, "utf8").toString("base64url");
}
