import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findRestMethod,
  loadRestCatalog,
  lookupRestMethods,
  normalizeDiscoveryDocument,
  resetRestCatalogCache,
  resolveRestService,
} from "../../src/rest/catalog.js";
import { REST_DISCOVERY_SNAPSHOT } from "../../src/rest/discovery-snapshot.js";
import {
  REST_SERVICE_NAMES,
  REST_SERVICES,
  type RestServiceName,
} from "../../src/rest/services.js";
import type { RestServiceCatalog } from "../../src/rest/types.js";

function liveGmailDoc(description = "Watch the mailbox"): Record<string, unknown> {
  return {
    name: "gmail",
    version: "v1",
    rootUrl: "https://gmail.googleapis.com/",
    servicePath: "",
    resources: {
      users: {
        methods: {
          watch: {
            id: "gmail.users.watch",
            httpMethod: "POST",
            path: "gmail/v1/users/{userId}/watch",
            description,
            parameters: {
              userId: { location: "path", type: "string", required: true, description: "User id" },
            },
            request: { $ref: "WatchRequest" },
            response: { $ref: "WatchResponse" },
            scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
          },
        },
      },
    },
  };
}

function fetchStub(doc: unknown, status = 200) {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(JSON.stringify(doc), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function failingFetch() {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    calls.push(String(input));
    throw new Error("offline");
  }) as unknown as typeof fetch;
  return { impl, calls };
}

interface CacheFile {
  version: number;
  fetchedAt: number;
  catalog: RestServiceCatalog;
}

let dataDir: string;

beforeEach(async () => {
  resetRestCatalogCache();
  dataDir = await mkdtemp(join(tmpdir(), "rest-catalog-"));
});

afterEach(async () => {
  resetRestCatalogCache();
  await rm(dataDir, { recursive: true, force: true });
});

describe("discovery snapshot", () => {
  it("bundles every supported service with the expected live method counts", () => {
    const expected: Record<RestServiceName, number> = {
      gmail: 79,
      calendar: 38,
      drive: 64,
      people: 24,
      tasks: 14,
      sheets: 17,
      docs: 3,
      slides: 5,
      chat: 64,
      youtube: 83,
      forms: 10,
      meet: 24,
    };
    expect([...REST_SERVICE_NAMES].sort()).toEqual(Object.keys(expected).sort());
    let total = 0;
    for (const service of REST_SERVICE_NAMES) {
      const snapshot = REST_DISCOVERY_SNAPSHOT[service];
      expect(snapshot.name, service).toBe(service);
      expect(snapshot.version, service).toBe(REST_SERVICES[service].version);
      expect(snapshot.methods, service).toHaveLength(expected[service]);
      expect(new Set(snapshot.methods.map((method) => method.id)).size, service).toBe(
        snapshot.methods.length,
      );
      for (const method of snapshot.methods) {
        expect(method.id.startsWith(`${service}.`), method.id).toBe(true);
        expect(method.httpMethod.length, method.id).toBeGreaterThan(0);
        expect(method.path.length, method.id).toBeGreaterThan(0);
        expect(Array.isArray(method.parameters), method.id).toBe(true);
      }
      total += snapshot.methods.length;
    }
    expect(total).toBe(425);
  });

  it("includes methods the named tools do not wrap, with upload and download metadata", () => {
    const youtube = REST_DISCOVERY_SNAPSHOT.youtube;
    const download = youtube.methods.find((method) => method.id === "youtube.captions.download");
    expect(download).toMatchObject({
      httpMethod: "GET",
      path: "youtube/v3/captions/{id}",
      supportsMediaDownload: true,
    });
    expect(download?.parameters.find((parameter) => parameter.name === "id")).toMatchObject({
      location: "path",
      required: true,
    });

    const insert = youtube.methods.find((method) => method.id === "youtube.captions.insert");
    expect(insert?.supportsMediaUpload).toBe(true);
    expect(insert?.mediaUpload?.simplePath).toBe("/upload/youtube/v3/captions");
    expect(insert?.request).toEqual({ $ref: "Caption" });

    expect(REST_DISCOVERY_SNAPSHOT.chat.methods.map((method) => method.id)).toContain(
      "chat.spaces.list",
    );
    expect(REST_DISCOVERY_SNAPSHOT.meet.methods.map((method) => method.id)).toContain(
      "meet.spaces.get",
    );
    expect(REST_DISCOVERY_SNAPSHOT.gmail.methods.map((method) => method.id)).toContain(
      "gmail.users.messages.send",
    );
    expect(REST_DISCOVERY_SNAPSHOT.drive.methods.map((method) => method.id)).toContain(
      "drive.files.create",
    );
    expect(download?.scopes?.length).toBeGreaterThan(0);

    const parameters = REST_SERVICE_NAMES.flatMap((service) =>
      REST_DISCOVERY_SNAPSHOT[service].methods.flatMap((method) => method.parameters),
    );
    expect(parameters.some((parameter) => parameter.pattern !== undefined)).toBe(true);
    expect(parameters.some((parameter) => parameter.default !== undefined)).toBe(true);
  });
});

