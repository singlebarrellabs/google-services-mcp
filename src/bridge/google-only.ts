// Raw proxy descriptors for Google MCP tools that have no local REST-backed
// equivalent. The manifest is generated from the live unauthenticated
// `tools/list` response; this module turns it into Zod input shapes for MCP
// registration and passthrough bridge adapters.

import { z } from "zod";
import type { BridgedToolAdapter } from "./adapter.js";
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

/** The MCP input shape for one Google-only tool, including the local account arg. */
export function googleOnlyInputSchema(spec: GoogleOnlyToolSpec): Record<string, z.ZodTypeAny> {
  const shape = objectShape(spec.inputSchema);
  shape.account = z.string().optional().describe("Account nickname to use.");
  return shape;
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
        if (name !== "account") upstream[name] = value;
      }
      return upstream;
    },
  }));
}
