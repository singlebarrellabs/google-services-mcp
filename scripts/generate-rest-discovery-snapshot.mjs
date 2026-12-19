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
  ["gmail", "v1", "https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest"],
  ["calendar", "v3", "https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest"],
  ["drive", "v3", "https://www.googleapis.com/discovery/v1/apis/drive/v3/rest"],
  ["people", "v1", "https://www.googleapis.com/discovery/v1/apis/people/v1/rest"],
  ["tasks", "v1", "https://www.googleapis.com/discovery/v1/apis/tasks/v1/rest"],
  ["sheets", "v4", "https://www.googleapis.com/discovery/v1/apis/sheets/v4/rest"],
  ["docs", "v1", "https://www.googleapis.com/discovery/v1/apis/docs/v1/rest"],
  ["slides", "v1", "https://www.googleapis.com/discovery/v1/apis/slides/v1/rest"],
  ["chat", "v1", "https://www.googleapis.com/discovery/v1/apis/chat/v1/rest"],
  ["youtube", "v3", "https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest"],
  ["forms", "v1", "https://forms.googleapis.com/$discovery/rest?version=v1"],
  ["meet", "v2", "https://meet.googleapis.com/$discovery/rest?version=v2"],
];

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

function collectMethods(resources, methods) {
  for (const resource of Object.values(resources ?? {})) {
    if (!resource || typeof resource !== "object") continue;
    for (const [name, method] of Object.entries(resource.methods ?? {})) {
      if (!method || typeof method !== "object") continue;
      const id = typeof method.id === "string" ? method.id : undefined;
      if (!id) throw new Error(`method without id: ${name}`);
      if (typeof method.httpMethod !== "string" || typeof method.path !== "string") {
        throw new Error(`method ${id} is missing httpMethod or path`);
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
      const mediaUpload = normalizeMediaUpload(method.mediaUpload);
      if (mediaUpload !== undefined) entry.mediaUpload = mediaUpload;
      methods.push(entry);
    }
    collectMethods(resource.resources, methods);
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
for (const [service, version, url] of SERVICES) {
  const doc = await fetchDiscovery(url);
  if (doc.name !== service || doc.version !== version) {
    throw new Error(
      `${url} returned ${String(doc.name)}/${String(doc.version)}, expected ${service}/${version}`,
    );
  }
  if (typeof doc.rootUrl !== "string" || typeof doc.servicePath !== "string") {
    throw new Error(`${service} discovery document has no rootUrl/servicePath`);
  }
  const methods = [];
  collectMethods(doc.resources, methods);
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
