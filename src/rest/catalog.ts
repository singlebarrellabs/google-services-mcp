// Dynamic REST catalog backed by Google API discovery documents.
//
// Discovery metadata is public and needs no account. A live copy is cached per
// service under `<dataDir>/discovery/`; when the cache is absent/expired and
// the network fetch fails, the bundled snapshot keeps lookup working.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getDataDir } from "../auth/config.js";
import { REST_DISCOVERY_SNAPSHOT } from "./discovery-snapshot.js";
import {
  isRestServiceName,
  REST_SERVICE_NAMES,
  REST_SERVICES,
  type RestServiceName,
  serviceFromMethodId,
} from "./services.js";
import type {
  RestMethod,
  RestParameter,
  RestSchemaRef,
  RestServiceCatalog,
  RestSnapshotService,
} from "./types.js";

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const CACHE_VERSION = 1;

export type RestCatalogSource = "network" | "cache" | "snapshot";

export interface LoadedRestCatalog {
  catalog: RestServiceCatalog;
  source: RestCatalogSource;
  fetchedAt?: number;
  warning?: string;
}

export interface LoadRestCatalogOptions {
  refresh?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
  dataDir?: string;
  ttlMs?: number;
}

interface CacheRecord {
  version: number;
  fetchedAt: number;
  catalog: RestServiceCatalog;
}

interface MemoryEntry {
  loaded: LoadedRestCatalog;
  expiresAt: number;
}

const memory = new Map<RestServiceName, MemoryEntry>();

/** Test-only: forget live catalogs loaded during the current process. */
export function resetRestCatalogCache(): void {
  memory.clear();
}

function configuredTtlMs(): number {
  const raw = Number(process.env.GOOGLE_MCP_DISCOVERY_TTL_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_TTL_MS;
}

function catalogFromSnapshot(service: RestServiceName): RestServiceCatalog {
  const definition = REST_SERVICES[service];
  const snapshot: RestSnapshotService | undefined = REST_DISCOVERY_SNAPSHOT[service];
  if (snapshot === undefined) {
    throw new Error(`No bundled discovery snapshot for service "${service}".`);
  }
  return {
    name: service,
    version: snapshot.version,
    rootUrl: snapshot.rootUrl,
    servicePath: snapshot.servicePath,
    discoveryUrl: definition.discoveryUrl,
    methods: snapshot.methods,
  };
}

function normalizeParameters(raw: unknown): RestParameter[] {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  const parameters: RestParameter[] = [];
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) continue;
    const p = value as Record<string, unknown>;
    const parameter: RestParameter = {
      name,
      location: p.location === "path" ? "path" : "query",
      type: typeof p.type === "string" ? p.type : "string",
    };
    if (typeof p.format === "string") parameter.format = p.format;
    if (typeof p.description === "string") parameter.description = p.description;
    if (p.required === true) parameter.required = true;
    if (p.repeated === true) parameter.repeated = true;
    if (p.default !== undefined) parameter.default = String(p.default);
    if (Array.isArray(p.enum)) parameter.enum = p.enum.map(String);
    if (typeof p.pattern === "string") parameter.pattern = p.pattern;
    parameters.push(parameter);
  }
  return parameters;
}

function normalizeRef(raw: unknown): RestSchemaRef | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const ref: RestSchemaRef = {};
  if (typeof r.$ref === "string") ref.$ref = r.$ref;
  if (typeof r.type === "string") ref.type = r.type;
  if (typeof r.description === "string") ref.description = r.description;
  if (r.required === true) ref.required = true;
  return Object.keys(ref).length > 0 ? ref : undefined;
}

