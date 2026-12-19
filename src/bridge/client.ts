// Thin wrapper over the MCP SDK's Streamable HTTP client.
//
// Google's endpoints are stateless: every request carries the bearer token and
// no session id. That means a token refresh is enough to rebuild a client, and
// there is no session to resume.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import type {
  CallToolResult,
  ElicitRequestFormParams,
  ElicitRequestURLParams,
  ElicitResult,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { ElicitRequestSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  BridgeElicitationUnsupportedError,
  BridgeHttpError,
  BridgeJsonRpcError,
  BridgeTimeoutError,
  BridgeToolError,
} from "./errors.js";

const CLIENT_INFO = { name: "google-services-mcp-bridge", version: "1.0.0" } as const;
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Google's servers are stateless: they read the protocol version and client
 * capabilities from `_meta` on every request, and the HTTP headers must agree
 * with it. `initialize` stays on the legacy version the SDK speaks.
 */
const MODERN_PROTOCOL_VERSION = "2026-07-28";
const MAX_ELICITATION_ROUNDS = 3;
/** Keys that would change the response map's prototype rather than its contents. */
const UNSAFE_REQUEST_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * One call's time budget, shared by the caller's race and the retry loop.
 * Pausing keeps human thinking time out of the budget for the retry loop, so an
 * approval that arrives after `timeoutMs` still gets its retry sent. A prompt a
 * stateful server sends inside the request itself is still bounded by that
 * request's timer, which this cannot pause.
 */
class CallDeadline {
  /** Rejects when the budget runs out; the caller races it. */
  readonly expired: Promise<never>;
  private at: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private rejectExpired: ((error: Error) => void) | undefined;
  private pausedAt: number | undefined;
  private expiredFired = false;

  constructor(timeoutMs: number) {
    this.at = Date.now() + timeoutMs;
    this.expired = new Promise<never>((_, reject) => {
      this.rejectExpired = reject;
    });
    // Handled by the race that every call installs; keep a rejection from
    // surfacing if a call throws before it gets there.
    this.expired.catch(() => undefined);
    this.arm();
  }

  remaining(): number {
    return this.at - Date.now();
  }

  /** True once the budget is dead, whether or not the timer has fired yet. */
  hasExpired(): boolean {
    return this.expiredFired || this.remaining() <= 0;
  }

  /** Stop the clock for a prompt; false when the budget already ran out. */
  pause(): boolean {
    if (this.hasExpired()) return false;
    if (this.pausedAt === undefined) {
      this.pausedAt = Date.now();
      this.clear();
    }
    return true;
  }

  resume(): void {
    if (this.pausedAt === undefined) return;
    this.at += Date.now() - this.pausedAt;
    this.pausedAt = undefined;
    this.arm();
  }

  dispose(): void {
    this.clear();
  }

  private arm(): void {
    this.clear();
    const remaining = this.remaining();
    if (remaining <= 0) {
      this.expiredFired = true;
      this.rejectExpired?.(new BridgeTimeoutError("Google MCP did not answer before the timeout"));
      return;
    }
    this.timer = setTimeout(() => {
      this.expiredFired = true;
      this.rejectExpired?.(new BridgeTimeoutError("Google MCP did not answer before the timeout"));
    }, remaining);
    this.timer.unref?.();
  }

  private clear(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}

/** Forward one elicitation request from Google to the downstream host. */
export type ElicitationHandler = (
  params: ElicitRequestFormParams | ElicitRequestURLParams,
) => Promise<ElicitResult>;

export interface GoogleMcpClientOptions {
  url: string;
  accessToken: string;
  timeoutMs?: number;
  /**
   * Relay Google's elicitation requests to the connected host. When omitted,
   * the client declares no elicitation capability, so Google cannot ask.
   */
  elicit?: ElicitationHandler;
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof McpError) return error.code === ErrorCode.RequestTimeout;
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  const code = (error as { code?: unknown }).code;
  return code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT";
}

function normalize(error: unknown): unknown {
  if (error instanceof StreamableHTTPError && error.code !== undefined) {
    return new BridgeHttpError(error.code, error.message);
  }
  if (
    error instanceof BridgeHttpError ||
    error instanceof BridgeTimeoutError ||
    error instanceof BridgeToolError
  ) {
    return error;
  }
  if (isTimeoutError(error)) return new BridgeTimeoutError();
  if (error instanceof McpError) return new BridgeJsonRpcError(error.code, error.message);
  return error;
}

