import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

describe("startMockGoogleMcp", () => {
  let mock: MockGoogleMcp | undefined;

  afterEach(async () => {
    await mock?.close();
    mock = undefined;
  });

  it("serves tools/list and tools/call over loopback with a valid bearer token", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "test-token",
      tools: [
        {
          name: "echo",
          description: "Echo the message back",
          handler: (args) => ({
            content: [{ type: "text", text: String(args.message) }],
          }),
        },
      ],
    });

    const client = new Client({ name: "mock-test", version: "0.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(mock.url), {
      requestInit: { headers: { Authorization: "Bearer test-token" } },
    });
    await client.connect(transport);
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual(["echo"]);

      const result = await client.callTool({
        name: "echo",
        arguments: { message: "hello" },
      });
      expect(result.content).toEqual([{ type: "text", text: "hello" }]);

      expect(mock.calls).toHaveLength(1);
      expect(mock.calls[0]?.name).toBe("echo");
      expect(mock.calls[0]?.args).toEqual({ message: "hello" });
      expect(mock.calls[0]?.authHeader).toBe("Bearer test-token");
    } finally {
      await client.close();
    }
  });

  it("rejects a wrong bearer token with 401 and a resource_metadata challenge", async () => {
    mock = await startMockGoogleMcp({ expectedToken: "right-token" });

    const response = await fetch(mock.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        Authorization: "Bearer wrong-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain("Bearer");
    expect(challenge).toContain(
      `resource_metadata="${mock.url}/.well-known/oauth-protected-resource"`,
    );
    expect(mock.calls).toHaveLength(0);
  });

  it("uses an ephemeral port and closes cleanly", async () => {
    mock = await startMockGoogleMcp({});
    expect(mock.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const { url } = mock;
    await mock.close();
    mock = undefined;

    await expect(fetch(url, { method: "POST" })).rejects.toThrow();
  });
});
