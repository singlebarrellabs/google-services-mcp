// Upstream list payloads are untyped: a renamed key would otherwise become an
// empty list and look like "no results". Every adapter reads its arrays through
// here so a shape change fails loudly instead.

export function recordFrom(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

/**
 * The array at `key`, or the payload itself when it is already an array.
 * Throws when neither holds, naming the tool so the message is actionable.
 */
export function arrayAt(raw: unknown, key: string, tool: string): unknown[] {
  if (Array.isArray(raw)) return raw;
  const record = recordFrom(raw);
  const value = record[key];
  if (Array.isArray(value)) return value;
  // Google omits an empty repeated field entirely, so a missing key is an
  // empty result, not a shape change. A key that is present but not an array
  // is the shape change worth failing on.
  if (value === undefined) return [];
  throw new Error(
    `Google's ${tool} response has a non-array "${key}" field. The upstream shape changed; use --mode rest until the adapter is updated.`,
  );
}

/**
 * For an array that cannot legitimately be empty or absent: a thread always has
 * messages, so a missing key there is a shape change, not an empty result.
 */
export function requiredArrayAt(raw: unknown, key: string, tool: string): unknown[] {
  const value = recordFrom(raw)[key];
  if (Array.isArray(value)) return value;
  throw new Error(
    `Google's ${tool} response has no "${key}" array. The upstream shape changed; use --mode rest until the adapter is updated.`,
  );
}

/**
 * Google appends the signed-in account's numeric id to file view URLs as
 * `ouid`; the REST API's webViewLink never carries it (record:
 * docs/research/write-audit-drive-2026-12-17.md). Remove every `ouid` query
 * parameter without re-encoding the rest of the query string.
 */
export function stripOuid(url: unknown): unknown {
  if (typeof url !== "string") return url;
  const hashStart = url.indexOf("#");
  const head = hashStart === -1 ? url : url.slice(0, hashStart);
  const queryStart = head.indexOf("?");
  if (queryStart === -1) return url;
  const queryEnd = hashStart === -1 ? url.length : hashStart;
  const query = url.slice(queryStart + 1, queryEnd);
  const parts = query.split("&");
  const isOuid = (part: string): boolean => {
    const equals = part.indexOf("=");
    const rawKey = equals === -1 ? part : part.slice(0, equals);
    try {
      return decodeURIComponent(rawKey.replace(/\+/g, " ")) === "ouid";
    } catch {
      return rawKey === "ouid";
    }
  };
  const kept = parts.filter((part) => !isOuid(part));
  if (kept.length === parts.length) return url;
  if (kept.every((part) => part.length === 0)) {
    return url.slice(0, queryStart) + url.slice(queryEnd);
  }
  return url.slice(0, queryStart + 1) + kept.join("&") + url.slice(queryEnd);
}

/** Copy the entries that are not undefined; the local tools omit empty fields. */
export function compact(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}
