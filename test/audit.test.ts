import { afterEach, describe, expect, it, vi } from "vitest";
import { auditEndpoints, formatAudit, mappedToolNames } from "../src/audit.js";
import { getEndpointUrl } from "../src/bridge/endpoints.js";
import { dispatchCommand } from "../src/cli.js";

const GMAIL_V1 = getEndpointUrl("gmail", "v1");
const GMAIL_SELF = getEndpointUrl("gmail", "v1self");

function jsonResponse(tools: string[]): Response {
  return new Response(JSON.stringify({ result: { tools: tools.map((name) => ({ name })) } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function readOnlyResponse(tools: string[], reads: string[]): Response {
  return new Response(
    JSON.stringify({
      result: {
        tools: tools.map((name) => ({
          name,
          annotations: { readOnlyHint: reads.includes(name) },
        })),
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function fetcher(routes: Record<string, Response | string[]>): typeof fetch {
  return (async (url: string) => {
    const route = routes[url];
    if (route === undefined) return new Response("not found", { status: 404 });
    if (Array.isArray(route)) return jsonResponse(route);
    return route;
  }) as typeof fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mappedToolNames", () => {
  it("collects the static upstream names per domain", () => {
    const names = mappedToolNames("gmail");
    expect(names).toContain("list_labels");
    expect(names).toContain("get_thread");
    expect(names).not.toContain("list_recent_files");
  });

  it("resolves an adapter whose upstream tool depends on the arguments", () => {
    const names = mappedToolNames("drive");
    expect(names).toContain("search_files");
    expect(names).toContain("list_recent_files");
  });

  it("leaves a v1-only tool out of the v1self mapping", () => {
    expect(mappedToolNames("tasks", "v1")).toContain("delete_task");
    expect(mappedToolNames("tasks", "v1self")).not.toContain("delete_task");
  });

  it("keeps a gated tool that v1self serves, against a fixed oracle", () => {
    // Hard-coded from the measured /mcp/v1self surface, not derived from the
    // registry, so a wrong v1Only mark cannot make this pass.
    const self = mappedToolNames("gmail", "v1self");
    const v1 = mappedToolNames("gmail", "v1");
    expect(v1).toContain("send_message");
    expect(v1).toContain("reply");
    expect(self).not.toContain("send_message");
    expect(self).not.toContain("reply");
    expect(self).toContain("create_filter");
  });
});

describe("auditEndpoints", () => {
  it("reports new and missing tools per endpoint", async () => {
    // Literal oracle, not mappedToolNames: the fixtures must not be able to
    // agree with a broken mapping.
    const v1Upstream = [
      "create_draft",
      "get_draft",
      "list_drafts",
      "send_message",
      "update_draft",
      "create_filter",
      "list_filters",
      "get_message",
      "create_label",
      "list_labels",
      "update_label",
      "update_message_labels",
      "reply",
      "get_thread",
      "search_threads",
      "trash_message",
      "untrash_message",
      "list_labels_v2",
    ];
    const selfUpstream = [
      "create_draft",
      "get_draft",
      "list_drafts",
      "update_draft",
      "create_filter",
      "list_filters",
      "get_message",
      "create_label",
      "list_labels",
      "update_label",
      "update_message_labels",
      "get_thread",
      "search_threads",
      "trash_message",
      "untrash_message",
      "list_labels_v2",
      "extra",
    ];
    const report = await auditEndpoints({
      domains: ["gmail"],
      fetchImpl: (async (url: string) =>
        url === GMAIL_V1
          ? readOnlyResponse(v1Upstream, v1Upstream)
          : readOnlyResponse(selfUpstream, selfUpstream)) as typeof fetch,
    });

    const v1 = report.endpoints.find((entry) => entry.variant === "v1");
    expect(v1?.addedReads).toEqual(["list_labels_v2"]);
    expect(v1?.missing).toEqual([]);

    const self = report.endpoints.find((entry) => entry.variant === "v1self");
    expect(self?.addedReads).toEqual(["list_labels_v2", "extra"]);
  });

  it("reports an adapter name that upstream no longer serves", async () => {
    const report = await auditEndpoints({
      domains: ["gmail"],
      fetchImpl: fetcher({ [GMAIL_V1]: ["list_labels"], [GMAIL_SELF]: ["list_labels"] }),
    });
    const v1 = report.endpoints.find((entry) => entry.variant === "v1");
    expect(v1?.missing).toEqual(
      expect.arrayContaining(["search_threads", "get_message", "get_thread"]),
    );
    expect(v1?.addedReads).toEqual([]);
  });

  it("marks an endpoint unreadable instead of failing the whole audit", async () => {
    const report = await auditEndpoints({
      domains: ["gmail"],
      fetchImpl: fetcher({}),
    });
    expect(report.endpoints).toHaveLength(2);
    expect(report.endpoints.every((entry) => entry.upstream === null)).toBe(true);
    expect(report.endpoints[0]?.error).toMatch(/HTTP 404/);
  });
});

describe("formatAudit", () => {
  it("separates new reads from new writes and names the next step", async () => {
    const mapped = [...mappedToolNames("gmail")];
    const v1 = [...mapped, "brand_new", "write_new"];
    const report = await auditEndpoints({
      domains: ["gmail"],
      fetchImpl: (async (url: string) =>
        url === GMAIL_V1
          ? readOnlyResponse(v1, [...mapped, "brand_new"])
          : readOnlyResponse(mapped, mapped)) as typeof fetch,
    });
    const text = formatAudit(report);
    expect(text).toContain("1 new read(s)");
    expect(text).toContain("brand_new");
    expect(text).toContain("1 new write(s)");
    expect(text).toContain("add an adapter");
  });

  it("uses exit code 1 when an adapter name went missing", async () => {
    vi.stubGlobal("fetch", fetcher({ [GMAIL_V1]: ["list_labels"], [GMAIL_SELF]: ["list_labels"] }));
    const result = await dispatchCommand(["audit"]);
    // Other domains answer 404, which is reported but not a missing tool.
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("missing");
  });
});