function normalizeMediaUpload(raw: unknown): RestMethod["mediaUpload"] {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const media = raw as Record<string, unknown>;
  const protocols =
    media.protocols !== null &&
    typeof media.protocols === "object" &&
    !Array.isArray(media.protocols)
      ? (media.protocols as Record<string, unknown>)
      : {};
  const simple =
    protocols.simple !== null &&
    typeof protocols.simple === "object" &&
    !Array.isArray(protocols.simple)
      ? (protocols.simple as Record<string, unknown>)
      : undefined;
  const out: NonNullable<RestMethod["mediaUpload"]> = {};
  if (typeof simple?.path === "string") out.simplePath = simple.path;
  if (Array.isArray(media.accept)) out.accept = media.accept.map(String);
  if (media.maxSize !== undefined) out.maxSize = String(media.maxSize);
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeMethod(raw: unknown): RestMethod | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== "string" || typeof m.httpMethod !== "string" || typeof m.path !== "string") {
    return undefined;
  }
  const method: RestMethod = {
    id: m.id,
    httpMethod: m.httpMethod,
    path: m.path,
    parameters: normalizeParameters(m.parameters),
  };
  if (typeof m.flatPath === "string") method.flatPath = m.flatPath;
  if (typeof m.description === "string") method.description = m.description;
  if (Array.isArray(m.parameterOrder)) method.parameterOrder = m.parameterOrder.map(String);
  const request = normalizeRef(m.request);
  if (request !== undefined) method.request = request;
  const response = normalizeRef(m.response);
  if (response !== undefined) method.response = response;
  if (m.supportsMediaUpload === true) method.supportsMediaUpload = true;
  if (m.supportsMediaDownload === true) method.supportsMediaDownload = true;
  const mediaUpload = normalizeMediaUpload(m.mediaUpload);
  if (mediaUpload !== undefined) method.mediaUpload = mediaUpload;
  if (Array.isArray(m.scopes)) method.scopes = m.scopes.map(String);
  return method;
}

function collectMethods(resources: unknown, methods: RestMethod[]): void {
  if (resources === null || typeof resources !== "object" || Array.isArray(resources)) return;
  for (const resource of Object.values(resources as Record<string, unknown>)) {
    if (resource === null || typeof resource !== "object" || Array.isArray(resource)) continue;
    const r = resource as Record<string, unknown>;
    if (r.methods !== null && typeof r.methods === "object" && !Array.isArray(r.methods)) {
      for (const raw of Object.values(r.methods as Record<string, unknown>)) {
        const method = normalizeMethod(raw);
        if (method !== undefined) methods.push(method);
      }
    }
    collectMethods(r.resources, methods);
  }
}

export function normalizeDiscoveryDocument(
  service: RestServiceName,
  doc: unknown,
): RestServiceCatalog {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error("Google discovery document is not an object.");
  }
  const body = doc as Record<string, unknown>;
  if (body.name !== service) {
    throw new Error(
      `Google discovery document names "${String(body.name)}", expected "${service}".`,
    );
  }
  if (typeof body.rootUrl !== "string" || typeof body.servicePath !== "string") {
    throw new Error("Google discovery document has no rootUrl or servicePath.");
  }
  const methods: RestMethod[] = [];
  collectMethods(body.resources, methods);
  if (methods.length === 0) {
    throw new Error("Google discovery document lists no methods.");
  }
  methods.sort((a, b) => compareText(a.id, b.id));
  return {
    name: service,
    version: typeof body.version === "string" ? body.version : REST_SERVICES[service].version,
    rootUrl: body.rootUrl,
    servicePath: body.servicePath,
    discoveryUrl: REST_SERVICES[service].discoveryUrl,
    methods,
  };
}

function cachePath(service: RestServiceName, dataDir: string): string {
  return join(dataDir, "discovery", `${service}.json`);
}

async function readCacheFile(
  service: RestServiceName,
  dataDir: string,
): Promise<CacheRecord | undefined> {
  try {
    const raw = JSON.parse(
      await readFile(cachePath(service, dataDir), "utf8"),
    ) as Partial<CacheRecord>;
    if (raw.version !== CACHE_VERSION || typeof raw.fetchedAt !== "number") return undefined;
    if (raw.catalog === undefined || raw.catalog.name !== service) return undefined;
    if (!Array.isArray(raw.catalog.methods) || raw.catalog.methods.length === 0) return undefined;
    if (typeof raw.catalog.rootUrl !== "string" || typeof raw.catalog.servicePath !== "string") {
      return undefined;
    }
    return raw as CacheRecord;
  } catch {
    return undefined;
  }
}

