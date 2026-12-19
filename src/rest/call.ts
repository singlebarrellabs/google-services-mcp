// Dynamic REST invocation: validate caller parameters against a discovery
// method, build the Google API URL (including multipart uploads), execute it
// with the account's OAuth client, and return the API response.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { redactText } from "../bridge/errors.js";
import { resolveSavePath } from "../util/save-path.js";
import type { RestMethod, RestServiceCatalog } from "./types.js";

export type RestScalar = string | number | boolean;
export type RestParamValue = RestScalar | RestScalar[];

export interface RestUploadInput {
  path?: string;
  contentBase64?: string;
  mimeType: string;
}

export interface RestCallInput {
  params?: Record<string, RestParamValue | undefined>;
  body?: unknown;
  upload?: RestUploadInput;
  saveToPath?: string;
}

export interface RestHttpRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: "arraybuffer";
}

export interface RestHttpResponse {
  data: unknown;
  status?: number;
  headers?: unknown;
}

export interface RestHttpClient {
  request(options: RestHttpRequest): Promise<RestHttpResponse>;
}

/** Standard Google query parameters accepted on any method, with value types. */
const STANDARD_QUERY_PARAMS: ReadonlyMap<string, string> = new Map([
  ["alt", "string"],
  ["fields", "string"],
  ["prettyPrint", "boolean"],
]);

const MAX_ERROR_DETAIL = 600;

function allowedParameterList(method: RestMethod): string {
  const allowed = [
    ...method.parameters.map((parameter) => parameter.name),
    ...[...STANDARD_QUERY_PARAMS.keys()].map((name) => `${name} (standard query)`),
  ];
  return allowed.length > 0 ? allowed.join(", ") : "(none)";
}

function typeMatches(type: string, value: RestScalar): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    default:
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  }
}

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function expectedTypeLabel(type: string): string {
  return type === "integer" || type === "number" || type === "boolean" ? type : "string";
}

