import { afterEach, describe, expect, it } from "vitest";
import {
  BRIDGE_DOMAINS,
  type BridgeDomain,
  getEndpointUrl,
  OVERRIDES_ENV,
} from "../../src/bridge/endpoints.js";

const HOSTS: Record<BridgeDomain, string> = {
  gmail: "gmailmcp.googleapis.com",
  drive: "drivemcp.googleapis.com",
  calendar: "calendarmcp.googleapis.com",
  chat: "chatmcp.googleapis.com",
  sheets: "sheetsmcp.googleapis.com",
  slides: "slidesmcp.googleapis.com",
  docs: "docsmcp.googleapis.com",
  tasks: "tasksmcp.googleapis.com",
  contacts: "people.googleapis.com",
  workspace: "workspacemcp.googleapis.com",
};

describe("getEndpointUrl", () => {
  afterEach(() => {
    delete process.env[OVERRIDES_ENV];
  });

  it("maps every domain to its Google host on /mcp/v1", () => {
    for (const domain of BRIDGE_DOMAINS) {
      expect(getEndpointUrl(domain, "v1")).toBe(`https://${HOSTS[domain]}/mcp/v1`);
    }
  });

  it("maps every domain except contacts to /mcp/v1self", () => {
    for (const domain of BRIDGE_DOMAINS) {
      if (domain === "contacts") continue;
      expect(getEndpointUrl(domain, "v1self")).toBe(`https://${HOSTS[domain]}/mcp/v1self`);
    }
  });

  it("refuses contacts on v1self because Google has no such endpoint", () => {
    expect(() => getEndpointUrl("contacts", "v1self")).toThrow(
      /contacts.*v1self|v1self.*contacts/i,
    );
    expect(() => getEndpointUrl("contacts", "v1self")).toThrow(/people\.googleapis\.com/);
  });

  it("prefers an explicit override over the default host", () => {
    expect(
      getEndpointUrl("gmail", "v1", {
        endpointOverrides: { gmail: "http://127.0.0.1:41234/mcp/v1" },
      }),
    ).toBe("http://127.0.0.1:41234/mcp/v1");
  });

  it("reads overrides from the environment", () => {
    process.env[OVERRIDES_ENV] = JSON.stringify({ drive: "http://127.0.0.1:41235/mcp/v1" });
    expect(getEndpointUrl("drive", "v1")).toBe("http://127.0.0.1:41235/mcp/v1");
    expect(getEndpointUrl("drive", "v1self")).toBe("http://127.0.0.1:41235/mcp/v1");
  });

  it("lets an explicit override win over the environment", () => {
    process.env[OVERRIDES_ENV] = JSON.stringify({ gmail: "http://127.0.0.1:1111/mcp/v1" });
    expect(
      getEndpointUrl("gmail", "v1", {
        endpointOverrides: { gmail: "http://127.0.0.1:2222/mcp/v1" },
      }),
    ).toBe("http://127.0.0.1:2222/mcp/v1");
  });

  it("rejects an override environment variable that is not JSON", () => {
    process.env[OVERRIDES_ENV] = "gmail=http://example.test";
    expect(() => getEndpointUrl("gmail", "v1")).toThrow(new RegExp(OVERRIDES_ENV));
    expect(() => getEndpointUrl("gmail", "v1")).toThrow(/JSON/);
  });

  it("rejects an override naming an unknown domain", () => {
    process.env[OVERRIDES_ENV] = JSON.stringify({ youtubemcp: "http://127.0.0.1:1/mcp/v1" });
    expect(() => getEndpointUrl("gmail", "v1")).toThrow(/youtubemcp/);
    expect(() => getEndpointUrl("gmail", "v1")).toThrow(/gmail/);
  });

  it("rejects an override whose value is not a string", () => {
    process.env[OVERRIDES_ENV] = JSON.stringify({ gmail: 42 });
    expect(() => getEndpointUrl("gmail", "v1")).toThrow(/gmail/);
  });
});
