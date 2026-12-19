// End-to-end proof that `serve --mode google-mcp` works over real stdio, in a
// separate process, with no network: the child talks to a loopback mock through
// GOOGLE_MCP_ENDPOINT_OVERRIDES.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it } from "vitest";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

const TSX = join(process.cwd(), "node_modules", ".bin", "tsx");

let mock: MockGoogleMcp | undefined;
let dataDir: string | undefined;

afterEach(async () => {
  await mock?.close();
  if (dataDir !== undefined) await rm(dataDir, { recursive: true, force: true });
  mock = undefined;
  dataDir = undefined;
});

async function seedAccount(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "google-mcp-smoke-"));
  await mkdir(join(dir, "accounts"), { recursive: true });
  await writeFile(
    join(dir, "config.json"),
    JSON.stringify({
      clientId: "smoke-client",
      clientSecret: "smoke-secret",
      defaultAccount: "smoke",
    }),
  );
  await writeFile(
    join(dir, "accounts", "smoke.json"),
    JSON.stringify({
      name: "smoke",
      accessToken: "smoke-token",
      refreshToken: "unused-refresh",
      // Far enough ahead that no refresh is attempted.
      expiryDate: Date.now() + 3_600_000,
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
      createdAt: new Date().toISOString(),
    }),
  );
  return dir;
}

describe("stdio smoke: serve --mode google-mcp", () => {
  it("registers 105 tools on v1self and routes one call to Google", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "smoke-token",
      tools: [
        {
          name: "search_threads",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ threads: [{ id: "t1" }] }) }],
          }),
        },
      ],
    });
    dataDir = await seedAccount();

    const transport = new StdioClientTransport({
      command: TSX,
      args: ["src/main.ts", "serve", "--mode", "google-mcp", "--mcp-variant", "v1self"],
      env: {
        ...process.env,
        GOOGLE_MCP_DIR: dataDir,
        GOOGLE_MCP_ENDPOINT_OVERRIDES: JSON.stringify({ gmail: mock.url }),
      } as Record<string, string>,
      stderr: "pipe",
    });

    const client = new Client({ name: "stdio-smoke", version: "0.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(105);
      expect(tools.some((tool) => tool.name.startsWith("google_contacts_"))).toBe(false);
      expect(tools.some((tool) => tool.name === "google_gmail_send")).toBe(false);
      expect(tools.some((tool) => tool.name === "google_gmail_forward")).toBe(false);
      expect(tools.some((tool) => tool.name === "google_chat_list_messages")).toBe(true);
      expect(tools.some((tool) => tool.name === "google_chat_send_message")).toBe(false);

      const result = await client.callTool({
        name: "google_gmail_threads_list",
        arguments: { query: "newer_than:1d" },
      });
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(JSON.parse(text)).toEqual({ items: [{ id: "t1" }] });

      expect(mock.calls[0]?.name).toBe("search_threads");
      expect(mock.calls[0]?.authHeader).toBe("Bearer smoke-token");
      expect(mock.calls[0]?.args).toEqual({ pageSize: 25, query: "newer_than:1d" });
    } finally {
      await client.close();
    }
  }, 30_000);
});