async function writeCacheFile(
  service: RestServiceName,
  dataDir: string,
  record: CacheRecord,
): Promise<void> {
  const target = cachePath(service, dataDir);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
  await rename(temporary, target);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Load one service's discovery catalog. Checks memory, then the disk cache,
 * then Google's discovery endpoint, falling back to stale cache or the
 * bundled snapshot if the network fails.
 */
export async function loadRestCatalog(
  service: RestServiceName,
  options: LoadRestCatalogOptions = {},
): Promise<LoadedRestCatalog> {
  const now = options.now?.() ?? Date.now();
  const ttl = options.ttlMs ?? configuredTtlMs();
  const dataDir = options.dataDir ?? getDataDir();
  const refresh = options.refresh === true;

  if (!refresh) {
    const hit = memory.get(service);
    if (hit !== undefined && hit.expiresAt > now) return hit.loaded;
  }

  let cached: CacheRecord | undefined;
  try {
    cached = await readCacheFile(service, dataDir);
  } catch {
    cached = undefined;
  }
  if (!refresh && cached !== undefined && now - cached.fetchedAt < ttl) {
    const loaded: LoadedRestCatalog = {
      catalog: cached.catalog,
      source: "cache",
      fetchedAt: cached.fetchedAt,
    };
    memory.set(service, { loaded, expiresAt: cached.fetchedAt + ttl });
    return loaded;
  }

  let fetchError: unknown;
  try {
    const fetchImpl = options.fetchImpl ?? fetch;
    const response = await fetchImpl(REST_SERVICES[service].discoveryUrl, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const catalog = normalizeDiscoveryDocument(service, await response.json());
    const fetchedAt = now;
    try {
      await writeCacheFile(service, dataDir, { version: CACHE_VERSION, fetchedAt, catalog });
    } catch {
      // A read-only data directory must not block an otherwise good lookup.
    }
    const loaded: LoadedRestCatalog = { catalog, source: "network", fetchedAt };
    memory.set(service, { loaded, expiresAt: fetchedAt + ttl });
    return loaded;
  } catch (error) {
    fetchError = error;
  }

  if (cached !== undefined) {
    const loaded: LoadedRestCatalog = {
      catalog: cached.catalog,
      source: "cache",
      fetchedAt: cached.fetchedAt,
      warning: `Could not refresh Google discovery metadata (${describeError(fetchError)}); using the cached copy.`,
    };
    memory.set(service, { loaded, expiresAt: now + Math.min(ttl, 5 * 60 * 1000) });
    return loaded;
  }

  const catalog = catalogFromSnapshot(service);
  const loaded: LoadedRestCatalog = {
    catalog,
    source: "snapshot",
    warning: `Could not reach Google discovery metadata (${describeError(fetchError)}); using the bundled snapshot.`,
  };
  memory.set(service, { loaded, expiresAt: now + ttl });
  return loaded;
}

export function resolveRestService(raw: string): RestServiceName {
  if (isRestServiceName(raw)) return raw;
  throw new Error(
    `Unknown REST service "${raw}". Valid services: ${REST_SERVICE_NAMES.join(", ")}.`,
  );
}

export function findRestMethod(catalog: RestServiceCatalog, methodId: string): RestMethod {
  const method = catalog.methods.find((entry) => entry.id === methodId);
  if (method !== undefined) return method;
  throw new Error(
    `Unknown method "${methodId}" for service "${catalog.name}". Use google_rest_methods with service "${catalog.name}" to list its methods.`,
  );
}

export interface RestMethodSummary {
  service: RestServiceName;
  id: string;
  httpMethod: string;
  path: string;
  description?: string;
}

export interface RestMethodExample {
  service: RestServiceName;
  method: string;
}

export interface RestMethodsInput {
  service?: string;
  method?: string;
  query?: string;
  refresh?: boolean;
  limit?: number;
  offset?: number;
}

export interface RestMethodsResult {
  service?: RestServiceName;
  source?: RestCatalogSource;
  warning?: string;
  services?: Array<{ service: RestServiceName; version: string; label: string }>;
  method?: RestMethod;
  methods?: RestMethodSummary[];
  total?: number;
  offset?: number;
  limit?: number;
  hasMore?: boolean;
  hint?: string;
  examples?: RestMethodExample[];
}

function methodSummary(service: RestServiceName, method: RestMethod): RestMethodSummary {
  const summary: RestMethodSummary = {
    service,
    id: method.id,
    httpMethod: method.httpMethod,
    path: method.path,
  };
  if (method.description !== undefined) summary.description = method.description;
  return summary;
}

function matchesQuery(method: RestMethod, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;
  const haystack = [method.id, method.path, method.flatPath, method.description]
    .filter((part): part is string => typeof part === "string")
    .join(" ")
    .toLowerCase();
  return needle
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .every((word) => haystack.includes(word));
}

function clampLimit(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) return 50;
  return Math.min(200, Math.max(1, Math.trunc(raw)));
}

function clampOffset(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.trunc(raw));
}