function extractText(content: unknown): string {
  if (!Array.isArray(content)) return "no content";
  const parts = content
    .map((item) => {
      if (item !== null && typeof item === "object" && "text" in item) {
        const text = (item as { text?: unknown }).text;
        return typeof text === "string" ? text : undefined;
      }
      return undefined;
    })
    .filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join("\n") : "no content";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

interface InputRequest {
  key: string;
  params: ElicitRequestFormParams | ElicitRequestURLParams;
}

interface InputRequired {
  requests: InputRequest[];
  /** Opaque Google state; echoed on the retry, never inspected. */
  requestState?: string;
}

/**
 * Google's stateless approval flow returns the form in the tool result, not as
 * a server-initiated request. The wrapper sits in `content[0].text` on the
 * legacy endpoint; a modern endpoint returns `resultType` on the result.
 */
function parseInputRequired(result: CallToolResult): InputRequired | undefined {
  const direct = result as unknown as Record<string, unknown>;
  if (direct.resultType === "input_required" && isRecord(direct.inputRequests)) {
    return normalizeInputRequired(direct.inputRequests, direct.requestState);
  }
  for (const part of result.content ?? []) {
    if (!isRecord(part)) continue;
    const text = (part as { text?: unknown }).text;
    if (typeof text !== "string") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (!isRecord(parsed) || !isRecord(parsed.inputRequiredResult)) continue;
    const wrapped = parsed.inputRequiredResult;
    if (!isRecord(wrapped.inputRequests)) continue;
    return normalizeInputRequired(wrapped.inputRequests, wrapped.requestState);
  }
  return undefined;
}

function normalizeInputRequired(
  inputRequests: Record<string, unknown>,
  requestState: unknown,
): InputRequired | undefined {
  const requests: InputRequest[] = [];
  for (const [key, value] of Object.entries(inputRequests)) {
    if (!isRecord(value)) continue;
    if (value.method === "elicitation/create" && isRecord(value.params)) {
      requests.push({
        key,
        params: value.params as ElicitRequestFormParams | ElicitRequestURLParams,
      });
      continue;
    }
    if (isRecord(value.elicitRequest)) {
      requests.push({ key, params: googleElicitParams(value.elicitRequest) });
      continue;
    }
    throw new Error(
      `Google asked for input through ${String(value.method ?? "an unknown method")}, which this bridge cannot relay.`,
    );
  }
  if (requests.length === 0) return undefined;
  return {
    requests,
    requestState: typeof requestState === "string" ? requestState : undefined,
  };
}

/**
 * Convert Google's legacy `elicitRequest` schema, which wraps each field in an
 * `enumSchema`, into the flat schema the MCP form renderer understands.
 */
function googleElicitParams(elicitRequest: Record<string, unknown>): ElicitRequestFormParams {
  const message =
    typeof elicitRequest.message === "string"
      ? elicitRequest.message
      : "Google needs your confirmation before this call can continue.";
  const schema = isRecord(elicitRequest.requestedSchema)
    ? elicitRequest.requestedSchema
    : undefined;

  if (schema !== undefined && schema.type === "object" && isRecord(schema.properties)) {
    return { mode: "form", message, requestedSchema: schema } as ElicitRequestFormParams;
  }

  const properties: Record<string, unknown> = {};
  for (const [field, definition] of Object.entries(schema ?? {})) {
    if (!isRecord(definition) || !isRecord(definition.enumSchema)) continue;
    const enumSchema = definition.enumSchema;
    const values = Array.isArray(enumSchema.enumList)
      ? enumSchema.enumList.filter((value): value is string => typeof value === "string")
      : [];
    const names = Array.isArray(enumSchema.enumNames) ? enumSchema.enumNames : [];
    const defaultItem =
      isRecord(enumSchema.singleSelect) && typeof enumSchema.singleSelect.defaultItem === "string"
        ? enumSchema.singleSelect.defaultItem
        : undefined;
    const property: Record<string, unknown> = { type: "string" };
    if (typeof enumSchema.title === "string") property.title = enumSchema.title;
    if (values.length > 0) {
      property.enum = values;
      // The legacy SDK schema keeps enumNames alongside enum and strips
      // oneOf when enum is present; this is the shape Google itself sends.
      property.enumNames = values.map((value, index) =>
        typeof names[index] === "string" ? names[index] : value,
      );
    }
    if (defaultItem !== undefined) property.default = defaultItem;
    properties[field] = property;
  }

  const required = Array.isArray(elicitRequest.requiredFields)
    ? elicitRequest.requiredFields.filter((field): field is string => typeof field === "string")
    : Object.keys(properties);

  return {
    mode: "form",
    message,
    requestedSchema: { type: "object", properties, required },
  } as ElicitRequestFormParams;
}

export class GoogleMcpClient {
  private readonly client: Client;
  private readonly timeoutMs: number;
  /**
   * Set by the relay when the host cannot render a server-initiated request.
   * Surfaced in place of the server's follow-on error, which only reports that
   * the call failed. Only a session that can send such requests sets it, and
   * those clients run one call at a time, so a refusal cannot land on another
   * call. A server request carries no call id, so if one ever arrived without
   * belonging to the active call, that call is reported as refused: it fails
   * closed and no write is sent on the strength of it. Google's live flow is
   * the stateless retry, where the refusal is thrown by the call itself and
   * this field stays unused.
   */
  private elicitationFailure: BridgeElicitationUnsupportedError | undefined;
  /**
   * True when the server can send requests of its own on a session. Set after
   * `connect()`; the pool connects a client before any call uses it, and a
   * client that never connected has no handler to record a refusal from.
   */
  private serialCalls = false;
  /** Tail of the queue used while `serialCalls` is set. */
  private queue: Promise<unknown> = Promise.resolve();
  /** True while a serialized call owns the client. */
  private callActive = false;

  constructor(private readonly options: GoogleMcpClientOptions) {
    // Declaring form elicitation is honest for the bridge: it always registers
    // the relay below. Whether the downstream host can render the form is a
    // separate check, and failing it produces the actionable error.
    this.client = new Client(
      CLIENT_INFO,
      options.elicit === undefined
        ? { capabilities: {} }
        : { capabilities: { elicitation: { form: {} } } },
    );
    if (options.elicit !== undefined) {
      const elicit = options.elicit;
      this.client.setRequestHandler(ElicitRequestSchema, async (request) => {
        try {
          return await elicit(request.params);
        } catch (error) {
          // Only a serialized client reads this field, and only while a call
          // owns the client: a request that arrives with no active call has no
          // owner to attribute it to.
          if (
            error instanceof BridgeElicitationUnsupportedError &&
            this.serialCalls &&
            this.callActive
          ) {
            // The call was already on the wire, so its outcome is unknown.
            this.elicitationFailure = new BridgeElicitationUnsupportedError(true);
          }
          throw error;
        }
      });
    }
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async connect(): Promise<void> {
    const transport = new StreamableHTTPClientTransport(new URL(this.options.url), {
      requestInit: { headers: { Authorization: `Bearer ${this.options.accessToken}` } },
      fetch: this.modernFetch(),
    });
    try {
      await this.client.connect(transport);
    } catch (error) {
      throw normalize(error);
    }
    // A session id means the server can open a stream and send requests of its
    // own, which is the only case where the relay failure is not local to the
    // call. Google's endpoints are stateless, so this stays false there.
    this.serialCalls = transport.sessionId !== undefined;
  }

  async listTools(): Promise<Tool[]> {
    try {
      // Google reads capabilities per request; list needs no elicitation but
      // the same `_meta` keeps both calls on one protocol era.
      const params = this.options.elicit === undefined ? undefined : { _meta: this.requestMeta() };
      const result = await this.client.listTools(params, { timeout: this.timeoutMs });
      return result.tools;
    } catch (error) {
      throw normalize(error);
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    // The budget starts when the caller asks, so a queued call cannot wait out
    // its timeout and then start with a fresh one.
    const deadline = new CallDeadline(this.timeoutMs);
    try {
      if (!this.serialCalls) {
        return await Promise.race([this.callToolInner(name, args, deadline), deadline.expired]);
      }
      // One call at a time while a server can send its own requests: the
      // refusal is recorded per client, so overlapping calls could attribute
      // it wrongly.
      let started = false;
      const dispatch = () => {
        // The timer can fire after the call ahead finishes but before its own
        // callback runs; check the deadline before sending anything.
        if (deadline.hasExpired()) {
          throw new BridgeTimeoutError(
            "Google MCP did not answer before the timeout while queued",
            true,
          );
        }
        started = true;
        return this.callToolInner(name, args, deadline);
      };
      const dispatched = this.queue.then(dispatch, dispatch);
      // The queue tail must never reject, and a call already reported as timed
      // out must not surface a second rejection when it is finally dispatched.
      dispatched.catch(() => undefined);
      this.queue = dispatched.then(
        () => undefined,
        () => undefined,
      );
      // Do not wait past this call's own deadline for the call ahead of it.
      // Only an expiry before dispatch is a queue wait; one that lands while
      // the call is running keeps the plain timeout message.
      const expiredQueued = deadline.expired.catch(() => {
        throw started
          ? new BridgeTimeoutError("Google MCP did not answer before the timeout")
          : new BridgeTimeoutError(
              "Google MCP did not answer before the timeout while queued",
              true,
            );
      });
      return await Promise.race([dispatched, expiredQueued]);
    } finally {
      deadline.dispose();
    }
  }

  private async callToolInner(
    name: string,
    args: Record<string, unknown>,
    deadline: CallDeadline,
  ): Promise<CallToolResult> {
    this.elicitationFailure = undefined;
    this.callActive = true;
    try {
      return await this.callToolRounds(name, args, deadline);
    } finally {
      this.callActive = false;
    }
  }

  private async callToolRounds(
    name: string,
    args: Record<string, unknown>,
    deadline: CallDeadline,
  ): Promise<CallToolResult> {
    const elicit = this.options.elicit;
    let requestState: string | undefined;
    let inputResponses: Record<string, ElicitResult> | undefined;

    // Unbounded only in form: an input-required result at the last allowed
    // round throws below, so the loop always returns or throws.
    for (let round = 0; ; round += 1) {
      const params: Record<string, unknown> = { name, arguments: args };
      if (elicit !== undefined) params._meta = this.requestMeta();
      if (requestState !== undefined) params.requestState = requestState;
      if (inputResponses !== undefined) params.inputResponses = inputResponses;

      if (deadline.hasExpired()) {
        throw new BridgeTimeoutError("Google MCP did not answer before the timeout");
      }
      const remaining = deadline.remaining();
      let result: CallToolResult;
      try {
        result = (await this.client.callTool(
          params as Parameters<Client["callTool"]>[0],
          undefined,
          { timeout: remaining },
        )) as CallToolResult;
      } catch (error) {
        if (this.elicitationFailure !== undefined) throw this.elicitationFailure;
        throw normalize(error);
      }
      // Google can finish the call anyway after the relay refused; the refusal
      // remains the actionable cause.
      if (this.elicitationFailure !== undefined) throw this.elicitationFailure;

      const required = parseInputRequired(result);
      if (required === undefined) {
        if (result.isError === true) throw new BridgeToolError(extractText(result.content));
        return result;
      }
      if (elicit === undefined) throw new BridgeElicitationUnsupportedError();
      // No prompt without a call left to carry its answer: the previous round
      // would have shown a form whose result was then discarded.
      if (round === MAX_ELICITATION_ROUNDS - 1) {
        throw new BridgeToolError(
          `Google asked for confirmation ${MAX_ELICITATION_ROUNDS} times; the call was not completed.`,
        );
      }

      // Scan before any prompt is shown, so a refused batch never asks the
      // user to answer part of it.
      for (const request of required.requests) {
        if (UNSAFE_REQUEST_KEYS.has(request.key)) {
          throw new BridgeToolError(
            "Google sent a confirmation request with an unsupported key, so the call was not completed.",
          );
        }
      }
      // Null prototype: an upstream key of `__proto__` would otherwise set the
      // prototype and hide its own response from any later inspection.
      const responses: Record<string, ElicitResult> = Object.create(null);
      for (const request of required.requests) {
        // Human thinking time is not part of the call's budget: the deadline
        // pauses while this prompt is live, so an approval cannot expire before
        // its retry is sent. A budget that expired before the prompt is not
        // revived, so no retry follows a caller that was told the call failed.
        // This covers a prompt returned with an input-required result; a
        // prompt a stateful server sends inside the request keeps that
        // request's own timer.
        if (!deadline.pause()) {
          throw new BridgeTimeoutError("Google MCP did not answer before the timeout");
        }
        let response: ElicitResult;
        try {
          // Thrown by this call, so no shared state is needed to explain it.
          response = await elicit(request.params);
        } finally {
          deadline.resume();
        }
        // Fail closed locally on anything but an explicit approval, before the
        // answer is stored: on this retry path a follow-up call would ask the
        // upstream write endpoint to honour the decline, and a refused write
        // must not depend on that. (A request the server sends inside a call is
        // a different path: its answer is the protocol's reply to that server.)
        if (response.action !== "accept") {
          throw new BridgeToolError(
            "The confirmation was not approved, so the call was not sent upstream again.",
          );
        }
        responses[request.key] = response;
      }
      requestState = required.requestState;
      inputResponses = responses;
    }
  }

  /** Version and capability metadata Google reads on every stateless request. */
  private requestMeta(): Record<string, unknown> {
    return {
      "io.modelcontextprotocol/protocolVersion": MODERN_PROTOCOL_VERSION,
      "io.modelcontextprotocol/clientInfo": CLIENT_INFO,
      "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
    };
  }

  /**
   * Add the headers the modern protocol requires. `initialize` keeps the
   * legacy version: Google's endpoint answers only legacy initialize, then
   * reads the modern version from each later request.
   */
  private modernFetch(): FetchLike {
    return async (url, init) => {
      const headers = new Headers(init?.headers);
      let body: unknown;
      if (typeof init?.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = undefined;
        }
      }
      const method = isRecord(body) && typeof body.method === "string" ? body.method : undefined;
      if (
        method !== undefined &&
        method !== "initialize" &&
        method !== "notifications/initialized"
      ) {
        headers.set("MCP-Protocol-Version", MODERN_PROTOCOL_VERSION);
        headers.set("Mcp-Method", method);
        const params = isRecord(body) && isRecord(body.params) ? body.params : undefined;
        if (method === "tools/call" && typeof params?.name === "string") {
          headers.set("Mcp-Name", params.name);
        }
      }
      return fetch(url, { ...init, headers });
    };
  }

  async close(): Promise<void> {
    try {
      await this.client.close();
    } catch {
      // Closing an already-failed transport is not an error worth raising.
    }
  }
}

export interface BridgeClientPoolOptions {
  getAccessToken: (accountName: string, options?: { forceRefresh?: boolean }) => Promise<string>;
  timeoutMs?: number;
  /** Relayed to every client the pool opens; omitted when the host cannot ask. */
  elicit?: ElicitationHandler;
}

interface PoolEntry {
  client: GoogleMcpClient;
  token: string;
  inFlight: number;
  closeWhenIdle: boolean;
  retired: boolean;
}

interface PendingEntry {
  promise: Promise<PoolEntry>;
  token: string;
}

function isAuthFailure(error: unknown): boolean {
  // Transport 401s are normalized into BridgeHttpError before they reach here.
  // Matching on message text would let an upstream tool error that merely
  // mentions a 401 trigger a token refresh and a second call.
  return error instanceof BridgeHttpError && error.status === 401;
}

export class BridgeClientPool {
  private readonly entries = new Map<string, PoolEntry>();
  private readonly pending = new Map<string, PendingEntry>();
  private closed = false;

  constructor(private readonly options: BridgeClientPoolOptions) {}

  async callTool(
    accountName: string,
    url: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    return this.withClient(accountName, url, (client) => client.callTool(name, args));
  }

  async closeAll(): Promise<void> {
    // Refuse new work first, then close whatever is left. Without the flag a
    // call that starts during shutdown can install a connection after the last
    // pass and outlive it.
    this.closed = true;
    for (let pass = 0; pass < 10; pass += 1) {
      await Promise.all(
        [...this.pending.values()].map((entry) => entry.promise.catch(() => undefined)),
      );
      const keys = [...this.entries.keys()];
      if (keys.length === 0 && this.pending.size === 0) return;
      for (const key of keys) {
        const entry = this.entries.get(key);
        if (entry === undefined) continue;
        this.entries.delete(key);
        entry.retired = true;
        await entry.client.close();
      }
    }
  }

  private async withClient<T>(
    accountName: string,
    url: string,
    fn: (client: GoogleMcpClient) => Promise<T>,
  ): Promise<T> {
    const token = await this.options.getAccessToken(accountName);
    const key = `${accountName}::${url}`;
    let entry: PoolEntry | undefined;
    try {
      entry = await this.acquire(key, url, token);
      return await this.use(key, entry, fn);
    } catch (error) {
      if (!isAuthFailure(error)) throw error;
      // A connect-time 401 leaves no entry to retire.
      if (entry !== undefined) await this.drop(key, entry);
      // One retry only: a second 401 after a forced refresh is a real problem
      // (wrong client, revoked grant) and belongs to the caller.
      const fresh = await this.options.getAccessToken(accountName, { forceRefresh: true });
      return this.use(key, await this.acquire(key, url, fresh), fn);
    }
  }

  /**
   * Take a reference while the entry is still in hand. Incrementing later
   * would leave a window where another call's 401 drop could retire the client
   * this call is about to use.
   */
  private async acquire(key: string, url: string, token: string): Promise<PoolEntry> {
    for (;;) {
      // Re-checked every pass: a retirement can loop us back here after a
      // shutdown has already started.
      if (this.closed) {
        throw new Error(
          "The bridge connection pool is closed; start a new process to serve again.",
        );
      }
      const entry = await this.entryFor(key, url, token);
      entry.inFlight += 1;
      // A concurrent 401 drop can retire the entry between the await above and
      // this line. Taking the reference then checking it is what closes that
      // window: a retired entry is released and the caller gets a fresh one.
      if (!entry.retired) return entry;
      await this.release(key, entry);
    }
  }

  /** Run one call and close a retired client once its last call finishes. */
  private async use<T>(
    key: string,
    entry: PoolEntry,
    fn: (client: GoogleMcpClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await fn(entry.client);
    } finally {
      await this.release(key, entry);
    }
  }

  private async release(key: string, entry: PoolEntry): Promise<void> {
    entry.inFlight -= 1;
    if (entry.inFlight > 0 || !entry.closeWhenIdle) return;
    // Only remove this entry: a newer client may have replaced it under the
    // same key while this call was running.
    if (this.entries.get(key) === entry) this.entries.delete(key);
    await entry.client.close();
  }

  private async entryFor(key: string, url: string, token: string): Promise<PoolEntry> {
    const existing = this.entries.get(key);
    if (existing !== undefined && existing.token === token && !existing.closeWhenIdle)
      return existing;
    if (existing !== undefined) await this.drop(key, existing);

    const inFlight = this.pending.get(key);
    if (inFlight !== undefined) {
      if (inFlight.token === token) return inFlight.promise;
      // A different token is being connected for this key. Wait for it, then
      // start again, so a caller never receives a client carrying the previous
      // token.
      await inFlight.promise.catch(() => undefined);
      return this.entryFor(key, url, token);
    }

    const created = (async () => {
      if (this.closed) {
        throw new Error(
          "The bridge connection pool is closed; start a new process to serve again.",
        );
      }
      const client = new GoogleMcpClient({
        url,
        accessToken: token,
        timeoutMs: this.options.timeoutMs,
        elicit: this.options.elicit,
      });
      await client.connect();
      const entry: PoolEntry = { client, token, inFlight: 0, closeWhenIdle: false, retired: false };
      this.entries.set(key, entry);
      return entry;
    })();
    this.pending.set(key, { promise: created, token });
    try {
      return await created;
    } finally {
      this.pending.delete(key);
    }
  }

  /** Retire one entry. A newer client under the same key is left alone. */
  private async drop(key: string, expected: PoolEntry): Promise<void> {
    const entry = this.entries.get(key);
    if (entry !== expected) return;
    this.entries.delete(key);
    entry.retired = true;
    // Concurrent calls still hold this client; close it when the last one
    // returns rather than pulling the transport out from under them.
    if (entry.inFlight > 0) {
      entry.closeWhenIdle = true;
      return;
    }
    await entry.client.close();
  }
}
