import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRestCatalogCache } from "../../src/rest/catalog.js";
import { createServer } from "../../src/server.js";
import { parseServices } from "../../src/tool-filter.js";
import { registerTools } from "../../src/tools/index.js";

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));

vi.mock("../../src/auth/manager.js", () => ({
  authManager: { getClient: mocks.getClient },
}));

function collect(options: Parameters<typeof registerTools>[1]): string[] {
  const names: string[] = [];
  const stub = {
    registerTool: (name: string) => {
      names.push(name);
      return {};
    },
  } as never;
  registerTools(stub, options);
  return names;
}

describe("dynamic REST tool registration", () => {
  it("registers google_rest_methods and google_rest_call in rest mode", () => {
    const names = collect({ mode: "rest" });
    expect(names).toContain("google_rest_methods");
    expect(names).toContain("google_rest_call");
  });

  it("registers the dynamic REST tools in auto mode", () => {
    const names = collect({ mode: "auto" });
    expect(names).toContain("google_rest_methods");
    expect(names).toContain("google_rest_call");
  });

  it("keeps the strict google-mcp surface free of generic REST tools", () => {
    for (const mcpVariant of ["v1", "v1self"] as const) {
      const names = collect({ mode: "google-mcp", mcpVariant });
      expect(names, mcpVariant).not.toContain("google_rest_methods");
      expect(names, mcpVariant).not.toContain("google_rest_call");
    }
  });

  it("selects the dynamic REST tools alone with --services rest", () => {
    const names = collect({ mode: "rest", services: parseServices("rest") });
    expect([...names].sort()).toEqual(["google_rest_call", "google_rest_methods"]);
  });

  it("omits dynamic REST tools from named service filters unless rest is added", () => {
    const gmail = collect({ mode: "rest", services: parseServices("gmail") });
    expect(gmail).not.toContain("google_rest_methods");
    expect(gmail).not.toContain("google_rest_call");
    expect(gmail).toContain("google_gmail_send");

    const combined = collect({ mode: "rest", services: parseServices("gmail,rest") });
    expect(combined).toContain("google_rest_methods");
    expect(combined).toContain("google_rest_call");
    expect(combined).toContain("google_gmail_send");
    expect(combined.some((name) => name.startsWith("google_drive_"))).toBe(false);
  });
});

