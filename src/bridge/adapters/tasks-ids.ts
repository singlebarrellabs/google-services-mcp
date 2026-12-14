// Google Tasks MCP ids and Google Tasks REST ids encode the same value
// differently: the REST API returns unpadded base64url, while the MCP endpoint
// returns the raw string. Measured 2026-12-14 on live tasks and task lists:
// REST `QU5kMkZzams0ZWwtclU3Tw` decodes to MCP `ANd2Fsjk4el-rU7O`, and the
// round trip is exact. An unauthenticated `tools/list` against
// https://tasksmcp.googleapis.com/mcp/v1 on 2026-12-14 describes the Task `id`
// field as: "Task IDs are not interchangeable with those of the Google Tasks
// REST API." Raw task and named-list ids are 16 base64url characters, so their
// REST encoding is 22 characters. Only that shape is accepted; the default
// list uses the `~default` sentinel (or `@default` locally) instead.

const REST_ID = /^[A-Za-z0-9_-]{22}$/;
const RAW_ID = /^[A-Za-z0-9_-]{16}$/;

function invalidRestId(label: string): Error {
  return new Error(
    `${label} is not a Google Tasks REST id. Expected the 22-character base64url id of a task or named list returned by a google_tasks_ tool; use @default for the default list.`,
  );
}

/** Convert a Google Tasks REST id to the raw id Google's MCP tools take. */
export function restIdToMcp(encoded: string, label: string): string {
  if (!REST_ID.test(encoded)) throw invalidRestId(label);
  const raw = Buffer.from(encoded, "base64url").toString("utf8");
  if (!RAW_ID.test(raw) || Buffer.from(raw, "utf8").toString("base64url") !== encoded) {
    throw invalidRestId(label);
  }
  return raw;
}

/** Convert a raw id from Google's MCP tools to the REST id local tools use. */
export function mcpIdToRest(raw: string): string {
  return Buffer.from(raw, "utf8").toString("base64url");
}
