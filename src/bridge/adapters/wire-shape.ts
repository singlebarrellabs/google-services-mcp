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
  const value = recordFrom(raw)[key];
  if (Array.isArray(value)) return value;
  throw new Error(
    `Google's ${tool} response has no "${key}" array. The upstream shape changed; use --mode rest until the adapter is updated.`,
  );
}
