import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeAll, describe, expect, it } from "vitest";
import { backendFor, type ToolBackend } from "../src/backend.js";
import { registerAllBridgeAdapters } from "../src/bridge/adapters/index.js";
import { getBridgedAdapter, resetBridgeRegistry } from "../src/bridge/registry.js";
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

  it("keeps every REST tool on REST in rest mode", () => {
    for (const name of names) {
      expect(backendFor(name, "rest", "v1self"), name).toBe("rest");
    }
    expect(backendFor("google_chat_list_messages", "rest", "v1")).toBe("absent");
  });

  it("routes every REST-overlap adapter to Google MCP in auto mode by default", () => {
    for (const name of names) {
      const adapter = getBridgedAdapter(name);
      const expected: ToolBackend = adapter === undefined ? "rest" : "google-mcp";
      expect(backendFor(name, "auto", "v1"), name).toBe(expected);
    }
    const optIn = { gmailRestWrites: true };
    expect(backendFor("google_gmail_trash", "auto", "v1", optIn)).toBe("rest");
    expect(backendFor("google_gmail_untrash", "auto", "v1", optIn)).toBe("rest");
    expect(backendFor("google_gmail_modify", "auto", "v1", optIn)).toBe("rest");
    expect(backendFor("google_gmail_trash", "auto", "v1self", optIn)).toBe("rest");
    for (const name of ["google_gmail_trash", "google_gmail_untrash", "google_gmail_modify"]) {
      expect(backendFor(name, "auto", "v1"), name).toBe("google-mcp");
      expect(backendFor(name, "auto", "v1", { gmailRestWrites: false }), name).toBe("google-mcp");
    }
    expect(backendFor("google_gmail_get", "auto", "v1")).toBe("google-mcp");
    expect(backendFor("google_docs_batch_update", "auto", "v1")).toBe("google-mcp");
    expect(backendFor("google_sheets_delete_sheet", "auto", "v1")).toBe("google-mcp");
    expect(backendFor("google_contacts_search", "auto", "v1")).toBe("google-mcp");
    expect(backendFor("google_calendar_list_events", "auto", "v1")).toBe("google-mcp");
  });

  it("keeps parity labels on the existing adapters", () => {
    const sheets = getBridgedAdapter("google_sheets_batch_update");
    expect(sheets?.parity).toBe("additive");
    expect(getBridgedAdapter("google_docs_batch_update")?.parity).toBe("partial");
    expect(getBridgedAdapter("google_sheets_delete_sheet")?.parity).toBe("exact");
    expect(getBridgedAdapter("google_calendar_list_events")?.parity).toBe("partial");
  });

  it("routes previously held adapters to Google MCP in auto mode", () => {
    for (const name of [
      "google_docs_get",
      "google_docs_read",
      "google_sheets_read",
      "google_slides_get",
      "google_slides_get_page",
      "google_drive_export",
      "google_sheets_delete_sheet",
      "google_sheets_delete_rows",
    ]) {
      expect(backendFor(name, "auto", "v1"), name).toBe("google-mcp");
    }
  });

  it("routes Google-only proxies to Google MCP in auto and strict modes", () => {
    for (const name of [
      "google_chat_list_messages",
      "google_gmail_forward",
      "google_drive_add_comment_reply",
      "google_calendar_search_events",
      "google_sheets_insert_dimension",
      "google_tasks_move_task",
      "google_slides_read_slide_page_thumbnail",
      "google_contacts_search_directory_people",
      "google_workspace_search_corpus",
    ]) {
      expect(backendFor(name, "auto", "v1"), name).toBe("google-mcp");
      expect(backendFor(name, "google-mcp", "v1"), name).toBe("google-mcp");
      expect(backendFor(name, "rest", "v1"), name).toBe("absent");
    }
  });

  it("serves Google-only proxies on v1 but drops v1-only ones on v1self", () => {
    expect(backendFor("google_chat_list_messages", "google-mcp", "v1self")).toBe("google-mcp");
    expect(backendFor("google_chat_send_message", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_gmail_forward", "auto", "v1self")).toBe("absent");
    expect(backendFor("google_chat_send_message", "auto", "v1self")).toBe("absent");
    expect(backendFor("google_contacts_search_directory_people", "auto", "v1self")).toBe("absent");
  });

  it("falls back to REST on v1self for REST-backed tools whose upstream is v1-only", () => {
    expect(backendFor("google_tasks_delete", "auto", "v1self")).toBe("rest");
    expect(backendFor("google_gmail_send", "auto", "v1self")).toBe("rest");
    expect(backendFor("google_contacts_search", "auto", "v1self")).toBe("rest");
    expect(backendFor("google_tasks_delete", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_gmail_send", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_contacts_search", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_gmail_filters_create", "google-mcp", "v1self")).toBe("google-mcp");
  });

  it("keeps adapterless tools on REST in auto mode", () => {
    for (const name of [
      "google_gmail_list",
      "google_gmail_delete",
      "google_calendar_free_busy",
      "google_contacts_get",
      "google_contacts_list",
      "google_forms_get",
      "google_youtube_search",
    ]) {
      expect(getBridgedAdapter(name), name).toBeUndefined();
      expect(backendFor(name, "auto", "v1"), name).toBe("rest");
    }
  });

  it("keeps the strict surface absent without an adapter", () => {
    expect(backendFor("google_gmail_send", "google-mcp", "v1self")).toBe("absent");
    expect(backendFor("google_gmail_delete", "google-mcp", "v1")).toBe("absent");
    expect(backendFor("google_gmail_labels_list", "google-mcp", "v1self")).toBe("google-mcp");
    expect(backendFor("google_account_status", "google-mcp", "v1self")).toBe("rest");
  });

  it("keeps all REST tools present in auto on v1self", () => {
    for (const name of names) {
      expect(backendFor(name, "auto", "v1self"), name).not.toBe("absent");
    }
  });
});

describe("registration", () => {
  it("registers the 184-tool union in auto mode by default", () => {
    const auto = new RecordingServer();
    registerTools(auto as unknown as McpServer, { mode: "auto" });
    expect(auto.names).toHaveLength(184);
    expect(auto.names).toContain("google_rest_methods");
    expect(auto.names).toContain("google_rest_call");
  });

  it("registers 169 tools in auto v1self and 105 in strict v1self", () => {
    const autoSelf = new RecordingServer();
    registerTools(autoSelf as unknown as McpServer, { mode: "auto", mcpVariant: "v1self" });
    expect(autoSelf.names).toHaveLength(169);

    const strictSelf = new RecordingServer();
    registerTools(strictSelf as unknown as McpServer, {
      mode: "google-mcp",
      mcpVariant: "v1self",
    });
    expect(strictSelf.names).toHaveLength(105);
  });

  it("registers 127 tools in strict v1 (122 adapters plus account tools)", () => {
    const strict = new RecordingServer();
    registerTools(strict as unknown as McpServer, { mode: "google-mcp", mcpVariant: "v1" });
    expect(strict.names).toHaveLength(127);
  });
});
