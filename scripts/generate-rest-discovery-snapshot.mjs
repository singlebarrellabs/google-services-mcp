#!/usr/bin/env node
// Regenerate src/rest/discovery-snapshot.ts from Google's public discovery
// documents. Run after Google publishes new API methods or once a month so the
// offline fallback stays close to the live catalog.
//
// Usage: node scripts/generate-rest-discovery-snapshot.mjs

import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

async function withRetry(fn, attempts = 3) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      if (attempt < attempts) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000));
      }
    }
  }
  throw last;
}

const SERVICES = [
  {
    service: "gmail",
    version: "v1",
    url: "https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest",
    expectedRootUrl: "https://gmail.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "calendar",
    version: "v3",
    url: "https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest",
    expectedRootUrl: "https://www.googleapis.com/",
    expectedServicePath: "calendar/v3/",
  },
  {
    service: "drive",
    version: "v3",
    url: "https://www.googleapis.com/discovery/v1/apis/drive/v3/rest",
    expectedRootUrl: "https://www.googleapis.com/",
    expectedServicePath: "drive/v3/",
  },
  {
    service: "people",
    version: "v1",
    url: "https://www.googleapis.com/discovery/v1/apis/people/v1/rest",
    expectedRootUrl: "https://people.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "tasks",
    version: "v1",
    url: "https://www.googleapis.com/discovery/v1/apis/tasks/v1/rest",
    expectedRootUrl: "https://tasks.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "sheets",
    version: "v4",
    url: "https://www.googleapis.com/discovery/v1/apis/sheets/v4/rest",
    expectedRootUrl: "https://sheets.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "docs",
    version: "v1",
    url: "https://www.googleapis.com/discovery/v1/apis/docs/v1/rest",
    expectedRootUrl: "https://docs.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "slides",
    version: "v1",
    url: "https://www.googleapis.com/discovery/v1/apis/slides/v1/rest",
    expectedRootUrl: "https://slides.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "chat",
    version: "v1",
    url: "https://www.googleapis.com/discovery/v1/apis/chat/v1/rest",
    expectedRootUrl: "https://chat.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "youtube",
    version: "v3",
    url: "https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest",
    expectedRootUrl: "https://youtube.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "forms",
    version: "v1",
    url: "https://forms.googleapis.com/$discovery/rest?version=v1",
    expectedRootUrl: "https://forms.googleapis.com/",
    expectedServicePath: "",
  },
  {
    service: "meet",
    version: "v2",
    url: "https://meet.googleapis.com/$discovery/rest?version=v2",
    expectedRootUrl: "https://meet.googleapis.com/",
    expectedServicePath: "",
  },
];

const ALLOWED_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