describe("normalizeDiscoveryDocument", () => {
  it("normalizes nested resources, parameters, refs, media, scopes and sorts methods", () => {
    const doc = {
      name: "gmail",
      version: "v1",
      rootUrl: "https://gmail.googleapis.com/",
      servicePath: "",
      resources: {
        users: {
          methods: {
            watch: {
              id: "gmail.users.watch",
              httpMethod: "POST",
              path: "gmail/v1/users/{userId}/watch",
              flatPath: "gmail/v1/users/{userId}/watch",
              description: "Watch mailbox",
              parameterOrder: ["userId"],
              parameters: {
                userId: {
                  location: "path",
                  type: "string",
                  required: true,
                  description: "User id",
                },
                labelIds: {
                  location: "query",
                  type: "string",
                  repeated: true,
                  enum: ["INBOX", "SPAM"],
                },
              },
              request: { $ref: "WatchRequest", required: true },
              response: { $ref: "WatchResponse" },
              supportsMediaUpload: true,
              supportsMediaDownload: true,
              mediaUpload: {
                protocols: { simple: { path: "/upload/gmail/v1/users/{userId}/watch" } },
                accept: ["message/*"],
                maxSize: "1000",
              },
              scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
            },
          },
          resources: {
            messages: {
              methods: {
                list: {
                  id: "gmail.users.messages.list",
                  httpMethod: "GET",
                  path: "gmail/v1/users/{userId}/messages",
                  parameters: {},
                },
                broken: { id: "gmail.users.messages.broken" },
              },
            },
          },
        },
      },
    };

    const catalog = normalizeDiscoveryDocument("gmail", doc);
    expect(catalog).toMatchObject({
      name: "gmail",
      version: "v1",
      rootUrl: "https://gmail.googleapis.com/",
      servicePath: "",
      discoveryUrl: REST_SERVICES.gmail.discoveryUrl,
    });
    expect(catalog.methods.map((method) => method.id)).toEqual([
      "gmail.users.messages.list",
      "gmail.users.watch",
    ]);
    const watch = catalog.methods[1];
    expect(watch).toMatchObject({
      id: "gmail.users.watch",
      httpMethod: "POST",
      path: "gmail/v1/users/{userId}/watch",
      flatPath: "gmail/v1/users/{userId}/watch",
      description: "Watch mailbox",
      parameterOrder: ["userId"],
      request: { $ref: "WatchRequest", required: true },
      response: { $ref: "WatchResponse" },
      supportsMediaUpload: true,
      supportsMediaDownload: true,
      mediaUpload: {
        simplePath: "/upload/gmail/v1/users/{userId}/watch",
        accept: ["message/*"],
        maxSize: "1000",
      },
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    });
    expect(watch?.parameters).toEqual([
      {
        name: "userId",
        location: "path",
        type: "string",
        required: true,
        description: "User id",
      },
      {
        name: "labelIds",
        location: "query",
        type: "string",
        repeated: true,
        enum: ["INBOX", "SPAM"],
      },
    ]);
  });

  it("rejects malformed discovery documents", () => {
    expect(() => normalizeDiscoveryDocument("gmail", null)).toThrow(/not an object/);
    expect(() =>
      normalizeDiscoveryDocument("gmail", {
        name: "calendar",
        rootUrl: "https://www.googleapis.com/",
        servicePath: "",
        resources: {},
      }),
    ).toThrow(/names "calendar", expected "gmail"/);
    expect(() => normalizeDiscoveryDocument("gmail", { name: "gmail", resources: {} })).toThrow(
      /no rootUrl or servicePath/,
    );
    expect(() =>
      normalizeDiscoveryDocument("gmail", {
        name: "gmail",
        rootUrl: "https://gmail.googleapis.com/",
        servicePath: "",
        resources: {},
      }),
    ).toThrow(/lists no methods/);
  });

  it("rejects discovery documents with foreign endpoints, verbs, ids, or paths", () => {
    const base = liveGmailDoc();
    expect(() =>
      normalizeDiscoveryDocument("gmail", { ...base, rootUrl: "https://evil.example/" }),
    ).toThrow(/unexpected endpoint/);
    expect(() => normalizeDiscoveryDocument("gmail", { ...base, version: "v2" })).toThrow(
      /version "v2" does not match/,
    );

    const withMethod = (method: Record<string, unknown>) => ({
      ...base,
      resources: { users: { methods: { watch: { ...method } } } },
    });
    expect(() =>
      normalizeDiscoveryDocument(
        "gmail",
        withMethod({
          id: "gmail.users.watch",
          httpMethod: "TRACE",
          path: "gmail/v1/users/{userId}/watch",
        }),
      ),
    ).toThrow(/unsupported HTTP method "TRACE"/);
    expect(() =>
      normalizeDiscoveryDocument(
        "gmail",
        withMethod({
          id: "calendar.events.delete",
          httpMethod: "POST",
          path: "gmail/v1/users/{userId}/watch",
        }),
      ),
    ).toThrow(/does not belong to service "gmail"/);
    expect(() =>
      normalizeDiscoveryDocument(
        "gmail",
        withMethod({
          id: "gmail.users.watch",
          httpMethod: "POST",
          path: "//evil.example/path",
        }),
      ),
    ).toThrow(/unsafe path/);
  });
});

