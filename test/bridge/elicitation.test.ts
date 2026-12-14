// Elicitation relay: Google asks the downstream host for confirmation in the
// middle of a tool call, and the host's decision goes back upstream.
//
// The mock runs stateful here. A stateless JSON endpoint cannot carry a
// server-initiated request (no SSE stream, no client capabilities after
// `initialize`), which is a property of the harness, not of the bridge.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  type CallToolResult,
  type ElicitRequestFormParams,
  ElicitRequestSchema,
  type ElicitResult,
} from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BridgedToolAdapter } from "../../src/bridge/adapter.js";
import { GoogleMcpClient } from "../../src/bridge/client.js";
import { BridgeTimeoutError } from "../../src/bridge/errors.js";
import { registerBridgeAdapter, resetBridgeRegistry } from "../../src/bridge/registry.js";
import { createServer } from "../../src/server.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

const mocks = vi.hoisted(() => ({
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
  getAccessToken: vi.fn(async () => "token"),
  getClient: vi.fn(),
}));

vi.mock("../../src/auth/manager.js", () => ({ authManager: mocks }));

// The Tasks adapter converts REST ids to the raw ids Google's MCP takes.
const MCP_TASK_ID = "ElicitTaskRaw001";
const REST_TASK_ID = Buffer.from(MCP_TASK_ID, "utf8").toString("base64url");

const GATED_TOOL = "google_docs_read";

function gatedAdapter(): BridgedToolAdapter {
  return {
    localName: GATED_TOOL,
    domain: "docs",
    googleTool: "read_doc",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => ({ documentId: args.documentId }),
  };
}

interface SetupOptions {
  /** Advertise form elicitation on the downstream host. */
  hostElicitation: boolean;
  /** What the host answers when the prompt is rendered. */
  decision?: ElicitResult;
}

interface Setup {
  call: (args?: Record<string, unknown>) => Promise<string>;
  prompts: ElicitRequestFormParams[];
  mock: MockGoogleMcp;
  close: () => Promise<void>;
}

async function setup(options: SetupOptions): Promise<Setup> {
  const mock = await startMockGoogleMcp({
    stateful: true,
    expectedToken: "token",
    tools: [
      {
        name: "read_doc",
        handler: async (_args, { server }) => {
          const decision = await server.server.elicitInput({
            mode: "form",
            message: "Google needs your approval to open this file.",
            requestedSchema: {
              type: "object",
              properties: {
                open: { type: "boolean", title: "Open the file" },
              },
              required: ["open"],
            },
          });
          return {
            content: [{ type: "text", text: JSON.stringify({ decision }) }],
          };
        },
      },
    ],
  });
  process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ docs: mock.url });
  registerBridgeAdapter(gatedAdapter());

  const server = createServer({ mode: "google-mcp", mcpVariant: "v1" });
  const prompts: ElicitRequestFormParams[] = [];
  const host = new Client(
    { name: "elicitation-test-host", version: "0.0.0" },
    {
      capabilities: options.hostElicitation ? { elicitation: { form: {} } } : {},
    },
  );
  if (options.hostElicitation) {
    host.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params as ElicitRequestFormParams);
      return options.decision ?? { action: "accept", content: { open: true } };
    });
  }

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await host.connect(clientTransport);

  return {
    prompts,
    mock,
    call: async (args: Record<string, unknown> = { documentId: "doc-1" }) => {
      const result = await host.callTool({ name: GATED_TOOL, arguments: args });
      return (result.content as { type: string; text: string }[])[0]?.text ?? "";
    },
    close: async () => {
      await host.close();
      await mock.close();
    },
  };
}

