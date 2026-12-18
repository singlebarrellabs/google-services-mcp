import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeAll, describe, expect, it } from "vitest";
import { backendFor, type ToolBackend } from "../src/backend.js";
import { registerAllBridgeAdapters } from "../src/bridge/adapters/index.js";
import {
  getBridgedAdapter,
  listBridgedToolNames,
  registerBridgeAdapter,
  resetBridgeRegistry,
} from "../src/bridge/registry.js";
import { registerTools } from "../src/tools/index.js";

/** Records registrations without running a handler or opening a transport. */
class RecordingServer {
  readonly names: string[] = [];
  readonly handlers = new Map<string, unknown>();

  registerTool(name: string, _definition: unknown, handler: unknown): undefined {
    this.names.push(name);
    this.handlers.set(name, handler);
    return undefined;
  }
}

function restToolNames(): string[] {
  const server = new RecordingServer();
  registerTools(server as unknown as McpServer, { mode: "rest" });
  return server.names;
}

beforeAll(() => {
  resetBridgeRegistry();
  registerAllBridgeAdapters();
});

describe("backendFor", () => {
  const names = restToolNames();

  it("keeps every tool on REST in rest mode", () => {
    for (const name of names) {
      expect(backendFor(name, "rest", "v1self"), name).toBe("rest");
    }
  });

  it("routes unheld exact and additive adapters to Google MCP in auto mode", () => {
    const adapted = new Set(listBridgedToolNames());
    for (const name of names) {
      const adapter = getBridgedAdapter(name);
      const expected: ToolBackend =
        adapted.has(name) &&
        adapter?.parity !== "partial" &&
        adapter?.holdFromAuto !== true &&
        !name.startsWith("google_contacts_")
          ? "google-mcp"
          : "rest";
      expect(backendFor(name, "auto", "v1self"), name).toBe(expected);
    }
  });

  it("routes an audited shape-additive write in auto and holds an unaudited one", () => {
    const sheets = getBridgedAdapter("google_sheets_batch_update");
    expect(sheets?.parity).toBe("additive");
    expect(sheets?.holdFromAuto).toBeUndefined();
    expect(backendFor("google_sheets_batch_update", "auto", "v1")).toBe("google-mcp");
    // Docs batch omits keys REST returns; it stays on REST in auto.
    expect(backendFor("google_docs_batch_update", "auto", "v1")).toBe("rest");
    expect(backendFor("google_docs_batch_update", "google-mcp", "v1")).toBe("google-mcp");
  });

  it("routes exactly the adapters that pass their audit today", () => {
    const routed = names.filter((name) => backendFor(name, "auto", "v1self") === "google-mcp");
    expect(routed.sort()).toEqual([
      "google_docs_delete_range",
      "google_docs_insert_inline_image",
      "google_docs_insert_table",
      "google_docs_insert_text",
      "google_docs_replace_text",
      "google_drive_create_folder",
      "google_drive_download",
      "google_drive_get",
      "google_drive_list_permissions",
      "google_gmail_labels_create",
      "google_gmail_labels_update",
      "google_sheets_add_sheet",
      "google_sheets_batch_update",
      "google_sheets_insert_rows",
      "google_sheets_rename_sheet",
      "google_sheets_set_named_range",
      "google_slides_add_slide",
      "google_slides_create_image",
      "google_slides_create_textbox",
      "google_slides_delete_slide",
      "google_slides_duplicate_slide",
      "google_slides_move_slide",
      "google_slides_replace_text",
      "google_tasks_create_list",
      "google_tasks_update_list",
    ]);
  });

  it("keeps audited Sheets deletes on REST in auto because they ask for approval", () => {
    for (const [name, parity] of [
      ["google_sheets_delete_sheet", "exact"],
      ["google_sheets_delete_rows", "additive"],
    ] as const) {
      const adapter = getBridgedAdapter(name);
      expect(adapter?.parity, name).toBe(parity);
      expect(adapter?.holdFromAuto, name).toBe(true);
      expect(backendFor(name, "auto", "v1self"), name).toBe("rest");
      expect(backendFor(name, "google-mcp", "v1self"), name).toBe("google-mcp");
    }
  });

  it("keeps audited exact reads held from auto when upstream can ask for elicitation", () => {
    for (const name of [
      "google_docs_get",
      "google_docs_read",
      "google_drive_export",
      "google_sheets_read",
      "google_slides_get",
      "google_slides_get_page",
    ]) {
      const adapter = getBridgedAdapter(name);
      expect(adapter?.parity, name).toBe("exact");
      expect(adapter?.holdFromAuto, name).toBe(true);
      expect(backendFor(name, "auto", "v1self"), name).toBe("rest");
      expect(backendFor(name, "google-mcp", "v1self"), name).toBe("google-mcp");
    }
  });

  it("holds a shape-additive adapter from auto when the audit hold is set", () => {
    registerBridgeAdapter({
      localName: "google_drive_held_probe",
      domain: "drive",
      googleTool: "audit_probe",
      readOnly: false,
      parity: "additive",
      holdFromAuto: true,
      mapArgs: () => ({}),
    });
    try {
      expect(backendFor("google_drive_held_probe", "auto", "v1")).toBe("rest");
      expect(backendFor("google_drive_held_probe", "google-mcp", "v1")).toBe("google-mcp");
    } finally {
      resetBridgeRegistry();
      registerAllBridgeAdapters();
    }
  });

  it("keeps a partial adapter on REST in auto mode but bridges it in google-mcp mode", () => {
    expect(backendFor("google_contacts_search", "auto", "v1")).toBe("rest");
    expect(backendFor("google_contacts_search", "google-mcp", "v1")).toBe("google-mcp");
    expect(backendFor("google_gmail_get", "auto", "v1self")).toBe("rest");
    expect(backendFor("google_gmail_get", "google-mcp", "v1self")).toBe("google-mcp");
  });

  it("omits a v1-only adapter from v1self but bridges it on v1", () => {
    expect(backendFor("google_tasks_delete", "google-mcp", "v1")).toBe("google-mcp");
    expect(backendFor("google_tasks_delete", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_tasks_delete", "auto", "v1self")).toBe("rest");
    expect(backendFor("google_gmail_send", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_gmail_send", "google-mcp", "v1")).toBe("google-mcp");
    // Gated but present on both variants.
    expect(backendFor("google_gmail_filters_create", "google-mcp", "v1self")).toBe("google-mcp");
  });

  it("keeps the Calendar writes on REST in auto mode", () => {
    for (const name of [
      "google_calendar_create_event",
      "google_calendar_update_event",
      "google_calendar_delete_event",
      "google_calendar_respond",
    ]) {
      expect(backendFor(name, "auto", "v1"), name).toBe("rest");
      expect(backendFor(name, "auto", "v1self"), name).toBe("rest");
    }
    expect(backendFor("google_calendar_delete_event", "google-mcp", "v1")).toBe("google-mcp");
    expect(backendFor("google_calendar_delete_event", "google-mcp", "v1self")).toBe("absent");
  });

  it("leaves nothing absent in auto mode", () => {
    for (const name of names) {
      expect(backendFor(name, "auto", "v1self"), name).not.toBe("absent");
    }
  });

  it("keeps the strict surface absent without an adapter", () => {
    expect(backendFor("google_gmail_send", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_calendar_list_events", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_gmail_labels_list", "google-mcp", "v1self")).toBe("google-mcp");
    expect(backendFor("google_account_status", "google-mcp", "v1self")).toBe("rest");
  });

  it("marks the reads Google answers differently as REST in auto mode", () => {
    for (const name of [
      "google_gmail_list",
      "google_calendar_list_events",
      "google_calendar_free_busy",
      "google_contacts_get",
      "google_contacts_list",
    ]) {
      expect(backendFor(name, "auto", "v1self"), name).toBe("rest");
    }
  });
});

describe("registration", () => {
  it("registers all 134 tools in auto mode", () => {
    const auto = new RecordingServer();
    registerTools(auto as unknown as McpServer, { mode: "auto" });
    expect(auto.names).toHaveLength(134);
  });
});