describe("loadRestCatalog", () => {
  it("fetches discovery metadata and writes a private cache file", async () => {
    const { impl, calls } = fetchStub(liveGmailDoc());
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: impl,
      now: () => 1_000_000,
    });

    expect(calls).toEqual([REST_SERVICES.gmail.discoveryUrl]);
    expect(loaded.source).toBe("network");
    expect(loaded.fetchedAt).toBe(1_000_000);
    expect(loaded.warning).toBeUndefined();
    expect(loaded.catalog.methods.map((method) => method.id)).toEqual(["gmail.users.watch"]);
    expect(loaded.catalog.methods[0]?.description).toBe("Watch the mailbox");

    const cacheFile = join(dataDir, "discovery", "gmail.json");
    const record = JSON.parse(await readFile(cacheFile, "utf8")) as CacheFile;
    expect(record.version).toBe(1);
    expect(record.fetchedAt).toBe(1_000_000);
    expect(record.catalog.name).toBe("gmail");
    expect(record.catalog.methods.map((method) => method.id)).toEqual(["gmail.users.watch"]);
    expect((await stat(cacheFile)).mode & 0o777).toBe(0o600);
  });

  it("serves a fresh disk cache without touching the network", async () => {
    const first = fetchStub(liveGmailDoc());
    await loadRestCatalog("gmail", { dataDir, fetchImpl: first.impl, now: () => 1_000 });

    resetRestCatalogCache();
    const second = failingFetch();
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: second.impl,
      now: () => 2_000,
    });

    expect(loaded.source).toBe("cache");
    expect(loaded.fetchedAt).toBe(1_000);
    expect(loaded.warning).toBeUndefined();
    expect(loaded.catalog.methods.map((method) => method.id)).toEqual(["gmail.users.watch"]);
    expect(second.calls).toEqual([]);
  });

  it("refreshes an expired cache and updates the cache file", async () => {
    const first = fetchStub(liveGmailDoc("old"));
    await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: first.impl,
      now: () => 1_000,
      ttlMs: 1_000,
    });

    resetRestCatalogCache();
    const second = fetchStub(liveGmailDoc("new"));
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: second.impl,
      now: () => 10_000,
      ttlMs: 1_000,
    });

    expect(second.calls).toEqual([REST_SERVICES.gmail.discoveryUrl]);
    expect(loaded.source).toBe("network");
    expect(loaded.fetchedAt).toBe(10_000);
    expect(loaded.catalog.methods[0]?.description).toBe("new");
    const record = JSON.parse(
      await readFile(join(dataDir, "discovery", "gmail.json"), "utf8"),
    ) as CacheFile;
    expect(record.fetchedAt).toBe(10_000);
    expect(record.catalog.methods[0]?.description).toBe("new");
  });

  it("uses the in-memory catalog for repeated calls and bypasses it with refresh", async () => {
    const stub = fetchStub(liveGmailDoc());
    await loadRestCatalog("gmail", { dataDir, fetchImpl: stub.impl, now: () => 1_000 });
    await loadRestCatalog("gmail", { dataDir, fetchImpl: stub.impl, now: () => 2_000 });
    expect(stub.calls).toHaveLength(1);

    const refreshed = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: stub.impl,
      now: () => 3_000,
      refresh: true,
    });
    expect(stub.calls).toHaveLength(2);
    expect(refreshed.source).toBe("network");
  });

  it("falls back to stale cache when the network refresh fails", async () => {
    const first = fetchStub(liveGmailDoc("cached"));
    await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: first.impl,
      now: () => 1_000,
      ttlMs: 1_000,
    });

    resetRestCatalogCache();
    const offline = failingFetch();
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: offline.impl,
      now: () => 50_000,
      ttlMs: 1_000,
    });

    expect(offline.calls).toEqual([REST_SERVICES.gmail.discoveryUrl]);
    expect(loaded.source).toBe("cache");
    expect(loaded.fetchedAt).toBe(1_000);
    expect(loaded.catalog.methods[0]?.description).toBe("cached");
    expect(loaded.warning).toBe(
      "Could not refresh Google discovery metadata (offline); using the cached copy.",
    );
  });

  it("falls back to fresh cache when a forced refresh fails", async () => {
    const first = fetchStub(liveGmailDoc("cached"));
    await loadRestCatalog("gmail", { dataDir, fetchImpl: first.impl, now: () => 1_000 });

    resetRestCatalogCache();
    const offline = failingFetch();
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: offline.impl,
      now: () => 2_000,
      refresh: true,
    });

    expect(offline.calls).toEqual([REST_SERVICES.gmail.discoveryUrl]);
    expect(loaded.source).toBe("cache");
    expect(loaded.warning).toContain("Could not refresh Google discovery metadata (offline)");
  });

  it("uses the bundled snapshot when there is no cache and the network is down", async () => {
    const offline = failingFetch();
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: offline.impl,
      now: () => 5_000,
    });

    expect(loaded.source).toBe("snapshot");
    expect(loaded.warning).toBe(
      "Could not reach Google discovery metadata (offline); using the bundled snapshot.",
    );
    expect(loaded.catalog.rootUrl).toBe("https://gmail.googleapis.com/");
    expect(loaded.catalog.discoveryUrl).toBe(REST_SERVICES.gmail.discoveryUrl);
    expect(loaded.catalog.methods.map((method) => method.id)).toContain(
      "gmail.users.messages.list",
    );

    // The snapshot fallback is cached in memory for the TTL.
    const again = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: offline.impl,
      now: () => 6_000,
    });
    expect(again.source).toBe("snapshot");
    expect(offline.calls).toHaveLength(1);
  });

  it("uses the bundled snapshot when discovery answers with an HTTP error", async () => {
    const stub = fetchStub({}, 500);
    const loaded = await loadRestCatalog("gmail", { dataDir, fetchImpl: stub.impl });
    expect(loaded.source).toBe("snapshot");
    expect(loaded.warning).toContain("HTTP 500");
  });

  it("uses the bundled snapshot when discovery returns an unexpected document", async () => {
    const stub = fetchStub({ name: "calendar", rootUrl: "https://x/", servicePath: "" });
    const loaded = await loadRestCatalog("gmail", { dataDir, fetchImpl: stub.impl });
    expect(loaded.source).toBe("snapshot");
    expect(loaded.warning).toContain('names "calendar", expected "gmail"');

    const foreign = fetchStub({ ...liveGmailDoc(), rootUrl: "https://evil.example/" });
    resetRestCatalogCache();
    const loadedForeign = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: foreign.impl,
      refresh: true,
    });
    expect(loadedForeign.source).toBe("snapshot");
    expect(loadedForeign.warning).toContain("unexpected endpoint");
  });

  it("ignores a corrupt cache file and fetches fresh metadata", async () => {
    await mkdir(join(dataDir, "discovery"), { recursive: true });
    await writeFile(join(dataDir, "discovery", "gmail.json"), "{not json", "utf8");
    const stub = fetchStub(liveGmailDoc());
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: stub.impl,
      now: () => 1_000,
    });
    expect(loaded.source).toBe("network");
    expect(stub.calls).toHaveLength(1);
  });

  it("still returns network metadata when the cache directory cannot be written", async () => {
    const blocker = join(dataDir, "not-a-directory");
    await writeFile(blocker, "file", "utf8");
    const stub = fetchStub(liveGmailDoc());
    const loaded = await loadRestCatalog("gmail", {
      dataDir: blocker,
      fetchImpl: stub.impl,
    });
    expect(loaded.source).toBe("network");
  });

  it("ignores a cached catalog with a foreign endpoint or invalid method", async () => {
    await mkdir(join(dataDir, "discovery"), { recursive: true });
    const validMethod = {
      id: "gmail.users.watch",
      httpMethod: "POST",
      path: "gmail/v1/users/{userId}/watch",
      parameters: [],
    };
    const writeCache = async (catalog: Record<string, unknown>, fetchedAt = 1_000) => {
      await writeFile(
        join(dataDir, "discovery", "gmail.json"),
        JSON.stringify({ version: 1, fetchedAt, catalog }),
        "utf8",
      );
    };
    const baseCatalog = {
      name: "gmail",
      version: "v1",
      rootUrl: "https://gmail.googleapis.com/",
      servicePath: "",
      discoveryUrl: REST_SERVICES.gmail.discoveryUrl,
      methods: [validMethod],
    };

    await writeCache({ ...baseCatalog, rootUrl: "https://evil.example/" });
    resetRestCatalogCache();
    const foreign = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: failingFetch().impl,
      now: () => 2_000,
    });
    expect(foreign.source).toBe("snapshot");

    await writeCache({
      ...baseCatalog,
      methods: [{ ...validMethod, httpMethod: "TRACE" }],
    });
    resetRestCatalogCache();
    const badVerb = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: failingFetch().impl,
      now: () => 2_000,
    });
    expect(badVerb.source).toBe("snapshot");

    await writeCache({
      ...baseCatalog,
      methods: [{ ...validMethod, id: "calendar.events.delete" }],
    });
    resetRestCatalogCache();
    const crossService = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: failingFetch().impl,
      now: () => 2_000,
    });
    expect(crossService.source).toBe("snapshot");
  });

  it("ignores a cache timestamp too far in the future", async () => {
    await mkdir(join(dataDir, "discovery"), { recursive: true });
    const catalog = normalizeDiscoveryDocument("gmail", liveGmailDoc());
    await writeFile(
      join(dataDir, "discovery", "gmail.json"),
      JSON.stringify({ version: 1, fetchedAt: 10_000_000, catalog }),
      "utf8",
    );
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: failingFetch().impl,
      now: () => 1_000,
    });
    expect(loaded.source).toBe("snapshot");
  });

  it("redacts and bounds fetch error messages in warnings", async () => {
    const failing = async () => {
      throw new Error(`Bearer ya29.SECRETTOKEN\n${"x".repeat(500)}`);
    };
    const loaded = await loadRestCatalog("gmail", {
      dataDir,
      fetchImpl: failing as unknown as typeof fetch,
      refresh: true,
    });
    expect(loaded.warning).not.toContain("SECRETTOKEN");
    expect(loaded.warning).not.toContain("\n");
    expect(loaded.warning?.length).toBeLessThan(400);
  });
});

