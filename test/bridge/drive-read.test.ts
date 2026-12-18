import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { executeBridgedTool } from "../../src/bridge/adapter.js";
import { DriveReadAdapters } from "../../src/bridge/adapters/drive-read.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function adapter(localName: string) {
  const found = DriveReadAdapters.find((entry) => entry.localName === localName);
  if (found === undefined) throw new Error(`no Drive adapter named ${localName}`);
  return found;
}

const FILE = {
  id: "f1",
  title: "Report",
  mimeType: "application/pdf",
  fileSize: "12",
  createdTime: "2026-01-01T00:00:00Z",
  modifiedTime: "2026-01-02T00:00:00Z",
  viewUrl: "https://drive.example/f1",
  parentId: "p1",
  trashed: false,
};

describe("Drive read adapters", () => {
  let mock: MockGoogleMcp;
  let pool: BridgeClientPool;
  let tmpRoot: string;

  beforeAll(async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "search_files",
          inputSchema: {
            query: z.string().optional(),
            pageSize: z.number().optional(),
            pageToken: z.string().optional(),
          },
          handler: () => json({ files: [FILE], nextPageToken: "next" }),
        },
        {
          name: "list_recent_files",
          inputSchema: { pageSize: z.number().optional(), pageToken: z.string().optional() },
          handler: () => json({ files: [{ id: "r1", title: "Recent" }] }),
        },
        {
          name: "get_file_metadata",
          inputSchema: { fileId: z.string() },
          handler: (args) =>
            args.fileId === "missing"
              ? { isError: true, content: [{ type: "text", text: "file not found" }] }
              : json(FILE),
        },
        {
          name: "get_file_permissions",
          inputSchema: { fileId: z.string() },
          handler: () =>
            json({
              permissions: [
                {
                  id: "perm1",
                  type: "user",
                  role: "reader",
                  emailAddress: "reader@example.com",
                  allowFileDiscovery: false,
                  deleted: false,
                },
              ],
            }),
        },
        {
          name: "download_file_content",
          inputSchema: { fileId: z.string() },
          handler: () => ({ content: [{ type: "text", text: "aGVsbG8=" }] }),
        },
        {
          name: "read_file_content",
          inputSchema: { fileId: z.string() },
          handler: () => json({ fileContent: "exported body", title: "Report" }),
        },
      ],
    });
  });

  afterAll(async () => {
    await mock.close();
  });

  beforeEach(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), "drive-read-"));
    mock.calls.length = 0;
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ drive: mock.url });
    process.env.GOOGLE_MCP_SAVE_ROOT = tmpRoot;
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
  });

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    delete process.env.GOOGLE_MCP_SAVE_ROOT;
    await pool.closeAll();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  async function call(localName: string, args: Record<string, unknown>) {
    return executeBridgedTool(adapter(localName), args, {
      pool,
      variant: "v1",
      resolveAccountName: async (requested) => requested ?? "default",
    });
  }

  it("picks search_files only when a query is present", () => {
    const list = adapter("google_drive_list");
    const upstream = (query?: string) =>
      typeof list.googleTool === "function" ? list.googleTool({ query }) : list.googleTool;
    expect(upstream("name contains 'Report'")).toBe("search_files");
    expect(upstream(undefined)).toBe("list_recent_files");
  });

  it("maps list arguments and drops the local-only ones", () => {
    const list = adapter("google_drive_list");
    expect(list.mapArgs({ query: "q", pageSize: 5, pageToken: "t", account: "acct" })).toEqual({
      query: "q",
      pageSize: 5,
      pageToken: "t",
      orderBy: "modifiedTime desc",
    });
    expect(list.mapArgs({ pageSize: 5 })).toEqual({
      pageSize: 5,
      orderBy: "modifiedTime desc",
    });
    // The local default is 25; upstream would otherwise default to 10.
    expect(list.mapArgs({})).toEqual({ pageSize: 25, orderBy: "modifiedTime desc" });
  });

  it("maps upstream files into the local list shape", () => {
    const result = adapter("google_drive_list").mapResult?.(
      { files: [FILE], nextPageToken: "next" },
      {},
    );
    expect(result).toEqual({
      items: [
        {
          id: "f1",
          name: "Report",
          mimeType: "application/pdf",
          size: "12",
          createdTime: "2026-01-01T00:00:00Z",
          modifiedTime: "2026-01-02T00:00:00Z",
          webViewLink: "https://drive.example/f1",
          parents: ["p1"],
          trashed: false,
        },
      ],
      nextPageToken: "next",
    });
  });

  it("maps get_file_metadata into the local file shape", () => {
    expect(adapter("google_drive_get").mapArgs({ fileId: "f1", account: "acct" })).toEqual({
      fileId: "f1",
    });
    expect(adapter("google_drive_get").mapResult?.(FILE, {})).toMatchObject({
      id: "f1",
      name: "Report",
      size: "12",
      webViewLink: "https://drive.example/f1",
      parents: ["p1"],
    });
  });

  it("drops the account id Google appends to file view URLs", () => {
    expect(
      adapter("google_drive_get").mapResult?.(
        {
          ...FILE,
          viewUrl: "https://docs.google.com/document/d/f1/edit?usp=drivesdk&ouid=1234567890",
        },
        {},
      ),
    ).toMatchObject({
      webViewLink: "https://docs.google.com/document/d/f1/edit?usp=drivesdk",
    });
  });

  it("drops ouid without re-encoding the rest of the query", () => {
    expect(
      adapter("google_drive_get").mapResult?.(
        {
          ...FILE,
          viewUrl: "https://docs.google.com/document/d/f1/edit?a=b%20c&ouid=123#frag",
        },
        {},
      ),
    ).toMatchObject({
      webViewLink: "https://docs.google.com/document/d/f1/edit?a=b%20c#frag",
    });
    expect(
      adapter("google_drive_get").mapResult?.(
        {
          ...FILE,
          viewUrl: "https://docs.google.com/document/d/f1/edit?ouid=123",
        },
        {},
      ),
    ).toMatchObject({
      webViewLink: "https://docs.google.com/document/d/f1/edit",
    });
  });

  it("maps file permissions and drops fields the local tool does not expose", () => {
    const result = adapter("google_drive_list_permissions").mapResult?.(
      {
        permissions: [
          {
            id: "perm1",
            type: "user",
            role: "reader",
            emailAddress: "reader@example.com",
            allowFileDiscovery: false,
            deleted: false,
          },
        ],
      },
      {},
    );
    expect(result).toEqual([
      {
        id: "perm1",
        type: "user",
        role: "reader",
        emailAddress: "reader@example.com",
        allowFileDiscovery: false,
      },
    ]);
  });

  it("maps download arguments without leaking saveToPath upstream", () => {
    expect(
      adapter("google_drive_download").mapArgs({
        fileId: "f1",
        saveToPath: "/tmp/x",
        account: "acct",
      }),
    ).toEqual({ fileId: "f1" });
  });

  it("decodes a base64 download and returns text when the bytes are text", async () => {
    expect(await adapter("google_drive_download").mapResult?.("aGVsbG8=", {})).toEqual({
      data: "hello",
      binary: false,
    });
  });

  it("detects text across the whole buffer, not the first 8 KiB", async () => {
    const text = "é".repeat(5000);
    const encoded = Buffer.from(text, "utf8").toString("base64");
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: text,
      binary: false,
    });
  });

  it("decodes UTF-16 text with a byte-order mark", async () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("hello", "utf16le")]);
    const encoded = bytes.toString("base64");
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: "hello",
      binary: false,
    });
  });

  it("returns BOM-less UTF-16 with no ASCII as base64 instead of mojibake", async () => {
    // UTF-16LE "日本" (E5 65 2C 67) has no zero bytes and no BOM.
    const encoded = Buffer.from([0xe5, 0x65, 0x2c, 0x67]).toString("base64");
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: encoded,
      binary: true,
    });
  });

  it("returns 16-bit data whose decode is control characters as base64", async () => {
    const encoded = Buffer.from([0x01, 0x00, 0x02, 0x00, 0x03, 0x00, 0x04, 0x00]).toString(
      "base64",
    );
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: encoded,
      binary: true,
    });
  });

  it("decodes UTF-8 whose continuation bytes Windows-1252 leaves undefined", async () => {
    for (const text of ["ね", "А", "日本語テキスト"]) {
      const encoded = Buffer.from(text, "utf8").toString("base64");
      expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
        data: text,
        binary: false,
      });
    }
  });

  it("decodes Windows-1252 text that is not valid UTF-8", async () => {
    const csv = "name,café\nBob,ok\n";
    const encoded = Buffer.from([...csv].map((char) => char.charCodeAt(0))).toString("base64");
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: csv,
      binary: false,
    });
  });

  it("decodes BOM-less UTF-16 with zeros in every other byte", async () => {
    const encoded = Buffer.from("hello", "utf16le").toString("base64");
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: "hello",
      binary: false,
    });
  });

  it("keeps an ANSI log as text", async () => {
    const encoded = Buffer.from("\u001b[31merror\u001b[0m\n", "utf8").toString("base64");
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: "\u001b[31merror\u001b[0m\n",
      binary: false,
    });
  });

  it("treats a PDF without a MIME type as binary even when its header is ASCII", async () => {
    const encoded = Buffer.from("%PDF-1.7\n1 0 obj\n").toString("base64");
    expect(await adapter("google_drive_download").mapResult?.(encoded, {})).toEqual({
      data: encoded,
      binary: true,
    });
  });

  it("refuses a permissions page it cannot continue", async () => {
    expect(() =>
      adapter("google_drive_list_permissions").mapResult?.(
        { permissions: [], nextPageToken: "p" },
        {},
      ),
    ).toThrow(/nextPageToken|pageToken/);
  });

  it("keeps a binary download as base64", async () => {
    // 0x00 0x01 0x02 cannot be text.
    expect(await adapter("google_drive_download").mapResult?.("AAEC", {})).toEqual({
      data: "AAEC",
      binary: true,
    });
  });

  it("keeps a non-base64 download payload as text instead of corrupting it", async () => {
    expect(await adapter("google_drive_download").mapResult?.("hello world", {})).toEqual({
      data: "hello world",
      binary: false,
    });
  });

  it("strips a data URI before decoding", async () => {
    expect(
      await adapter("google_drive_download").mapResult?.("data:text/plain;base64,aGVsbG8=", {}),
    ).toEqual({ data: "hello", binary: false });
  });

  it("maps the local mimeType onto exportMimeType and drops saveToPath", () => {
    expect(
      adapter("google_drive_export").mapArgs({
        fileId: "f1",
        mimeType: "application/pdf",
        saveToPath: "/tmp/x",
        account: "acct",
      }),
    ).toEqual({ fileId: "f1", exportMimeType: "application/pdf" });
  });

  it("keeps a binary export as base64", async () => {
    expect(
      await adapter("google_drive_export").mapResult?.("aGVsbG8=", {
        mimeType: "application/pdf",
      }),
    ).toEqual({ data: "aGVsbG8=", binary: true });
  });

  it("strips the UTF-8 byte-order mark Google adds to text exports", async () => {
    const encoded = Buffer.from(`\uFEFFhello`, "utf8").toString("base64");
    expect(
      await adapter("google_drive_export").mapResult?.(encoded, {
        mimeType: "text/plain",
      }),
    ).toEqual({ data: "hello", binary: false });
    const target = join(tmpRoot, "export", "bom.txt");
    const saved = await adapter("google_drive_export").mapResult?.(encoded, {
      mimeType: "text/plain",
      saveToPath: target,
    });
    expect(saved).toEqual({ savedTo: target });
    expect(await readFile(target, "utf8")).toBe("hello");
  });

  it("calls search_files end to end with the local list arguments", async () => {
    const result = await call("google_drive_list", {
      query: "name contains 'Report'",
      pageSize: 5,
    });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "search_files",
      args: {
        query: "name contains 'Report'",
        pageSize: 5,
        orderBy: "modifiedTime desc",
      },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toMatchObject({
      items: [{ id: "f1", name: "Report" }],
      nextPageToken: "next",
    });
  });

  it("calls list_recent_files end to end when no query is given", async () => {
    const result = await call("google_drive_list", { pageSize: 3 });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "list_recent_files",
      args: { pageSize: 3, orderBy: "modifiedTime desc" },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      items: [{ id: "r1", name: "Recent" }],
    });
  });

  it("gets metadata end to end", async () => {
    const result = await call("google_drive_get", { fileId: "f1" });
    expect(mock.calls.at(-1)?.args).toEqual({ fileId: "f1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toMatchObject({
      id: "f1",
      name: "Report",
      parents: ["p1"],
    });
  });

  it("lists permissions end to end", async () => {
    const result = await call("google_drive_list_permissions", { fileId: "f1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual([
      {
        id: "perm1",
        type: "user",
        role: "reader",
        emailAddress: "reader@example.com",
        allowFileDiscovery: false,
      },
    ]);
  });

  it("writes downloaded bytes to saveToPath", async () => {
    const target = join(tmpRoot, "downloads", "hello.txt");
    const result = await call("google_drive_download", { fileId: "f1", saveToPath: target });

    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ savedTo: target });
    expect(await readFile(target, "utf8")).toBe("hello");
  });

  it("writes exported bytes to saveToPath through download_file_content", async () => {
    const target = join(tmpRoot, "export", "report.pdf");
    const result = await call("google_drive_export", {
      fileId: "f1",
      mimeType: "application/pdf",
      saveToPath: target,
    });

    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ savedTo: target });
    expect(await readFile(target, "utf8")).toBe("hello");
    expect(mock.calls.at(-1)).toMatchObject({
      name: "download_file_content",
      args: { fileId: "f1", exportMimeType: "application/pdf" },
    });
  });

  it("decodes a text export instead of returning base64", async () => {
    const result = await call("google_drive_export", {
      fileId: "f1",
      mimeType: "text/plain",
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ data: "hello", binary: false });
  });

  it("decodes an Office export as binary, not as text", async () => {
    const target = join(tmpRoot, "export", "report.docx");
    const result = await call("google_drive_export", {
      fileId: "f1",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      saveToPath: target,
    });

    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ savedTo: target });
    expect(await readFile(target, "utf8")).toBe("hello");
  });

  it("returns exported bytes inline when saveToPath is absent", async () => {
    const result = await call("google_drive_export", {
      fileId: "f1",
      mimeType: "application/pdf",
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ data: "aGVsbG8=", binary: true });
  });

  it("propagates an upstream tool error", async () => {
    const result = await call("google_drive_get", { fileId: "missing" });
    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/file not found/);
  });
});