/** Tool handler for `google_rest_methods`: list services, search, or describe one method. */
export async function lookupRestMethods(
  input: RestMethodsInput,
  options: LoadRestCatalogOptions = {},
): Promise<RestMethodsResult> {
  const serviceText = input.service?.trim() || undefined;
  const methodText = input.method?.trim() || undefined;
  const query = input.query?.trim() || undefined;
  const loadOptions: LoadRestCatalogOptions = { ...options };
  if (input.refresh === true) loadOptions.refresh = true;

  if (methodText !== undefined) {
    const derived = serviceFromMethodId(methodText);
    const service = serviceText !== undefined ? resolveRestService(serviceText) : derived;
    if (service === undefined) {
      throw new Error(
        `Cannot infer service from method "${methodText}". Pass service (${REST_SERVICE_NAMES.join(", ")}).`,
      );
    }
    if (serviceText !== undefined && derived !== undefined && derived !== service) {
      throw new Error(`Method "${methodText}" belongs to service "${derived}", not "${service}".`);
    }
    const loaded = await loadRestCatalog(service, loadOptions);
    const method = findRestMethod(loaded.catalog, methodText);
    return {
      service,
      source: loaded.source,
      ...(loaded.warning !== undefined ? { warning: loaded.warning } : {}),
      method,
      hint: `Call google_rest_call with method "${method.id}" and params built from the parameters list (path and query parameters share one params object). Prefer an existing named google_* tool when one covers the operation.`,
    };
  }

  if (serviceText === undefined && query === undefined) {
    return {
      services: REST_SERVICE_NAMES.map((name) => ({
        service: name,
        version: REST_SERVICES[name].version,
        label: REST_SERVICES[name].label,
      })),
      examples: [
        { service: "youtube", method: "youtube.captions.download" },
        { service: "drive", method: "drive.files.get" },
      ],
      hint: "Pass service, query, or method to inspect methods. Each service has a cached Google discovery catalog and a bundled fallback.",
    };
  }

  const services: RestServiceName[] =
    serviceText !== undefined ? [resolveRestService(serviceText)] : [...REST_SERVICE_NAMES];
  const loaded = await Promise.all(
    services.map(async (service) => ({
      service,
      loaded: await loadRestCatalog(service, loadOptions),
    })),
  );

  const limit = clampLimit(input.limit);
  const offset = clampOffset(input.offset);
  const allMethods = loaded.flatMap(({ service, loaded: catalog }) =>
    catalog.catalog.methods
      .filter((method) => (query === undefined ? true : matchesQuery(method, query)))
      .map((method) => methodSummary(service, method)),
  );
  allMethods.sort(compareSummaries);
  const page = allMethods.slice(offset, offset + limit);
  const warnings = loaded
    .map(({ service, loaded: catalog }) =>
      catalog.warning === undefined ? undefined : `${service}: ${catalog.warning}`,
    )
    .filter((warning): warning is string => warning !== undefined);
  const single = loaded.length === 1 ? loaded[0] : undefined;
  return {
    ...(single !== undefined && serviceText !== undefined ? { service: single.service } : {}),
    ...(single !== undefined ? { source: single.loaded.source } : {}),
    ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
    methods: page,
    total: allMethods.length,
    offset,
    limit,
    hasMore: offset + page.length < allMethods.length,
  };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareSummaries(a: RestMethodSummary, b: RestMethodSummary): number {
  return compareText(a.service, b.service) || compareText(a.id, b.id);
}