describe("resolveRestService and findRestMethod", () => {
  it("accepts known services and lists valid names on error", () => {
    expect(resolveRestService("people")).toBe("people");
    expect(resolveRestService("meet")).toBe("meet");
    expect(() => resolveRestService("mail")).toThrow(/Unknown REST service "mail"/);
    expect(() => resolveRestService("mail")).toThrow(/Valid services: gmail, calendar, drive/);
  });

  it("opens a catalog from the bundled snapshot fallback", async () => {
    const offline = failingFetch();
    const loaded = await loadRestCatalog("gmail", { dataDir, fetchImpl: offline.impl });
    expect(loaded.source).toBe("snapshot");
    expect(findRestMethod(loaded.catalog, "gmail.users.messages.list").httpMethod).toBe("GET");
    expect(() => findRestMethod(loaded.catalog, "gmail.users.nope")).toThrow(
      /Unknown method "gmail\.users\.nope" for service "gmail"/,
    );
    expect(() => findRestMethod(loaded.catalog, "gmail.users.nope")).toThrow(/google_rest_methods/);
  });
});

describe("lookupRestMethods", () => {
  it("lists the supported services without touching the network when given no arguments", async () => {
    const fetchMock = vi.fn();
    const result = await lookupRestMethods(
      {},
      { dataDir, fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.services).toHaveLength(REST_SERVICE_NAMES.length);
    expect(result.services).toContainEqual({
      service: "gmail",
      version: "v1",
      label: "Gmail API v1",
    });
    expect(result.services).toContainEqual({
      service: "meet",
      version: "v2",
      label: "Meet API v2",
    });
    expect(result.examples).toContainEqual({
      service: "youtube",
      method: "youtube.captions.download",
    });
    expect(result.hint).toContain("bundled fallback");
  });

  it("treats blank arguments as omitted", async () => {
    const result = await lookupRestMethods(
      { service: "   ", method: "", query: "" },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(result.services).toHaveLength(REST_SERVICE_NAMES.length);
  });

  it("describes one method from the snapshot with parameters and a call hint", async () => {
    const result = await lookupRestMethods(
      { method: "youtube.captions.download" },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(result.service).toBe("youtube");
    expect(result.source).toBe("snapshot");
    expect(result.warning).toContain("bundled snapshot");
    expect(result.method).toMatchObject({
      id: "youtube.captions.download",
      httpMethod: "GET",
      path: "youtube/v3/captions/{id}",
      supportsMediaDownload: true,
    });
    expect(result.method?.parameters).toContainEqual({
      name: "id",
      location: "path",
      type: "string",
      required: true,
    });
    expect(result.hint).toContain('google_rest_call with method "youtube.captions.download"');
    expect(result.hint).toContain("Prefer an existing named google_* tool");
  });

  it("describes one method from live discovery, including descriptions and scopes", async () => {
    const stub = fetchStub(liveGmailDoc("Watch the user's mailbox"));
    const result = await lookupRestMethods(
      { method: "gmail.users.watch" },
      { dataDir, fetchImpl: stub.impl, now: () => 1_000 },
    );
    expect(stub.calls).toEqual([REST_SERVICES.gmail.discoveryUrl]);
    expect(result.source).toBe("network");
    expect(result.warning).toBeUndefined();
    expect(result.method?.description).toBe("Watch the user's mailbox");
    expect(result.method?.parameters[0]?.description).toBe("User id");
    expect(result.method?.scopes).toEqual(["https://www.googleapis.com/auth/gmail.readonly"]);
  });

  it("accepts a matching service alongside method", async () => {
    const result = await lookupRestMethods(
      { service: "youtube", method: "youtube.captions.download" },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(result.service).toBe("youtube");
  });

  it("rejects a mismatched service and method", async () => {
    await expect(
      lookupRestMethods(
        { service: "gmail", method: "youtube.captions.download" },
        { dataDir, fetchImpl: failingFetch().impl },
      ),
    ).rejects.toThrow(/belongs to service "youtube", not "gmail"/);
  });

  it("rejects a method with no known service prefix", async () => {
    await expect(
      lookupRestMethods(
        { method: "notaservice.thing.get" },
        { dataDir, fetchImpl: failingFetch().impl },
      ),
    ).rejects.toThrow(/Cannot infer service from method "notaservice\.thing\.get"/);
  });

  it("rejects unknown methods and unknown services", async () => {
    await expect(
      lookupRestMethods(
        { service: "tasks", method: "tasks.nope" },
        { dataDir, fetchImpl: failingFetch().impl },
      ),
    ).rejects.toThrow(/Unknown method "tasks\.nope" for service "tasks"/);
    await expect(
      lookupRestMethods({ service: "mail" }, { dataDir, fetchImpl: failingFetch().impl }),
    ).rejects.toThrow(/Unknown REST service "mail"/);
  });

  it("lists one service's methods with summaries, total, and pagination", async () => {
    const all = REST_DISCOVERY_SNAPSHOT.tasks.methods.length;
    const result = await lookupRestMethods(
      { service: "tasks", limit: 100 },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(result.service).toBe("tasks");
    expect(result.source).toBe("snapshot");
    expect(result.warning).toContain("tasks: Could not reach Google discovery metadata");
    expect(result.total).toBe(all);
    expect(result.methods).toHaveLength(all);
    expect(result.limit).toBe(100);
    expect(result.offset).toBe(0);
    expect(result.hasMore).toBe(false);
    for (const method of result.methods ?? []) {
      expect(method.service).toBe("tasks");
      expect(method.id.startsWith("tasks.")).toBe(true);
      expect(typeof method.httpMethod).toBe("string");
      expect(typeof method.path).toBe("string");
    }
  });

  it("searches across services, sorts, and paginates", async () => {
    const first = await lookupRestMethods(
      { query: "captions", limit: 1 },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(first.service).toBeUndefined();
    expect(first.source).toBeUndefined();
    expect(first.warning).toContain("bundled snapshot");
    expect(first.total).toBeGreaterThan(1);
    expect(first.methods).toHaveLength(1);
    expect(first.limit).toBe(1);
    expect(first.offset).toBe(0);
    expect(first.hasMore).toBe(true);
    expect(first.methods?.[0]?.id).toMatch(/^youtube\.captions\./);

    const second = await lookupRestMethods(
      { query: "captions", limit: 1, offset: 1 },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(second.total).toBe(first.total);
    expect(second.offset).toBe(1);
    expect(second.methods?.[0]?.id).not.toBe(first.methods?.[0]?.id);
    expect(second.methods?.[0]?.id).toContain("captions");
  });

  it("filters a single service by query", async () => {
    const result = await lookupRestMethods(
      { service: "youtube", query: "captions", limit: 1 },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(result.service).toBe("youtube");
    expect(result.source).toBe("snapshot");
    expect(result.total).toBeGreaterThan(1);
    expect(result.methods).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    expect(result.methods?.[0]?.id).toContain("captions");
    expect(result.warning).toContain("youtube: Could not reach");
  });

  it("matches live method descriptions in a query", async () => {
    const stub = fetchStub(liveGmailDoc("Watch the user's mailbox"));
    const result = await lookupRestMethods(
      { service: "gmail", query: "mailbox" },
      { dataDir, fetchImpl: stub.impl, now: () => 1_000 },
    );
    expect(result.source).toBe("network");
    expect(result.total).toBe(1);
    expect(result.methods?.[0]?.id).toBe("gmail.users.watch");
    expect(stub.calls).toEqual([REST_SERVICES.gmail.discoveryUrl]);
  });

  it("clamps limit and offset values", async () => {
    const high = await lookupRestMethods(
      { service: "tasks", limit: 5_000, offset: -10 },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(high.limit).toBe(200);
    expect(high.offset).toBe(0);
    expect(high.hasMore).toBe(false);

    const low = await lookupRestMethods(
      { service: "tasks", limit: 0 },
      { dataDir, fetchImpl: failingFetch().impl },
    );
    expect(low.limit).toBe(1);
    expect(low.methods).toHaveLength(1);
  });

  it("passes refresh through to the discovery loader", async () => {
    const stub = fetchStub(liveGmailDoc());
    const options = { dataDir, fetchImpl: stub.impl, now: () => 1_000 };
    await lookupRestMethods({ service: "gmail" }, options);
    await lookupRestMethods({ service: "gmail" }, options);
    expect(stub.calls).toHaveLength(1);
    const refreshed = await lookupRestMethods({ service: "gmail", refresh: true }, options);
    expect(stub.calls).toHaveLength(2);
    expect(refreshed.source).toBe("network");
  });
});
