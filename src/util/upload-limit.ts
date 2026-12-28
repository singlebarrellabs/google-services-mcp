/** Shared bound for uploads buffered in memory (dynamic REST and bridge paths). */
export const DEFAULT_MAX_UPLOAD_BYTES = 128 * 1024 * 1024;

export function configuredMaxUploadBytes(): number {
  const raw = process.env.GOOGLE_MCP_MAX_UPLOAD_BYTES?.trim();
  if (raw === undefined || raw.length === 0) return DEFAULT_MAX_UPLOAD_BYTES;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : DEFAULT_MAX_UPLOAD_BYTES;
}
