import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MCP_VARIANT,
  DEFAULT_MODE,
  parseMcpVariant,
  parseMode,
  parseServeArgs,
  VALID_MCP_VARIANTS,
  VALID_MODES,
} from "../src/mode.js";
import { createServer } from "../src/server.js";

describe("mode constants", () => {
  it("defaults to auto mode", () => {
    expect(DEFAULT_MODE).toBe("auto");
    expect([...VALID_MODES]).toEqual(["rest", "auto", "google-mcp"]);
  });

  it("defaults Google MCP modes to the full v1 surface", () => {
    expect(DEFAULT_MCP_VARIANT).toBe("v1");
    expect([...VALID_MCP_VARIANTS]).toEqual(["v1", "v1self"]);
  });
});

describe("parseMode", () => {
  it("accepts both modes", () => {
    expect(parseMode("rest")).toBe("rest");
    expect(parseMode("auto")).toBe("auto");
    expect(parseMode("google-mcp")).toBe("google-mcp");
  });

  it("trims whitespace and ignores case", () => {
    expect(parseMode("  REST  ")).toBe("rest");
    expect(parseMode("Google-MCP")).toBe("google-mcp");
  });

  it("names the bad value and lists valid modes", () => {
    expect(() => parseMode("yaml")).toThrow("Unknown mode: yaml");
    expect(() => parseMode("yaml")).toThrow("Valid modes: rest, auto, google-mcp");
  });
});

describe("parseMcpVariant", () => {
  it("accepts both variants", () => {
    expect(parseMcpVariant("v1")).toBe("v1");
    expect(parseMcpVariant("v1self")).toBe("v1self");
  });

  it("trims whitespace and ignores case", () => {
    expect(parseMcpVariant(" V1 ")).toBe("v1");
    expect(parseMcpVariant("V1SELF")).toBe("v1self");
  });

  it("names the bad value and lists valid variants", () => {
    expect(() => parseMcpVariant("v2")).toThrow("Unknown MCP variant: v2");
    expect(() => parseMcpVariant("v2")).toThrow("Valid MCP variants: v1, v1self");
  });
});

describe("parseServeArgs", () => {
  it("defaults to auto with every service and the v1 variant", () => {
    expect(parseServeArgs([])).toEqual({
      services: undefined,
      mode: "auto",
      mcpVariant: "v1",
    });
  });

  it("parses --services", () => {
    const options = parseServeArgs(["--services", "gmail,calendar"]);
    expect([...(options.services ?? [])]).toEqual(["gmail", "calendar"]);
    expect(options.mode).toBe("auto");
  });

  it("applies the v1 default when google-mcp omits --mcp-variant", () => {
    const options = parseServeArgs(["--mode", "google-mcp"]);
    expect(options.mode).toBe("google-mcp");
    expect(options.mcpVariant).toBe("v1");
  });

  it("applies the v1 default in auto mode", () => {
    const options = parseServeArgs(["--mode", "auto"]);
    expect(options.mode).toBe("auto");
    expect(options.mcpVariant).toBe("v1");
  });

  it("parses --mode and --services in any order", () => {
    for (const args of [
      ["--mode", "google-mcp", "--services", "gmail,calendar"],
      ["--services", "gmail,calendar", "--mode", "google-mcp"],
    ]) {
      const options = parseServeArgs(args);
      expect(options.mode).toBe("google-mcp");
      expect([...(options.services ?? [])]).toEqual(["gmail", "calendar"]);
      expect(options.mcpVariant).toBe("v1");
    }
  });

  it("honours an explicit variant", () => {
    expect(parseServeArgs(["--mode", "google-mcp", "--mcp-variant", "v1"]).mcpVariant).toBe("v1");
    expect(parseServeArgs(["--mode", "auto", "--mcp-variant", "v1"]).mcpVariant).toBe("v1");
  });

  it("parses flags in any order and ignores case", () => {
    const options = parseServeArgs([
      "--mcp-variant",
      " V1SELF ",
      "--services",
      "Gmail",
      "--mode",
      " GOOGLE-MCP ",
    ]);
    expect(options.mode).toBe("google-mcp");
    expect(options.mcpVariant).toBe("v1self");
    expect([...(options.services ?? [])]).toEqual(["gmail"]);
  });

  it("applies --mcp-variant under the auto default", () => {
    expect(parseServeArgs(["--mcp-variant", "v1self"]).mcpVariant).toBe("v1self");
  });

  it("rejects --mcp-variant in REST mode and explains its scope", () => {
    expect(() => parseServeArgs(["--mode", "rest", "--mcp-variant", "v1"])).toThrow(
      /only applies to --mode auto or --mode google-mcp/,
    );
  });

  it("rejects unknown serve options", () => {
    expect(() => parseServeArgs(["--frobnicate"])).toThrow("Unknown serve option: --frobnicate");
    expect(() => parseServeArgs(["--frobnicate"])).toThrow(
      "Valid options: --services, --mode, --mcp-variant",
    );
  });

  it("rejects a flag without a value", () => {
    expect(() => parseServeArgs(["--services"])).toThrow("--services needs a value");
    expect(() => parseServeArgs(["--mode"])).toThrow("--mode needs a value");
    expect(() => parseServeArgs(["--mcp-variant"])).toThrow("--mcp-variant needs a value");
  });

  it("treats a following flag as a missing value", () => {
    expect(() => parseServeArgs(["--services", "--mode", "rest"])).toThrow(
      "--services needs a value",
    );
  });

  it("lists valid choices when a value is unknown", () => {
    expect(() => parseServeArgs(["--mode", "rest2"])).toThrow(
      "Valid modes: rest, auto, google-mcp",
    );
    expect(() => parseServeArgs(["--mode", "google-mcp", "--mcp-variant", "v2"])).toThrow(
      "Valid MCP variants: v1, v1self",
    );
  });
});

describe("serve defaults", () => {
  async function toolNames(options?: Parameters<typeof createServer>[0]): Promise<string[]> {
    const server = createServer(options);
    const client = new Client({ name: "mode-test", version: "0.0.1" });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      return tools.map((tool) => tool.name);
    } finally {
      await client.close();
      await server.close();
    }
  }

  it("registers all 184 tools when no flags are given", async () => {
    const defaults = await toolNames(parseServeArgs([]));
    expect(defaults).toHaveLength(184);
  });

  it("registers the same tools for an omitted mode as for an explicit auto mode", async () => {
    const defaults = await toolNames(parseServeArgs([]));
    const auto = await toolNames(parseServeArgs(["--mode", "auto"]));
    expect(auto).toEqual(defaults);
  });

  it("registers the 136 REST tools for an explicit rest mode", async () => {
    const names = await toolNames(parseServeArgs(["--mode", "rest"]));
    expect(names).toHaveLength(136);
  });

  it("still applies --services without a mode", async () => {
    const names = await toolNames(parseServeArgs(["--services", "gmail"]));
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((name) => name.startsWith("google_gmail_"))).toBe(true);
  });
});
