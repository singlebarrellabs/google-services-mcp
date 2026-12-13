// Elicitation relay: Google asks the downstream host for confirmation in the
// middle of a tool call, and the host's decision goes back upstream.
//
// The mock runs stateful here. A stateless JSON endpoint cannot carry a
// server-initiated request (no SSE stream, no client capabilities after
// `initialize`), which is a property of the harness, not of the bridge.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  type ElicitRequestFormParams,
  ElicitRequestSchema,
  type ElicitResult,
} from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BridgedToolAdapter } from "../../src/bridge/adapter.js";
import { registerBridgeAdapter, resetBridgeRegistry } from "../../src/bridge/registry.js";
import { createServer } from "../../src/server.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

const mocks = vi.hoisted(() => ({
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
  getAccessToken: vi.fn(async () => "token"),
  getClient: vi.fn(),
}));

vi.mock("../../src/auth/manager.js", () => ({ authManager: mocks }));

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
