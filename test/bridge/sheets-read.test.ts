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

  it("maps the local range to the upstream ranges array", () => {
    expect(
      adapter("google_sheets_get").mapArgs({
        spreadsheetId: "s1",
        range: "Sheet1!A1:B2",
        account: "acct",
      }),
    ).toEqual({ spreadsheetId: "s1", ranges: ["Sheet1!A1:B2"] });
    expect(adapter("google_sheets_get").mapArgs({ spreadsheetId: "s1" })).toEqual({
      spreadsheetId: "s1",
    });
  });

  it("unwraps spreadsheet content", () => {
    expect(adapter("google_sheets_get").mapResult?.({ content: SPREADSHEET }, {})).toEqual(
      SPREADSHEET,
    );
  });

  it("drops majorDimension, which upstream get_values does not accept", () => {
    expect(
      adapter("google_sheets_read").mapArgs({
        spreadsheetId: "s1",
        range: "Sheet1!A1:B2",
        majorDimension: "COLUMNS",
        account: "acct",
      }),
    ).toEqual({ spreadsheetId: "s1", range: "Sheet1!A1:B2" });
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

  it("reads a range end to end and omits majorDimension", async () => {
    const result = await call("google_sheets_read", {
      spreadsheetId: "s1",
      range: "Sheet1!A1:B2",
      majorDimension: "COLUMNS",
    });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "get_values",
      args: { spreadsheetId: "s1", range: "Sheet1!A1:B2" },
    });
    expect(mock.calls.at(-1)?.args).not.toHaveProperty("majorDimension");
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("gets spreadsheet metadata end to end with ranges", async () => {
    const result = await call("google_sheets_get", {
      spreadsheetId: "s1",
      range: "Sheet1!A1:B2",
    });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "get_spreadsheet",
      args: { spreadsheetId: "s1", ranges: ["Sheet1!A1:B2"] },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(SPREADSHEET);
  });

  it("propagates an upstream tool error", async () => {
    const result = await call("google_sheets_read", { spreadsheetId: "s1", range: "bad" });
    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/invalid range/);
  });
});
