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
 * Google appends the signed-in account's numeric id to native-file view URLs
 * as `ouid`; the REST API's webViewLink never carries it. Drop that one
 * parameter and leave every other part of the URL as it was.
 */
export function stripOuid(url: unknown): unknown {
  if (typeof url !== "string" || !url.includes("ouid=")) return url;
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has("ouid")) return url;
    parsed.searchParams.delete("ouid");
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Copy the entries that are not undefined; the local tools omit empty fields. */
export function compact(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}