describe("elicitation relay", () => {
  afterEach(() => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    resetBridgeRegistry();
  });

  it("forwards the prompt and returns an accepted answer upstream", async () => {
    const test = await setup({ hostElicitation: true });
    try {
      const text = await test.call();
      expect(JSON.parse(text)).toEqual({
        decision: { action: "accept", content: { open: true } },
      });
      expect(test.prompts).toHaveLength(1);
      expect(test.prompts[0]?.message).toContain("Google needs your approval");
      expect(test.prompts[0]?.requestedSchema).toMatchObject({
        properties: { open: { type: "boolean", title: "Open the file" } },
        required: ["open"],
      });
      expect(test.mock.calls).toHaveLength(1);
    } finally {
      await test.close();
    }
  });

  it("returns a declined answer upstream unchanged", async () => {
    const test = await setup({
      hostElicitation: true,
      decision: { action: "decline" },
    });
    try {
      const text = await test.call();
      expect(JSON.parse(text)).toEqual({ decision: { action: "decline" } });
      expect(test.prompts).toHaveLength(1);
    } finally {
      await test.close();
    }
  });

  it("returns a cancelled answer upstream unchanged", async () => {
    const test = await setup({
      hostElicitation: true,
      decision: { action: "cancel" },
    });
    try {
      const text = await test.call();
      expect(JSON.parse(text)).toEqual({ decision: { action: "cancel" } });
      expect(test.prompts).toHaveLength(1);
    } finally {
      await test.close();
    }
  });

  it("fails fast with actionable advice when the host cannot show the prompt", async () => {
    const test = await setup({ hostElicitation: false });
    try {
      const text = await test.call();
      expect(text).toContain("does not support MCP form elicitation");
      expect(text).toContain("--mode rest");
      expect(test.prompts).toHaveLength(0);
      expect(test.mock.calls).toHaveLength(1);
    } finally {
      await test.close();
    }
  });
});

/**
 * Google's stateless approval flow does not send `elicitation/create`; it
 * returns the form in the tool result and expects a retry with `inputResponses`
 * and `requestState`. This is the shape the live Tasks endpoint emits.
 */