function hasControlChars(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isSafeApiPath(value) {
  if (value.length === 0 || value.includes("\\") || hasControlChars(value)) {
    return false;
  }
  if (value.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(value)) return false;
  return !value.split("/").some((segment) => segment === "." || segment === "..");
}

function normalizeRef(ref) {
  if (!ref || typeof ref !== "object") return undefined;
  const out = {};
  for (const key of ["$ref", "type", "description", "required"]) {
    if (ref[key] !== undefined) out[key] = ref[key];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeParameters(parameters) {
  return Object.entries(parameters ?? {})
    .filter(
      ([name, value]) => typeof name === "string" && value !== null && typeof value === "object",
    )
    .map(([name, p]) => {
      const out = {
        name,
        location: p.location === "path" ? "path" : "query",
        type: typeof p.type === "string" ? p.type : "string",
      };
      if (typeof p.format === "string") out.format = p.format;
      if (p.required === true) out.required = true;
      if (p.repeated === true) out.repeated = true;
      if (p.default !== undefined) out.default = String(p.default);
      if (Array.isArray(p.enum)) out.enum = p.enum.map(String);
      if (typeof p.pattern === "string") out.pattern = p.pattern;
      return out;
    });
}

function normalizeMediaUpload(mediaUpload) {
  if (!mediaUpload || typeof mediaUpload !== "object") return undefined;
  const simple = mediaUpload.protocols?.simple;
  if (!simple || typeof simple !== "object") return undefined;
  const out = {};
  if (typeof simple.path === "string") out.simplePath = simple.path;
  if (Array.isArray(mediaUpload.accept)) out.accept = mediaUpload.accept.map(String);
  if (mediaUpload.maxSize !== undefined) out.maxSize = String(mediaUpload.maxSize);
  return out;
}

function collectMethods(service, resources, methods) {
  for (const resource of Object.values(resources ?? {})) {
    if (!resource || typeof resource !== "object") continue;
    for (const [name, method] of Object.entries(resource.methods ?? {})) {
      if (!method || typeof method !== "object") continue;
      const id = typeof method.id === "string" ? method.id : undefined;
      if (!id) throw new Error(`method without id: ${name}`);
      if (!id.startsWith(`${service}.`)) {
        throw new Error(`method ${id} does not belong to ${service}`);
      }
      if (typeof method.httpMethod !== "string" || typeof method.path !== "string") {
        throw new Error(`method ${id} is missing httpMethod or path`);
      }
      if (!ALLOWED_HTTP_METHODS.has(method.httpMethod)) {
        throw new Error(`method ${id} uses unsupported HTTP method ${method.httpMethod}`);
      }
      if (!isSafeApiPath(method.path)) throw new Error(`method ${id} has an unsafe path`);
      const mediaUpload = normalizeMediaUpload(method.mediaUpload);
      if (mediaUpload?.simplePath !== undefined && !isSafeApiPath(mediaUpload.simplePath)) {
        throw new Error(`method ${id} has an unsafe upload path`);
      }
      const entry = {
        id,
        httpMethod: method.httpMethod,
        path: method.path,
        parameters: normalizeParameters(method.parameters),
      };
      if (typeof method.flatPath === "string") entry.flatPath = method.flatPath;
      if (Array.isArray(method.parameterOrder)) entry.parameterOrder = method.parameterOrder;
      const request = normalizeRef(method.request);
      if (request !== undefined) entry.request = request;
      const response = normalizeRef(method.response);
      if (response !== undefined) entry.response = response;
      if (method.supportsMediaUpload === true) entry.supportsMediaUpload = true;
      if (method.supportsMediaDownload === true) entry.supportsMediaDownload = true;
      if (mediaUpload !== undefined) entry.mediaUpload = mediaUpload;
      if (Array.isArray(method.scopes)) entry.scopes = method.scopes.map(String);
      methods.push(entry);
    }
    collectMethods(service, resource.resources, methods);
  }
}

async function fetchDiscovery(url) {
  return withRetry(async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  });
}

const snapshot = {};
for (const { service, version, url, expectedRootUrl, expectedServicePath } of SERVICES) {
  const doc = await fetchDiscovery(url);
  if (doc.name !== service || doc.version !== version) {
    throw new Error(
      `${url} returned ${String(doc.name)}/${String(doc.version)}, expected ${service}/${version}`,
    );
  }
  if (typeof doc.rootUrl !== "string" || typeof doc.servicePath !== "string") {
    throw new Error(`${service} discovery document has no rootUrl/servicePath`);
  }
  if (doc.rootUrl !== expectedRootUrl || doc.servicePath !== expectedServicePath) {
    throw new Error(
      `${service} discovery document uses an unexpected endpoint: ${doc.rootUrl} ${doc.servicePath}`,
    );
  }
  const methods = [];
  collectMethods(service, doc.resources, methods);
  methods.sort((a, b) => a.id.localeCompare(b.id));
  snapshot[service] = {
    name: service,
    version,
    rootUrl: doc.rootUrl,
    servicePath: doc.servicePath,
    methods,
  };
  process.stdout.write(`${service} ${version}: ${methods.length} methods\n`);
}

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, "../src/rest/discovery-snapshot.ts");
const date = new Date().toISOString().slice(0, 10);
const compact = JSON.stringify(snapshot);
const body = `// Generated ${date} from Google's public API discovery documents by
// scripts/generate-rest-discovery-snapshot.mjs. Do not edit by hand; run the
// generator to refresh the bundled fallback catalog. The payload is stored as
// compact JSON so the checked-in file stays small and Biome does not reformat it.

import type { RestDiscoverySnapshot } from "./types.js";

export const REST_DISCOVERY_SNAPSHOT = JSON.parse(
  ${JSON.stringify(compact)}
) as RestDiscoverySnapshot;
`;
await writeFile(target, body, "utf8");
process.stdout.write(`Wrote ${target} (${compact.length} bytes of snapshot JSON)\n`);
