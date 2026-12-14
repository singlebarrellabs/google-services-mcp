// Google Tasks MCP ids and Google Tasks REST ids encode the same value
// differently: the REST API returns unpadded base64url, while the MCP endpoint
// returns the raw string. Measured 2026-12-14 on live tasks and task lists:
// REST `QU5kMkZzams0ZWwtclU3Tw` decodes to MCP `ANd2Fsjk4el-rU7O`, and the
// round trip is exact. Google's MCP schema states the two id spaces are not
// interchangeable, so every adapter converts across the boundary.

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Convert a Google Tasks REST id to the raw id Google's MCP tools take. */
export function restIdToMcp(encoded: string, label: string): string {
  if (!BASE64URL.test(encoded)) {
    throw new Error(
      `${label} is not a Google Tasks REST id. REST ids are base64url-encoded; pass an id returned by a google_tasks_ tool or the Google Tasks API.`,
    );
  }
  const raw = Buffer.from(encoded, "base64url").toString("utf8");
  if (raw.length === 0 || Buffer.from(raw, "utf8").toString("base64url") !== encoded) {
    throw new Error(
      `${label} is not a Google Tasks REST id. REST ids are base64url-encoded; pass an id returned by a google_tasks_ tool or the Google Tasks API.`,
    );
  }
  return raw;
}

/** Convert a raw id from Google's MCP tools to the REST id local tools use. */
export function mcpIdToRest(raw: string): string {
  return Buffer.from(raw, "utf8").toString("base64url");
}