describe("dynamic REST tools over MCP", () => {
  let dataDir: string;
  let previousDataDir: string | undefined;

  beforeEach(async () => {
    resetRestCatalogCache();
    mocks.getClient.mockReset();
    dataDir = await mkdtemp(join(tmpdir(), "rest-tools-data-"));
    previousDataDir = process.env.GOOGLE_MCP_DIR;
    process.env.GOOGLE_MCP_DIR = dataDir;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    resetRestCatalogCache();
    if (previousDataDir === undefined) delete process.env.GOOGLE_MCP_DIR;
    else process.env.GOOGLE_MCP_DIR = previousDataDir;
    await rm(dataDir, { recursive: true, force: true });
  });

  async function connect() {
    const server = createServer({
      mode: "rest",
      services: parseServices("rest"),
    });
    const client = new Client({ name: "rest-tools-test", version: "0.0.1" });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return {
      server,
      client,
      close: async () => {
        await client.close();
        await server.close();
      },
    };
  }

  function firstText(result: Awaited<ReturnType<Client["callTool"]>>): string {
    return (result.content as Array<{ text: string }>)[0]?.text ?? "";
  }

  it("lists and describes methods through google_rest_methods", async () => {
    const { client, close } = await connect();
    try {
      const listed = JSON.parse(
        firstText(
          await client.callTool({
            name: "google_rest_methods",
            arguments: { service: "youtube", query: "caption", limit: 1 },
          }),
        ),
      ) as Record<string, unknown>;
      expect(listed.service).toBe("youtube");
      expect(listed.source).toBe("snapshot");
      expect(listed.methods).toHaveLength(1);
      expect((listed.methods as Array<{ id: string }>)[0]?.id).toContain("caption");
      expect(listed.hasMore).toBe(true);
      expect(String(listed.warning)).toContain("bundled snapshot");

      const described = JSON.parse(
        firstText(
          await client.callTool({
            name: "google_rest_methods",
            arguments: { method: "chat.spaces.list" },
          }),
        ),
      ) as { service: string; method: { id: string; parameters: unknown[] } };
      expect(described.service).toBe("chat");
      expect(described.method.id).toBe("chat.spaces.list");
      expect(Array.isArray(described.method.parameters)).toBe(true);
    } finally {
      await close();
    }
  });

  it("calls a snapshot method through google_rest_call with account auth", async () => {
    const request = vi.fn(async () => ({
      data: Buffer.from(JSON.stringify({ id: "cap1", snippet: {} })),
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    mocks.getClient.mockResolvedValue({ request });

    const { client, close } = await connect();
    try {
      const result = await client.callTool({
        name: "google_rest_call",
        arguments: {
          method: "youtube.captions.download",
          params: { id: "cap1", tlang: "es" },
          account: "work",
        },
      });
      expect(JSON.parse(firstText(result))).toEqual({ id: "cap1", snippet: {} });
      expect(mocks.getClient).toHaveBeenCalledWith("work");
      expect(request).toHaveBeenCalledWith({
        url: "https://youtube.googleapis.com/youtube/v3/captions/cap1?tlang=es",
        method: "GET",
        headers: {},
        timeout: expect.any(Number),
        responseType: "arraybuffer",
      });
    } finally {
      await close();
    }
  });

  it("supports JSON bodies and multipart uploads through google_rest_call", async () => {
    const request = vi.fn(async () => ({
      data: Buffer.from(JSON.stringify({ id: "cap2" })),
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    mocks.getClient.mockResolvedValue({ request });

    const { client, close } = await connect();
    try {
      const result = await client.callTool({
        name: "google_rest_call",
        arguments: {
          method: "youtube.captions.insert",
          params: { part: "snippet" },
          body: { snippet: { language: "en", name: "English" } },
          upload: { contentBase64: "Y2FwdGlvbg==", mimeType: "text/vtt" },
        },
      });
      expect(JSON.parse(firstText(result))).toEqual({ id: "cap2" });
      const call = request.mock.calls[0]?.[0] as {
        url: string;
        method: string;
        headers: Record<string, string>;
        data: Buffer;
      };
      expect(call.url).toBe(
        "https://youtube.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart",
      );
      expect(call.method).toBe("POST");
      expect(call.headers["Content-Type"]).toMatch(/^multipart\/related; boundary=/);
      expect(call.data.toString("utf8")).toContain(
        '{"snippet":{"language":"en","name":"English"}}',
      );
      expect(call.data.toString("utf8")).toContain("Content-Type: text/vtt\r\n\r\ncaption");
    } finally {
      await close();
    }
  });

  it("returns formatted, redacted errors from google_rest_call", async () => {
    mocks.getClient.mockResolvedValue({
      request: vi.fn(async () => {
        throw {
          response: {
            status: 403,
            data: Buffer.from(
              JSON.stringify({ error: { message: "API disabled Bearer ya29.SECRETTOKEN" } }),
            ),
          },
          message: "Request failed with status code 403",
        };
      }),
    });

    const { client, close } = await connect();
    try {
      const denied = firstText(
        await client.callTool({
          name: "google_rest_call",
          arguments: { method: "youtube.captions.download", params: { id: "cap1" } },
        }),
      );
      expect(denied).toContain(
        "Error: Google REST API refused the request (HTTP 403): API disabled",
      );
      expect(denied).toContain("Check that the API is enabled in the Cloud project");
      expect(denied).not.toContain("SECRETTOKEN");

      const missing = firstText(
        await client.callTool({
          name: "google_rest_call",
          arguments: { method: "youtube.captions.nope" },
        }),
      );
      expect(missing).toBe(
        'Error: Unknown method "youtube.captions.nope" for service "youtube". Use google_rest_methods with service "youtube" to list its methods.',
      );

      const badPrefix = firstText(
        await client.callTool({
          name: "google_rest_call",
          arguments: { method: "nope.thing" },
        }),
      );
      expect(badPrefix).toContain('Error: Cannot infer REST service from method "nope.thing"');
      expect(badPrefix).toContain("services: gmail, calendar, drive");
    } finally {
      await close();
    }
  });

  it("surfaces parameter validation errors from google_rest_call", async () => {
    mocks.getClient.mockResolvedValue({ request: vi.fn() });

    const { client, close } = await connect();
    try {
      const res = await client.callTool({
        name: "google_rest_call",
        arguments: { method: "youtube.captions.download", params: { id: "cap1", bogus: true } },
      });
      const text = firstText(res);
      expect(text).toContain('Error: Unknown parameter "bogus" for youtube.captions.download.');
      expect(text).toContain("Allowed parameters:");
      expect(mocks.getClient).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });
});

describe("server tool counts", () => {
  it("keeps the registration helper usable in tests", () => {
    const stub = { registerTool: () => ({}) } as unknown as McpServer;
    expect(() => registerTools(stub, { mode: "rest" })).not.toThrow();
  });
});
