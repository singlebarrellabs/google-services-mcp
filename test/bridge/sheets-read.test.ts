import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { executeBridgedTool } from "../../src/bridge/adapter.js";
import { SheetsReadAdapters } from "../../src/bridge/adapters/sheets-read.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function adapter(localName: string) {
  const found = SheetsReadAdapters.find((entry) => entry.localName === localName);
  if (found === undefined) throw new Error(`no Sheets adapter named ${localName}`);
  return found;
}

const SPREADSHEET = {
  spreadsheetId: "s1",
  properties: { title: "Budget" },
  sheets: [{ properties: { sheetId: 0, title: "Sheet1" } }],
};

describe("Sheets read adapters", () => {
  let mock: MockGoogleMcp;
  let pool: BridgeClientPool;

  beforeAll(async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "get_spreadsheet",
          inputSchema: { spreadsheetId: z.string(), ranges: z.array(z.string()).optional() },
          handler: () => json({ content: SPREADSHEET }),
        },
        {
          name: "get_values",
          inputSchema: { spreadsheetId: z.string(), range: z.string() },
          handler: (args) =>
            args.range === "bad"
              ? { isError: true, content: [{ type: "text", text: "invalid range" }] }
              : json({
                  range: args.range,
                  values: [
                    ["a", "b"],
                    ["c", "d"],
                  ],
                }),
        },
      ],
    });
  });

  afterAll(async () => {
    await mock.close();
  });

  beforeEach(() => {
    mock.calls.length = 0;
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ sheets: mock.url });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
  });

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await pool.closeAll();
  });

  async function call(localName: string, args: Record<string, unknown>) {
    return executeBridgedTool(adapter(localName), args, {
      pool,
      variant: "v1",
      resolveAccountName: async (requested) => requested ?? "default",
    });
  }

  it("refuses a range on get, which upstream cannot fill with values", () => {
    expect(() =>
      adapter("google_sheets_get").mapArgs({
        spreadsheetId: "s1",
        range: "Sheet1!A1:B2",
        account: "acct",
      }),
    ).toThrow(/google_sheets_read/);
    expect(adapter("google_sheets_get").mapArgs({ spreadsheetId: "s1" })).toEqual({
      spreadsheetId: "s1",
    });
  });

  it("unwraps spreadsheet content", () => {
    expect(adapter("google_sheets_get").mapResult?.({ content: SPREADSHEET }, {})).toEqual(
      SPREADSHEET,
    );
  });

  it("transposes rows when COLUMNS is requested, keeping row positions", () => {
    expect(
      adapter("google_sheets_read").mapArgs({
        spreadsheetId: "s1",
        range: "Sheet1!A1:B2",
        majorDimension: "COLUMNS",
        account: "acct",
      }),
    ).toEqual({ spreadsheetId: "s1", range: "Sheet1!A1:B2" });
    expect(
      adapter("google_sheets_read").mapResult?.(
        {
          values: [
            ["a", "", "c"],
            ["x", "y"],
          ],
        },
        { majorDimension: "COLUMNS" },
      ),
    ).toEqual([["a", "x"], ["", "y"], ["c"]]);
    expect(
      adapter("google_sheets_read").mapResult?.(
        {
          values: [["h1", "h2", "h3"], ["a", "", "c"], ["x"]],
        },
        { majorDimension: "COLUMNS" },
      ),
    ).toEqual([["h1", "a", "x"], ["h2"], ["h3", "c"]]);
    // A shorter earlier row keeps later values on their own row; leading
    // empty cells are preserved and only trailing empties are trimmed.
    expect(
      adapter("google_sheets_read").mapResult?.(
        {
          values: [["a"], ["x", "y"], ["", "", "z"]],
        },
        { majorDimension: "COLUMNS" },
      ),
    ).toEqual([
      ["a", "x"],
      ["", "y"],
      ["", "", "z"],
    ]);
    expect(
      adapter("google_sheets_read").mapResult?.(
        { values: [["a", "b"]] },
        { majorDimension: "ROWS" },
      ),
    ).toEqual([["a", "b"]]);
  });

  it("returns rows from get_values", () => {
    expect(
      adapter("google_sheets_read").mapResult?.(
        {
          range: "Sheet1!A1:B2",
          values: [
            ["a", "b"],
            ["c", "d"],
          ],
        },
        {},
      ),
    ).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(adapter("google_sheets_read").mapResult?.([["only"]], {})).toEqual([["only"]]);
  });

  it("reads a range end to end without majorDimension", async () => {
    const result = await call("google_sheets_read", {
      spreadsheetId: "s1",
      range: "Sheet1!A1:B2",
    });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "get_values",
      args: { spreadsheetId: "s1", range: "Sheet1!A1:B2" },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("reads COLUMNS end to end by transposing the rows get_values returns", async () => {
    const result = await call("google_sheets_read", {
      spreadsheetId: "s1",
      range: "Sheet1!A1:B2",
      majorDimension: "COLUMNS",
    });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "get_values",
      args: { spreadsheetId: "s1", range: "Sheet1!A1:B2" },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual([
      ["a", "c"],
      ["b", "d"],
    ]);
  });

  it("gets spreadsheet metadata end to end", async () => {
    const result = await call("google_sheets_get", { spreadsheetId: "s1" });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "get_spreadsheet",
      args: { spreadsheetId: "s1" },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(SPREADSHEET);
  });

  it("returns the range refusal through the tool error shape", async () => {
    const result = await call("google_sheets_get", {
      spreadsheetId: "s1",
      range: "Sheet1!A1:B2",
    });
    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/google_sheets_read/);
  });

  it("propagates an upstream tool error", async () => {
    const result = await call("google_sheets_read", { spreadsheetId: "s1", range: "bad" });
    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/invalid range/);
  });
});
