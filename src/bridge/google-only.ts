// Raw proxy descriptors for Google MCP tools that have no local REST-backed
// equivalent. The manifest is generated from the live unauthenticated
// `tools/list` response; this module turns it into Zod input shapes for MCP
// registration and passthrough bridge adapters.

import { z } from "zod";
import type { BridgedToolAdapter } from "./adapter.js";
import {
  isRecognizedTasksId,
  mcpIdToRest,
  restIdToMcpIfEncoded,
  UNRECOGNIZED_TASK_ID_WARNING,
} from "./adapters/tasks-ids.js";
import type { BridgeDomain } from "./endpoints.js";
import { GOOGLE_ONLY_TOOLS } from "./google-only-tools.js";

export { GOOGLE_ONLY_TOOLS };

export interface GoogleJsonSchema {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
  description?: string;
  enum?: Array<string | number | boolean>;
  nullable?: boolean;
  items?: GoogleJsonSchema;
  properties?: Record<string, GoogleJsonSchema>;
  required?: string[];
}

export interface GoogleOnlyToolSpec {
  localName: string;
  domain: BridgeDomain;
  googleTool: string;
  v1Only: boolean;
  readOnly: boolean;
  title: string;
  description: string;
  inputSchema: GoogleJsonSchema;
}

function enumSchema(values: Array<string | number | boolean>): z.ZodTypeAny {
  if (values.length === 1) return z.literal(values[0] as string | number | boolean);
  const literals = values.map((value) => z.literal(value));
  return z.union(literals as unknown as [z.ZodTypeAny, ...z.ZodTypeAny[]]);
}

function objectShape(spec: GoogleJsonSchema): Record<string, z.ZodTypeAny> {
  const required = new Set(spec.required ?? []);
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [name, property] of Object.entries(spec.properties ?? {})) {
    const field = schemaToZod(property);
    shape[name] = required.has(name) ? field : field.optional();
  }
  return shape;
}

function schemaToZod(spec: GoogleJsonSchema): z.ZodTypeAny {
  let schema: z.ZodTypeAny;

  if (spec.enum !== undefined && spec.enum.length > 0) {
    schema = enumSchema(spec.enum);
  } else if (spec.type === "string") {
    schema = z.string();
  } else if (spec.type === "number") {
    schema = z.number();
  } else if (spec.type === "integer") {
    schema = z.number().int();
  } else if (spec.type === "boolean") {
    schema = z.boolean();
  } else if (spec.type === "array") {
    schema = z.array(spec.items === undefined ? z.unknown() : schemaToZod(spec.items));
  } else if (spec.type === "object") {
    const properties = spec.properties ?? {};
    schema =
      Object.keys(properties).length === 0
        ? z.record(z.string(), z.unknown())
        : z.object(objectShape(spec));
  } else {
    schema = z.unknown();
  }

  if (spec.nullable === true) schema = schema.nullable();
  if (spec.description !== undefined) schema = schema.describe(spec.description);
  return schema;
}

/**
 * Correct known defects in the upstream JSON schema before converting it to
 * Zod. Google's live `update_formulas` schema declares `formulas` items as
 * objects even though the tool description and the Sheets API take strings.
 */
function normalizeInputSchema(spec: GoogleOnlyToolSpec): GoogleJsonSchema {
  if (spec.localName !== "google_sheets_update_formulas") return spec.inputSchema;
  const properties = { ...spec.inputSchema.properties };
  const formulas = properties.formulas;
  if (formulas !== undefined) {
    properties.formulas = {
      ...formulas,
      items: { type: "array", items: { type: "string", nullable: true } },
    };
  }
  return { ...spec.inputSchema, properties };
}

/** The MCP input shape for one Google-only tool, including the local account arg. */
export function googleOnlyInputSchema(spec: GoogleOnlyToolSpec): Record<string, z.ZodTypeAny> {
  const shape = objectShape(normalizeInputSchema(spec));
  shape.account = z.string().optional().describe("Account nickname to use.");
  return shape;
}

/** Task-proxy fields that carry a task or list id across the REST/MCP boundary. */
const TASKS_PROXY_ID_ARGS = new Set(["taskId", "precedingTaskId", "destinationTaskListId"]);

function mapTasksProxyArg(name: string, value: unknown): unknown {
  if (!TASKS_PROXY_ID_ARGS.has(name) || typeof value !== "string") return value;
  if (name === "destinationTaskListId" && (value === "@default" || value === "~default")) {
    return "~default";
  }
  return restIdToMcpIfEncoded(value);
}

function normalizeTasksProxyRecord(record: Record<string, unknown>): {
  out: Record<string, unknown>;
  unrecognized: boolean;
} {
  const out: Record<string, unknown> = { ...record };
  let unrecognized = false;
  const convert = (field: string, sentinel?: string): void => {
    const value = out[field];
    if (typeof value !== "string") return;
    if (sentinel !== undefined && value === sentinel) return;
    if (!isRecognizedTasksId(value)) unrecognized = true;
    out[field] = mcpIdToRest(value);
  };
  convert("id");
  convert("taskListId", "~default");
  convert("parent");
  convert("parentTaskId");
  return { out, unrecognized };
}

function normalizeTasksProxyResult(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  const nested = record.task;
  if (nested !== null && typeof nested === "object" && !Array.isArray(nested)) {
    const inner = normalizeTasksProxyRecord(nested as Record<string, unknown>);
    const out: Record<string, unknown> = { ...record, task: inner.out };
    if (inner.unrecognized) out.warning = UNRECOGNIZED_TASK_ID_WARNING;
    return out;
  }
  const { out, unrecognized } = normalizeTasksProxyRecord(record);
  if (unrecognized) out.warning = UNRECOGNIZED_TASK_ID_WARNING;
  return out;
}

/** One passthrough adapter per Google-only tool. */
export function googleOnlyAdapters(): BridgedToolAdapter[] {
  return GOOGLE_ONLY_TOOLS.map((spec) => ({
    localName: spec.localName,
    domain: spec.domain,
    googleTool: spec.googleTool,
    readOnly: spec.readOnly,
    ...(spec.v1Only ? { v1Only: true } : {}),
    googleOnly: true,
    mapArgs: (args) => {
      const upstream: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(args)) {
        if (name === "account") continue;
        upstream[name] = spec.domain === "tasks" ? mapTasksProxyArg(name, value) : value;
      }
      return upstream;
    },
    ...(spec.domain === "tasks"
      ? { mapResult: (raw: unknown) => normalizeTasksProxyResult(raw) }
      : {}),
  }));
}