function validateScalar(
  parameterName: string,
  type: string,
  enumValues: string[] | undefined,
  value: unknown,
): RestScalar {
  if (
    value === null ||
    Array.isArray(value) ||
    (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean")
  ) {
    throw new Error(
      `Parameter "${parameterName}" must be ${expectedTypeLabel(type)}; got ${describeValue(value)}.`,
    );
  }
  if (!typeMatches(type, value)) {
    throw new Error(
      `Parameter "${parameterName}" must be ${expectedTypeLabel(type)}; got ${typeof value}.`,
    );
  }
  if (enumValues !== undefined && !enumValues.includes(String(value))) {
    throw new Error(
      `Parameter "${parameterName}" must be one of: ${enumValues.join(", ")}; got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

function appendQuery(search: URLSearchParams, name: string, value: RestScalar): void {
  search.append(name, typeof value === "boolean" ? (value ? "true" : "false") : String(value));
}

/** Validate params against the discovery method and collect path/query values. */
export function validateRestParams(
  method: RestMethod,
  params: Record<string, RestParamValue | undefined> = {},
): { pathParams: Map<string, string>; queryEntries: Array<[string, RestScalar]> } {
  const definitions = new Map(method.parameters.map((parameter) => [parameter.name, parameter]));
  const pathPlaceholders = new Set(
    [...method.path.matchAll(/\{\+?([^}]+)\}/g)]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined),
  );
  const pathParams = new Map<string, string>();
  const queryEntries: Array<[string, RestScalar]> = [];

  for (const [name, raw] of Object.entries(params)) {
    if (raw === undefined) continue;
    const definition = definitions.get(name);
    if (definition === undefined) {
      if (pathPlaceholders.has(name)) {
        if (Array.isArray(raw)) {
          throw new Error(`Path parameter "${name}" must be a single value.`);
        }
        pathParams.set(name, String(validateScalar(name, "string", undefined, raw)));
        continue;
      }
      const standardType = STANDARD_QUERY_PARAMS.get(name);
      if (standardType === undefined) {
        throw new Error(
          `Unknown parameter "${name}" for ${method.id}. Allowed parameters: ${allowedParameterList(method)}.`,
        );
      }
      if (Array.isArray(raw)) {
        throw new Error(`Standard parameter "${name}" must be a single value.`);
      }
      queryEntries.push([name, validateScalar(name, standardType, undefined, raw)]);
      continue;
    }

    if (Array.isArray(raw) && definition.repeated !== true) {
      throw new Error(`Parameter "${name}" is not repeated and cannot be an array.`);
    }
    if (definition.location === "path" && Array.isArray(raw)) {
      throw new Error(`Path parameter "${name}" must be a single value.`);
    }
    const entries = Array.isArray(raw) ? raw : [raw];
    const checked = entries.map((entry) =>
      validateScalar(name, definition.type, definition.enum, entry),
    );
    if (definition.location === "path") {
      const first = checked[0];
      if (first === undefined) {
        throw new Error(`Path parameter "${name}" must be a single value.`);
      }
      pathParams.set(name, String(first));
    } else {
      for (const entry of checked) queryEntries.push([name, entry]);
    }
  }

  for (const definition of method.parameters) {
    if (definition.required !== true) continue;
    if (definition.location === "path") {
      if (!pathParams.has(definition.name)) {
        throw new Error(`Missing required parameter "${definition.name}" for ${method.id}.`);
      }
    } else if (params[definition.name] === undefined) {
      throw new Error(`Missing required parameter "${definition.name}" for ${method.id}.`);
    }
  }

  // Every placeholder in the path template must have a value, even if the
  // discovery parameter entry omitted required: true.
  for (const match of method.path.matchAll(/\{\+?([^}]+)\}/g)) {
    const name = match[1];
    if (name !== undefined && !pathParams.has(name)) {
      throw new Error(`Missing path parameter "${name}" for ${method.id}.`);
    }
  }

  return { pathParams, queryEntries };
}

/** Expand `{param}` and `{+param}` path templates with percent-encoding. */
export function expandRestPath(path: string, pathParams: Map<string, string>): string {
  return path.replace(/\{(\+?)([^}]+)\}/g, (_match, plus: string, name: string) => {
    const value = pathParams.get(name);
    if (value === undefined) throw new Error(`Missing path parameter "${name}".`);
    const encoded = encodeURIComponent(value);
    // `+` is reserved expansion: keep path separators readable (e.g. spaces/abc).
    return plus === "+" ? encoded.replace(/%2F/gi, "/") : encoded;
  });
}

function joinUrl(rootUrl: string, ...parts: string[]): string {
  const root = rootUrl.replace(/\/+$/, "");
  const rest = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ""))
    .filter((part) => part.length > 0)
    .join("/");
  return rest.length > 0 ? `${root}/${rest}` : root;
}

function buildUrl(
  catalog: RestServiceCatalog,
  method: RestMethod,
  pathParams: Map<string, string>,
  queryEntries: Array<[string, RestScalar]>,
  upload: boolean,
): string {
  const template = upload ? method.mediaUpload?.simplePath : method.path;
  if (template === undefined || template.length === 0) {
    throw new Error(
      `Method "${method.id}" has no simple upload path in its discovery definition, so it cannot be called with upload.`,
    );
  }
  const expanded = expandRestPath(template, pathParams);
  const base = upload
    ? joinUrl(catalog.rootUrl, expanded)
    : joinUrl(catalog.rootUrl, catalog.servicePath, expanded);
  const search = new URLSearchParams();
  for (const [name, value] of queryEntries) appendQuery(search, name, value);
  if (upload) search.set("uploadType", "multipart");
  const query = search.toString();
  return query.length > 0 ? `${base}?${query}` : base;
}

async function mediaBytes(upload: RestUploadInput): Promise<Buffer> {
  const hasPath = upload.path !== undefined && upload.path.length > 0;
  const hasBase64 = upload.contentBase64 !== undefined && upload.contentBase64.length > 0;
  if (hasPath === hasBase64) {
    throw new Error("upload needs exactly one of path or contentBase64.");
  }
  if (hasPath) return readFile(upload.path as string);
  return Buffer.from(upload.contentBase64 as string, "base64");
}

function multipartData(
  body: unknown,
  bytes: Buffer,
  mimeType: string,
): { data: Buffer; boundary: string } {
  const boundary = `google-services-mcp-${randomUUID()}`;
  const metadata = JSON.stringify(body ?? {});
  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return { data: Buffer.concat([head, bytes, tail]), boundary };
}

function headerValue(headers: unknown, name: string): string {
  if (headers === undefined || headers === null || typeof headers !== "object") return "";
  const target = name.toLowerCase();
  const withGet = headers as { get?: (key: string) => unknown };
  if (typeof withGet.get === "function") {
    const value = withGet.get(name) ?? withGet.get(target);
    return typeof value === "string" ? value : "";
  }
  if (headers instanceof Map) {
    const value = headers.get(name) ?? headers.get(target);
    return typeof value === "string" ? value : "";
  }
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === target) return typeof value === "string" ? value : String(value);
  }
  return "";
}

async function responseBuffer(data: unknown): Promise<Buffer | undefined> {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data !== null && typeof data === "object") {
    const blobish = data as { arrayBuffer?: () => Promise<ArrayBuffer> };
    if (typeof blobish.arrayBuffer === "function") {
      return Buffer.from(await blobish.arrayBuffer());
    }
  }
  return undefined;
}

function isLikelyUtf8Text(bytes: Buffer): boolean {
  if (bytes.length === 0) return true;
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function isTextMediaType(mediaType: string): boolean {
  return (
    mediaType.startsWith("text/") ||
    mediaType === "application/xml" ||
    mediaType.endsWith("+xml") ||
    mediaType === "application/javascript" ||
    mediaType === "application/x-ndjson"
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Buffer.isBuffer(value) &&
    !(value instanceof ArrayBuffer) &&
    !ArrayBuffer.isView(value) &&
    typeof (value as { arrayBuffer?: unknown }).arrayBuffer !== "function"
  );
}

async function parseResponseBody(
  data: unknown,
  contentType: string,
  status: number | undefined,
): Promise<unknown> {
  // A test double may return an already-parsed object; preserve it.
  if (isPlainObject(data)) return data;
  const bytes = await responseBuffer(data);
  if (bytes === undefined) return data ?? null;
  if (bytes.length === 0) return { ok: true, status: status ?? 200 };
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType === "application/json" || mediaType.endsWith("+json")) {
    const text = bytes.toString("utf8");
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (isTextMediaType(mediaType)) return bytes.toString("utf8");
  if ((mediaType === "" || mediaType === "application/octet-stream") && isLikelyUtf8Text(bytes)) {
    return bytes.toString("utf8");
  }
  return {
    binary: true,
    contentType: mediaType.length > 0 ? mediaType : "application/octet-stream",
    size: bytes.length,
    data: bytes.toString("base64"),
  };
}

/** Execute one validated REST method against Google with the account's OAuth client. */
export async function executeRestCall(
  client: RestHttpClient | (() => Promise<RestHttpClient>),
  catalog: RestServiceCatalog,
  method: RestMethod,
  input: RestCallInput = {},
): Promise<unknown> {
  const { pathParams, queryEntries } = validateRestParams(method, input.params);
  const headers: Record<string, string> = {};
  let data: unknown;
  // Resolve the save path before sending: a bad path must not let a write run.
  const saveTarget =
    input.saveToPath !== undefined ? await resolveSavePath(input.saveToPath) : undefined;

  if (input.body !== undefined && method.request === undefined) {
    throw new Error(`Method "${method.id}" does not accept a request body.`);
  }

  if (input.upload !== undefined) {
    if (method.supportsMediaUpload !== true) {
      throw new Error(`Method "${method.id}" does not accept a media upload.`);
    }
    if (input.upload.mimeType.trim().length === 0) {
      throw new Error("upload.mimeType is required.");
    }
    const bytes = await mediaBytes(input.upload);
    const multipart = multipartData(input.body, bytes, input.upload.mimeType);
    headers["Content-Type"] = `multipart/related; boundary=${multipart.boundary}`;
    data = multipart.data;
  } else if (input.body !== undefined) {
    if (typeof input.body !== "object" || input.body === null) {
      throw new Error("body must be a JSON object or array for Google API methods.");
    }
    headers["Content-Type"] = "application/json";
    data = input.body;
  }

  const url = buildUrl(catalog, method, pathParams, queryEntries, input.upload !== undefined);
  // Resolve the auth client only once the call is valid, so malformed requests
  // cannot trigger a token refresh.
  const httpClient = typeof client === "function" ? await client() : client;
  const response = await httpClient.request({
    url,
    method: method.httpMethod,
    headers,
    ...(data !== undefined ? { data } : {}),
    responseType: "arraybuffer",
  });
  const contentType = headerValue(response.headers, "content-type");
  const status = response.status;

  if (saveTarget !== undefined) {
    const bytes = await responseBuffer(response.data);
    if (bytes === undefined) {
      throw new Error("saveToPath can only write a raw HTTP response body.");
    }
    await mkdir(dirname(saveTarget), { recursive: true });
    await writeFile(saveTarget, bytes);
    return {
      savedTo: saveTarget,
      contentType: contentType.split(";")[0]?.trim() || "application/octet-stream",
      size: bytes.length,
    };
  }

  return parseResponseBody(response.data, contentType, status);
}

function bytesOfErrorData(data: unknown): unknown {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  return data;
}

function extractErrorDetail(data: unknown): string | undefined {
  if (data === null || data === undefined) return undefined;
  let parsed = bytesOfErrorData(data);
  if (typeof parsed === "string") {
    const text = parsed.trim();
    if (text.length === 0) return undefined;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  if (parsed !== null && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const error = record.error;
    if (typeof error === "string") return error;
    if (error !== null && typeof error === "object") {
      const message = (error as Record<string, unknown>).message;
      if (typeof message === "string") return message;
    }
    if (typeof record.error_description === "string") return record.error_description;
    if (typeof record.message === "string") return record.message;
  }
  return undefined;
}

function boundedDetail(detail: string): string {
  const safe = redactText(detail);
  return safe.length > MAX_ERROR_DETAIL ? `${safe.slice(0, MAX_ERROR_DETAIL)}...` : safe;
}

/** One actionable error line for a failed REST invocation, with tokens redacted. */
export function formatRestError(error: unknown): string {
  const candidate = error as {
    name?: unknown;
    message?: unknown;
    response?: { status?: unknown; data?: unknown };
  };
  const status =
    typeof candidate?.response?.status === "number" ? candidate.response.status : undefined;
  if (status !== undefined) {
    const detail =
      extractErrorDetail(candidate.response?.data) ??
      (typeof candidate.message === "string" ? candidate.message : "request failed");
    const safeDetail = boundedDetail(detail);
    if (status === 401) {
      return `Google REST API rejected the credentials (HTTP 401): ${safeDetail}. Re-authorize the account with "google-services-mcp add <account>".`;
    }
    if (status === 403) {
      return `Google REST API refused the request (HTTP 403): ${safeDetail}. Check that the API is enabled in the Cloud project and that the account granted the method's required scope (google_rest_methods lists method scopes).`;
    }
    if (status === 429) {
      return `Google REST API quota is exhausted (HTTP 429): ${safeDetail}. Wait for the quota to reset and retry.`;
    }
    return `Google REST API returned HTTP ${status}: ${safeDetail}`;
  }
  if (candidate?.name === "TimeoutError" || candidate?.name === "AbortError") {
    return "Google REST API did not answer before the timeout. The request may still have completed: check the resource before retrying, or raise the client timeout.";
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof candidate?.message === "string"
        ? candidate.message
        : String(error);
  return redactText(message);
}