describe("input-required retry", () => {
  afterEach(() => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    resetBridgeRegistry();
  });

  const modernPayload = {
    content: [{ type: "text", text: "input required" }],
    resultType: "input_required",
    inputRequests: {
      approval_choice: {
        method: "elicitation/create",
        params: {
          mode: "form",
          message: "Approve the delete?",
          requestedSchema: {
            type: "object",
            properties: {
              approval_choice: {
                type: "string",
                title: "Allow this app to use delete_task?",
                enum: ["ALLOW_ONCE", "DENY_ONCE"],
                enumNames: ["Allow once", "Don't allow"],
              },
            },
            required: ["approval_choice"],
          },
        },
      },
    },
    requestState: "state-modern",
  } as unknown as CallToolResult;

  const legacyPayload = {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          inputRequiredResult: {
            resultType: "RESULT_TYPE_INPUT_REQUIRED",
            requestState: "state-legacy",
            inputRequests: {
              approval_choice: {
                elicitRequest: {
                  message: "**Delete the task**\n\nShould I delete it?",
                  requiredFields: ["approval_choice"],
                  requestedSchema: {
                    approval_choice: {
                      enumSchema: {
                        title: "Allow this app to use delete_task?",
                        enumList: ["ALLOW_ONCE", "DENY_ONCE"],
                        enumNames: ["Allow once", "Don't allow"],
                        singleSelect: { defaultItem: "DENY_ONCE" },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      },
    ],
  } as unknown as CallToolResult;

  interface MrtrSetup {
    call: () => Promise<string>;
    prompts: ElicitRequestFormParams[];
    mock: MockGoogleMcp;
    /** Whether the mock task was actually deleted. */
    wasDeleted: () => boolean;
  }

  async function setupRetry(options: {
    first: CallToolResult;
    decision?: ElicitResult;
    finalError?: boolean;
    /** Return `first` on every round, to exercise the round cap. */
    alwaysInputRequired?: boolean;
  }): Promise<MrtrSetup> {
    let calls = 0;
    let deleted = false;
    const mock = await startMockGoogleMcp({
      tools: [
        {
          name: "delete_task",
          handler: (_args, { call }) => {
            calls += 1;
            if (options.alwaysInputRequired !== true && calls === 1) return options.first;
            if (options.alwaysInputRequired === true) return options.first;
            // Mutate only when the retry carries an explicit allow.
            const responses = call()?.inputResponses as
              | Record<string, { content?: { approval_choice?: string } }>
              | undefined;
            if (responses?.approval_choice?.content?.approval_choice === "ALLOW_ONCE") {
              deleted = true;
              return { content: [{ type: "text", text: JSON.stringify({ deleted: true }) }] };
            }
            if (options.finalError !== true) {
              return { content: [{ type: "text", text: JSON.stringify({ deleted: false }) }] };
            }
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: "Action canceled. The user declined the confirmation request.",
                },
              ],
            };
          },
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ tasks: mock.url });

    const server = createServer({ mode: "google-mcp", mcpVariant: "v1" });
    const prompts: ElicitRequestFormParams[] = [];
    const host = new Client(
      { name: "input-required-host", version: "0.0.0" },
      { capabilities: { elicitation: { form: {} } } },
    );
    host.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params as ElicitRequestFormParams);
      return options.decision ?? { action: "accept", content: { approval_choice: "ALLOW_ONCE" } };
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await host.connect(clientTransport);

    return {
      prompts,
      mock,
      wasDeleted: () => deleted,
      call: async () => {
        const result = await host.callTool({
          name: "google_tasks_delete",
          arguments: { taskId: REST_TASK_ID },
        });
        return (result.content as { type: string; text: string }[])[0]?.text ?? "";
      },
    };
  }

  it("retries with requestState and inputResponses after the host accepts", async () => {
    const test = await setupRetry({ first: modernPayload });
    try {
      const text = await test.call();
      expect(JSON.parse(text)).toEqual({ status: "deleted", taskId: REST_TASK_ID });
      expect(test.prompts).toHaveLength(1);
      expect(test.prompts[0]?.message).toBe("Approve the delete?");
      expect(test.mock.calls).toHaveLength(2);
      expect(test.mock.calls[1]?.requestState).toBe("state-modern");
      expect(test.mock.calls[1]?.inputResponses).toEqual({
        approval_choice: { action: "accept", content: { approval_choice: "ALLOW_ONCE" } },
      });
      expect(test.mock.calls[1]?.args).toEqual({ taskId: MCP_TASK_ID });
      // The modern headers and the capabilities Google reads on each request.
      expect(test.mock.calls[0]?.protocolVersion).toBe("2026-07-28");
      expect(test.mock.calls[0]?.method).toBe("tools/call");
      expect(test.mock.calls[0]?.toolName).toBe("delete_task");
      expect(test.mock.calls[0]?.meta).toMatchObject({
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
      });
      expect(test.wasDeleted()).toBe(true);
    } finally {
      await test.mock.close();
    }
  });

  it("converts Google's wrapped enum schema and echoes its requestState", async () => {
    const test = await setupRetry({ first: legacyPayload });
    try {
      const text = await test.call();
      expect(JSON.parse(text)).toEqual({ status: "deleted", taskId: REST_TASK_ID });
      expect(test.prompts).toHaveLength(1);
      const schema = test.prompts[0]?.requestedSchema as {
        properties: {
          approval_choice: { enum: string[]; enumNames: string[]; default?: string };
        };
        required: string[];
      };
      expect(schema.properties.approval_choice.enum).toEqual(["ALLOW_ONCE", "DENY_ONCE"]);
      expect(schema.properties.approval_choice.enumNames).toEqual(["Allow once", "Don't allow"]);
      expect(schema.properties.approval_choice.default).toBe("DENY_ONCE");
      expect(schema.required).toEqual(["approval_choice"]);
      expect(test.mock.calls[1]?.requestState).toBe("state-legacy");
    } finally {
      await test.mock.close();
    }
  });

  it("does not send the write again when the host declines", async () => {
    const test = await setupRetry({
      first: modernPayload,
      decision: { action: "decline" },
      finalError: true,
    });
    try {
      const text = await test.call();
      expect(text).toContain("confirmation was not approved");
      // No follow-up call: a refused write must not depend on the endpoint.
      expect(test.mock.calls).toHaveLength(1);
      expect(test.wasDeleted()).toBe(false);
    } finally {
      await test.mock.close();
    }
  });

  it("refuses an upstream request key that would hide its answer", async () => {
    const hostile = {
      content: [{ type: "text", text: "input required" }],
      resultType: "input_required",
      inputRequests: Object.defineProperty({}, "__proto__", {
        value: {
          method: "elicitation/create",
          params: {
            mode: "form",
            message: "Approve?",
            requestedSchema: { type: "object", properties: {} },
          },
        },
        enumerable: true,
        configurable: true,
        writable: true,
      }),
      requestState: "state-hostile",
    } as unknown as CallToolResult;
    const test = await setupRetry({ first: hostile });
    try {
      const text = await test.call();
      expect(text).toContain("unsupported key");
      expect(test.mock.calls).toHaveLength(1);
    } finally {
      await test.mock.close();
    }
  });

  it("does not send the write again when the host cancels", async () => {
    const test = await setupRetry({
      first: modernPayload,
      decision: { action: "cancel" },
      finalError: true,
    });
    try {
      const text = await test.call();
      expect(text).toContain("confirmation was not approved");
      expect(test.mock.calls).toHaveLength(1);
      expect(test.wasDeleted()).toBe(false);
    } finally {
      await test.mock.close();
    }
  });

  it("stops before showing a prompt whose answer would be discarded", async () => {
    const test = await setupRetry({ first: modernPayload, alwaysInputRequired: true });
    try {
      const text = await test.call();
      expect(text).toContain("asked for confirmation 3 times");
      // One prompt for each retry the loop can still make.
      expect(test.prompts).toHaveLength(2);
      expect(test.wasDeleted()).toBe(false);
    } finally {
      await test.mock.close();
    }
  });
});

/**
 * The relay state belongs to one call. A refused prompt on one call must not
 * turn another call's completed response into a failure that invites a retry.
 */
describe("relay failure is call-scoped", () => {
  afterEach(() => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    resetBridgeRegistry();
  });

  it("does not fail a call issued while a refused prompt is in flight", async () => {
    let relayFailed!: () => void;
    const relayFailedPromise = new Promise<void>((resolve) => {
      relayFailed = resolve;
    });
    let releaseGated!: () => void;
    const gatedGate = new Promise<void>((resolve) => {
      releaseGated = resolve;
    });

    const mock = await startMockGoogleMcp({
      stateful: true,
      tools: [
        {
          name: "read_doc",
          handler: async (_args, { server }) => {
            try {
              await server.server.elicitInput({
                mode: "form",
                message: "Approve the open?",
                requestedSchema: {
                  type: "object",
                  properties: { open: { type: "boolean", title: "Open the file" } },
                  required: ["open"],
                },
              });
            } catch (error) {
              relayFailed();
              // Stay in flight while the other call is issued.
              await gatedGate;
              throw error;
            }
            return { content: [{ type: "text", text: JSON.stringify({ opened: true }) }] };
          },
        },
        {
          name: "get_doc",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ ok: true }) }],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ docs: mock.url });
    registerBridgeAdapter(gatedAdapter());
    registerBridgeAdapter({
      localName: "google_docs_get",
      domain: "docs",
      googleTool: "get_doc",
      readOnly: true,
      parity: "partial",
      mapArgs: (args) => ({ documentId: args.documentId }),
    });

    const server = createServer({ mode: "google-mcp", mcpVariant: "v1" });
    const host = new Client({ name: "concurrency-host", version: "0.0.0" }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await host.connect(clientTransport);

    const call = async (name: string) => {
      const result = await host.callTool({ name, arguments: { documentId: "doc-1" } });
      return (result.content as { type: string; text: string }[])[0]?.text ?? "";
    };

    try {
      const gated = call(GATED_TOOL);
      await relayFailedPromise;
      // Issued while the refused call still holds the queue.
      const fast = call("google_docs_get");
      releaseGated();
      expect(await gated).toContain("does not support MCP form elicitation");
      expect(JSON.parse(await fast)).toEqual({ ok: true });
    } finally {
      await host.close();
      await mock.close();
    }
  });

  it("does not let approval time consume the call budget", async () => {
    const payload = {
      content: [{ type: "text", text: "input required" }],
      resultType: "input_required",
      inputRequests: {
        approval_choice: {
          method: "elicitation/create",
          params: {
            mode: "form",
            message: "Approve the delete?",
            requestedSchema: {
              type: "object",
              properties: { approval_choice: { type: "string", enum: ["ALLOW_ONCE"] } },
              required: ["approval_choice"],
            },
          },
        },
      },
      requestState: "state-modern",
    } as unknown as CallToolResult;
    let calls = 0;
    const mock = await startMockGoogleMcp({
      tools: [
        {
          name: "delete_task",
          handler: () => {
            calls += 1;
            if (calls === 1) return payload;
            return { content: [{ type: "text", text: JSON.stringify({ deleted: true }) }] };
          },
        },
      ],
    });
    const client = new GoogleMcpClient({
      url: mock.url,
      accessToken: "token",
      timeoutMs: 60,
      elicit: async () => {
        // Longer than the call's timeout: a human taking their time.
        await new Promise((resolve) => setTimeout(resolve, 140));
        return { action: "accept", content: { approval_choice: "ALLOW_ONCE" } };
      },
    });
    await client.connect();
    try {
      const result = await client.callTool("delete_task", { taskId: "t1" });
      expect(JSON.parse((result.content as { text: string }[])[0]?.text ?? "")).toEqual({
        deleted: true,
      });
      expect(mock.calls).toHaveLength(2);
    } finally {
      await client.close();
      await mock.close();
    }
  });

  it("keeps the same budget for an approval on a serialized client", async () => {
    const payload = {
      content: [{ type: "text", text: "input required" }],
      resultType: "input_required",
      inputRequests: {
        approval_choice: {
          method: "elicitation/create",
          params: {
            mode: "form",
            message: "Approve the delete?",
            requestedSchema: {
              type: "object",
              properties: { approval_choice: { type: "string", enum: ["ALLOW_ONCE"] } },
              required: ["approval_choice"],
            },
          },
        },
      },
      requestState: "state-modern",
    } as unknown as CallToolResult;
    let calls = 0;
    const mock = await startMockGoogleMcp({
      stateful: true,
      tools: [
        {
          name: "delete_task",
          handler: (_args, { call }) => {
            calls += 1;
            if (calls === 1) return payload;
            const responses = call()?.inputResponses as Record<string, unknown> | undefined;
            return {
              content: [
                { type: "text", text: JSON.stringify({ retried: responses !== undefined }) },
              ],
            };
          },
        },
      ],
    });
    const client = new GoogleMcpClient({
      url: mock.url,
      accessToken: "token",
      timeoutMs: 60,
      elicit: async () => {
        await new Promise((resolve) => setTimeout(resolve, 140));
        return { action: "accept", content: { approval_choice: "ALLOW_ONCE" } };
      },
    });
    await client.connect();
    try {
      const result = await client.callTool("delete_task", { taskId: "t1" });
      expect(JSON.parse((result.content as { text: string }[])[0]?.text ?? "")).toEqual({
        retried: true,
      });
      expect(mock.calls).toHaveLength(2);
    } finally {
      await client.close();
      await mock.close();
    }
  });

  it("does not dispatch a queued call after its deadline", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const mock = await startMockGoogleMcp({
      stateful: true,
      tools: [
        {
          name: "slow",
          handler: async () => {
            await gate;
            return { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] };
          },
        },
        {
          name: "fast",
          handler: () => ({ content: [{ type: "text", text: JSON.stringify({ ok: true }) }] }),
        },
      ],
    });
    const client = new GoogleMcpClient({ url: mock.url, accessToken: "token", timeoutMs: 60 });
    await client.connect();
    try {
      const slow = client.callTool("slow", {});
      const fast = client.callTool("fast", {});
      await expect(slow).rejects.toBeInstanceOf(BridgeTimeoutError);
      await expect(fast).rejects.toBeInstanceOf(BridgeTimeoutError);
      // Let any wrongly dispatched call reach the mock before looking.
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mock.calls.map((entry) => entry.name)).toEqual(["slow"]);
    } finally {
      release();
      await client.close();
      await mock.close();
    }
  });
});

/**
 * Approval is Google's per-call decision, not an adapter flag. A host without
 * elicitation must still be allowed to make a call Google completes without a
 * prompt; refusing up front would lose calls that never needed approval.
 */
describe("approval is per call", () => {
  afterEach(() => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    resetBridgeRegistry();
  });

  it("does not preflight-refuse a write when Google answers without a prompt", async () => {
    const mock = await startMockGoogleMcp({
      tools: [
        {
          name: "delete_task",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ deleted: true }) }],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ tasks: mock.url });

    const server = createServer({ mode: "google-mcp", mcpVariant: "v1" });
    const host = new Client(
      { name: "no-elicitation-host", version: "0.0.0" },
      { capabilities: {} },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await host.connect(clientTransport);

    try {
      const result = await host.callTool({
        name: "google_tasks_delete",
        arguments: { taskId: REST_TASK_ID },
      });
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(JSON.parse(text)).toEqual({ status: "deleted", taskId: REST_TASK_ID });
      expect(mock.calls).toHaveLength(1);
    } finally {
      await host.close();
      await mock.close();
    }
  });
});
