import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  executeRestCall,
  expandRestPath,
  formatRestError,
  type RestHttpClient,
  type RestHttpRequest,
  type RestHttpResponse,
  validateRestParams,
} from "../../src/rest/call.js";
import { REST_DISCOVERY_SNAPSHOT } from "../../src/rest/discovery-snapshot.js";
import { REST_SERVICES, type RestServiceName } from "../../src/rest/services.js";
import type { RestMethod, RestServiceCatalog } from "../../src/rest/types.js";

function makeMethod(overrides: Partial<RestMethod> = {}): RestMethod {
  return {
    id: "gmail.users.messages.list",
    httpMethod: "GET",
    path: "gmail/v1/users/{userId}/messages",
    parameters: [
      { name: "userId", location: "path", type: "string", required: true },
      { name: "maxResults", location: "query", type: "integer" },
      { name: "includeSpamTrash", location: "query", type: "boolean" },
      { name: "pageToken", location: "query", type: "string" },
    ],
    ...overrides,
  };
}

function makeCatalog(overrides: Partial<RestServiceCatalog> = {}): RestServiceCatalog {
  return {
    name: "gmail",
    version: "v1",
    rootUrl: "https://gmail.googleapis.com/",
    servicePath: "",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest",
    methods: [],
    ...overrides,
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  contentType = "application/json; charset=UTF-8",
): RestHttpResponse {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  return {
    data: bytes.buffer,
    status,
    headers: new Headers({ "content-type": contentType }),
  };
}

function stubClient(response: RestHttpResponse = jsonResponse({ ok: true })) {
  const requests: RestHttpRequest[] = [];
  const request = vi.fn(async (options: RestHttpRequest) => {
    requests.push(options);
    return response;
  });
  const client: RestHttpClient = { request };
  return { client, request, requests };
}

describe("validateRestParams", () => {
  it("collects path and query parameters with discovery types", () => {
    const { pathParams, queryEntries } = validateRestParams(makeMethod(), {
      userId: "me",
      maxResults: 5,
      includeSpamTrash: true,
    });
    expect([...pathParams]).toEqual([["userId", "me"]]);
    expect(queryEntries).toEqual([
      ["maxResults", 5],
      ["includeSpamTrash", true],
    ]);
  });

  it("rejects unknown parameters and lists the allowed ones", () => {
    expect(() => validateRestParams(makeMethod(), { userId: "me", bogus: 1 })).toThrow(
      /Unknown parameter "bogus" for gmail\.users\.messages\.list/,
    );
    expect(() => validateRestParams(makeMethod(), { userId: "me", bogus: 1 })).toThrow(
      /Allowed parameters: userId, maxResults, includeSpamTrash, pageToken/,
    );
    expect(() => validateRestParams(makeMethod(), { userId: "me", bogus: 1 })).toThrow(/alt/);
  });

  it("checks integer, string, and boolean types", () => {
    expect(() => validateRestParams(makeMethod(), { userId: "me", maxResults: "5" })).toThrow(
      /Parameter "maxResults" must be integer; got string/,
    );
    expect(() =>
      validateRestParams(makeMethod(), { userId: "me", includeSpamTrash: "true" }),
    ).toThrow(/Parameter "includeSpamTrash" must be boolean; got string/);
    expect(() => validateRestParams(makeMethod(), { userId: 7 })).toThrow(
      /Parameter "userId" must be string; got number/,
    );
    expect(() => validateRestParams(makeMethod(), { userId: "me", maxResults: 1.5 })).toThrow(
      /must be integer/,
    );
  });

  it("rejects null and arrays for single-value parameters", () => {
    expect(() =>
      validateRestParams(makeMethod(), { userId: "me", pageToken: null as unknown as string }),
    ).toThrow(/got null/);
    expect(() => validateRestParams(makeMethod(), { userId: "me", pageToken: ["a", "b"] })).toThrow(
      /not repeated/,
    );
  });

  it("validates enum values", () => {
    const method = makeMethod({
      id: "gmail.users.messages.get",
      parameters: [
        { name: "userId", location: "path", type: "string", required: true },
        {
          name: "format",
          location: "query",
          type: "string",
          enum: ["full", "metadata", "minimal"],
        },
      ],
    });
    expect(validateRestParams(method, { userId: "me", format: "minimal" }).queryEntries).toEqual([
      ["format", "minimal"],
    ]);
    expect(() => validateRestParams(method, { userId: "me", format: "raw" })).toThrow(
      /must be one of: full, metadata, minimal; got "raw"/,
    );
  });

  it("allows arrays only for repeated query parameters", () => {
    const repeated = makeMethod({
      parameters: [
        { name: "userId", location: "path", type: "string", required: true },
        { name: "metadataHeaders", location: "query", type: "string", repeated: true },
      ],
    });
    expect(
      validateRestParams(repeated, { userId: "me", metadataHeaders: ["From", "To"] }).queryEntries,
    ).toEqual([
      ["metadataHeaders", "From"],
      ["metadataHeaders", "To"],
    ]);
    expect(() => validateRestParams(makeMethod(), { userId: "me", pageToken: ["a"] })).toThrow(
      /Parameter "pageToken" is not repeated/,
    );
  });

  it("requires required query parameters", () => {
    const method = makeMethod({
      parameters: [
        { name: "userId", location: "path", type: "string", required: true },
        { name: "part", location: "query", type: "string", required: true },
      ],
    });
    expect(() => validateRestParams(method, { userId: "me" })).toThrow(
      /Missing required parameter "part"/,
    );
    expect(validateRestParams(method, { userId: "me", part: "snippet" }).queryEntries).toEqual([
      ["part", "snippet"],
    ]);
  });

  it("accepts alt, fields, and prettyPrint as standard query parameters", () => {
    const { queryEntries } = validateRestParams(makeMethod(), {
      userId: "me",
      alt: "media",
      fields: "id,name",
      prettyPrint: true,
    });
    expect(queryEntries).toEqual([
      ["alt", "media"],
      ["fields", "id,name"],
      ["prettyPrint", true],
    ]);
    expect(() => validateRestParams(makeMethod(), { userId: "me", prettyPrint: "true" })).toThrow(
      /must be boolean/,
    );
    expect(() => validateRestParams(makeMethod(), { userId: "me", alt: ["media"] })).toThrow(
      /must be a single value/,
    );
  });

  it("enforces parameter patterns and required repeated values", () => {
    const method = makeMethod({
      parameters: [
        { name: "userId", location: "path", type: "string", required: true },
        { name: "part", location: "query", type: "string", required: true, repeated: true },
        { name: "key", location: "query", type: "string", pattern: "^[a-z]+$" },
      ],
    });
    expect(
      validateRestParams(method, { userId: "me", part: ["snippet"], key: "abc" }).queryEntries,
    ).toEqual([
      ["part", "snippet"],
      ["key", "abc"],
    ]);
    expect(() =>
      validateRestParams(method, { userId: "me", part: ["snippet"], key: "ABC" }),
    ).toThrow(/Parameter "key" must match \^\[a-z\]\+\$; got "ABC"/);
    expect(() => validateRestParams(method, { userId: "me", part: [] })).toThrow(
      /Parameter "part" is required and must have at least one value/,
    );
  });

  it("applies a required parameter default when the caller omits it", () => {
    const method = makeMethod({
      parameters: [
        { name: "userId", location: "path", type: "string", required: true, default: "me" },
        { name: "maxResults", location: "query", type: "integer", required: true, default: "25" },
      ],
    });
    const result = validateRestParams(method, {});
    expect(result.pathParams.get("userId")).toBe("me");
    expect(result.queryEntries).toEqual([["maxResults", 25]]);
  });

  it("reports a missing required path parameter", () => {
    expect(() => validateRestParams(makeMethod(), {})).toThrow(
      /Missing required parameter "userId"/,
    );
  });

  it("requires a value for every path placeholder even without required metadata", () => {
    const method = makeMethod({
      id: "people.people.get",
      path: "v1/{+resourceName}",
      parameters: [],
    });
    expect(() => validateRestParams(method, {})).toThrow(/Missing path parameter "resourceName"/);
    const result = validateRestParams(method, { resourceName: "people/me" });
    expect(result.pathParams.get("resourceName")).toBe("people/me");
  });
});

describe("expandRestPath", () => {
  it("percent-encodes normal placeholders", () => {
    expect(
      expandRestPath(
        "gmail/v1/users/{userId}/messages/{id}",
        new Map([
          ["userId", "me"],
          ["id", "a/b c"],
        ]),
      ),
    ).toBe("gmail/v1/users/me/messages/a%2Fb%20c"); // pii-allow
  });

  it("keeps slashes readable for reserved {+name} expansion", () => {
    expect(expandRestPath("v1/{+name}", new Map([["name", "spaces/abc/messages/xyz q"]]))).toBe(
      "v1/spaces/abc/messages/xyz%20q",
    );
  });

  it("throws when a placeholder has no value", () => {
    expect(() => expandRestPath("v1/{id}", new Map())).toThrow(/Missing path parameter "id"/);
  });

  it("rejects dot segments in expanded path values", () => {
    expect(() => expandRestPath("v1/{id}", new Map([["id", ".."]]))).toThrow(/dot segments/);
    expect(() => expandRestPath("v1/{+name}", new Map([["name", "a/../../b"]]))).toThrow(
      /dot segments/,
    );
    expect(expandRestPath("v1/{id}", new Map([["id", "%2e%2e"]]))).toBe("v1/%252e%252e");
  });
});

describe("executeRestCall", () => {
  it("builds a GET URL, sends the discovery method, and parses the JSON body", async () => {
    const { client, requests } = stubClient(
      jsonResponse({ messages: [{ id: "m1" }] }, 200, "application/json"),
    );
    const result = await executeRestCall(client, makeCatalog(), makeMethod(), {
      params: { userId: "me", maxResults: 5, includeSpamTrash: true },
    });

    expect(result).toEqual({ messages: [{ id: "m1" }] });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      url: "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=5&includeSpamTrash=true", // pii-allow
      method: "GET",
      headers: {},
      timeout: expect.any(Number),
      responseType: "stream",
    });
  });

  it("passes configured timeouts and limits from call options", async () => {
    const { client, requests } = stubClient(jsonResponse({ ok: true }));
    await executeRestCall(
      client,
      makeCatalog(),
      makeMethod(),
      { params: { userId: "me" } },
      { timeoutMs: 1234 },
    );
    expect(requests[0]?.timeout).toBe(1234);
  });

  it("preserves arrayBuffer responses from real clients", async () => {
    const { client } = stubClient(jsonResponse({ id: "m1" }));
    const result = await executeRestCall(client, makeCatalog(), makeMethod(), {
      params: { userId: "me" },
    });
    expect(result).toEqual({ id: "m1" });
  });

  it("builds a POST JSON request body", async () => {
    const sendMethod = makeMethod({
      id: "gmail.users.messages.send",
      httpMethod: "POST",
      path: "gmail/v1/users/{userId}/messages/send",
      parameters: [{ name: "userId", location: "path", type: "string", required: true }],
      request: { $ref: "Message" },
    });
    const { client, requests } = stubClient(jsonResponse({ id: "m1", threadId: "t1" }));
    const body = { raw: "YWJj" };
    const result = await executeRestCall(client, makeCatalog(), sendMethod, {
      params: { userId: "me" },
      body,
    });

    expect(result).toEqual({ id: "m1", threadId: "t1" });
    expect(requests[0]?.url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send"); // pii-allow
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.headers).toEqual({ "Content-Type": "application/json" });
    expect(requests[0]?.data).toEqual(body);
  });

  it("rejects a body for methods that do not accept one", async () => {
    const { client, request } = stubClient();
    await expect(
      executeRestCall(client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
        body: { raw: "x" },
      }),
    ).rejects.toThrow(/does not accept a request body/);
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects a non-object body", async () => {
    const sendMethod = makeMethod({
      id: "gmail.users.messages.send",
      httpMethod: "POST",
      parameters: [{ name: "userId", location: "path", type: "string", required: true }],
      request: { $ref: "Message" },
    });
    const { client, request } = stubClient();
    await expect(
      executeRestCall(client, makeCatalog(), sendMethod, {
        params: { userId: "me" },
        body: "raw string",
      }),
    ).rejects.toThrow(/body must be a JSON object or array/);
    expect(request).not.toHaveBeenCalled();
  });

  it("returns text and XML bodies as strings", async () => {
    const textClient = stubClient({
      data: Buffer.from("caption text"),
      status: 200,
      headers: { "content-type": "text/plain; charset=UTF-8" },
    });
    expect(
      await executeRestCall(textClient.client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
      }),
    ).toBe("caption text");

    const xmlClient = stubClient({
      data: Buffer.from("<transcript/>"),
      status: 200,
      headers: { "content-type": "application/xml" },
    });
    expect(
      await executeRestCall(xmlClient.client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
      }),
    ).toBe("<transcript/>");

    const plusJsonClient = stubClient({
      data: Buffer.from('{"data":{"id":"1"}}'),
      status: 200,
      headers: { "content-type": "application/vnd.api+json" },
    });
    expect(
      await executeRestCall(plusJsonClient.client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
      }),
    ).toEqual({ data: { id: "1" } });
  });

  it("returns binary bodies as base64 with metadata", async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const { client } = stubClient({
      data: bytes,
      status: 200,
      headers: { "content-type": "image/png" },
    });
    const result = await executeRestCall(client, makeCatalog(), makeMethod(), {
      params: { userId: "me" },
    });
    expect(result).toEqual({
      binary: true,
      contentType: "image/png",
      size: bytes.length,
      data: bytes.toString("base64"),
    });
  });

  it("decodes UTF-8 octet-stream bodies as text and keeps binary ones base64", async () => {
    const textClient = stubClient({
      data: Buffer.from("1\n00:00:00,000 --> 00:00:01,000\nHi\n"),
      status: 200,
      headers: { "content-type": "application/octet-stream" },
    });
    expect(
      await executeRestCall(textClient.client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
      }),
    ).toBe("1\n00:00:00,000 --> 00:00:01,000\nHi\n");

    const binaryBytes = Buffer.from([0xff, 0xfe, 0x00, 0x01]);
    const binaryClient = stubClient({
      data: binaryBytes,
      status: 200,
      headers: { "content-type": "application/octet-stream" },
    });
    expect(
      await executeRestCall(binaryClient.client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
      }),
    ).toMatchObject({ binary: true, size: 4, data: binaryBytes.toString("base64") });
  });

  it("caps inline binary responses and points at saveToPath", async () => {
    const { client } = stubClient({
      data: Buffer.from([0xff, 0x00, 0xfe]),
      status: 200,
      headers: { "content-type": "application/pdf" },
    });
    await expect(
      executeRestCall(
        client,
        makeCatalog(),
        makeMethod(),
        { params: { userId: "me" } },
        { maxInlineResponseBytes: 2 },
      ),
    ).rejects.toThrow(/inline limit.*saveToPath/);
  });

  it("streams inline responses and aborts once the inline limit is exceeded", async () => {
    const okClient = stubClient({
      data: Readable.from([Buffer.from('{"ok":true}')]),
      status: 200,
      headers: { "content-type": "application/json" },
    });
    expect(
      await executeRestCall(
        okClient.client,
        makeCatalog(),
        makeMethod(),
        { params: { userId: "me" } },
        { maxInlineResponseBytes: 100 },
      ),
    ).toEqual({ ok: true });

    let destroyed = false;
    const stream = new Readable({
      read() {
        this.push(Buffer.alloc(16, 0x61));
        this.push(null);
      },
      destroy(error, callback) {
        destroyed = true;
        callback(error);
      },
    });
    const limitClient = stubClient({
      data: stream,
      status: 200,
      headers: { "content-type": "application/pdf" },
    });
    await expect(
      executeRestCall(
        limitClient.client,
        makeCatalog(),
        makeMethod(),
        { params: { userId: "me" } },
        { maxInlineResponseBytes: 8 },
      ),
    ).rejects.toThrow(/inline limit.*saveToPath/);
    expect(destroyed).toBe(true);
  });

  it("handles Blob-like response data and already-parsed objects", async () => {
    const blobData = {
      arrayBuffer: async () => new TextEncoder().encode('{"from":"blob"}').buffer,
    };
    const blobClient = stubClient({
      data: blobData,
      status: 200,
      headers: { "content-type": "application/json" },
    });
    expect(
      await executeRestCall(blobClient.client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
      }),
    ).toEqual({ from: "blob" });

    const objectClient = stubClient({ data: { id: "parsed" }, status: 200 });
    expect(
      await executeRestCall(objectClient.client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
      }),
    ).toEqual({ id: "parsed" });
  });

  it("returns an ok status for an empty 204 body", async () => {
    const { client } = stubClient({ data: "", status: 204, headers: {} });
    expect(
      await executeRestCall(client, makeCatalog(), makeMethod(), { params: { userId: "me" } }),
    ).toEqual({ ok: true, status: 204 });
  });

  it("expands reserved path templates and repeated query params", async () => {
    const peopleCatalog = makeCatalog({
      name: "people",
      version: "v1",
      rootUrl: "https://people.googleapis.com/",
      servicePath: "",
      discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/people/v1/rest",
    });
    const getPerson = makeMethod({
      id: "people.people.get",
      httpMethod: "GET",
      path: "v1/{+resourceName}",
      parameters: [
        { name: "resourceName", location: "path", type: "string", required: true },
        { name: "personFields", location: "query", type: "string", repeated: true },
      ],
    });
    const { client, requests } = stubClient(jsonResponse({ resourceName: "people/me" }));
    await executeRestCall(client, peopleCatalog, getPerson, {
      params: { resourceName: "people/me", personFields: ["names", "emailAddresses"] },
    });
    expect(requests[0]?.url).toBe(
      "https://people.googleapis.com/v1/people/me?personFields=names&personFields=emailAddresses",
    );
  });

  it("writes raw response bytes to saveToPath and returns metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "rest-save-root-"));
    const previous = process.env.GOOGLE_MCP_SAVE_ROOT;
    process.env.GOOGLE_MCP_SAVE_ROOT = root;
    try {
      const bytes = Buffer.from([0x00, 0x01, 0x02, 0xff]);
      const { client } = stubClient({
        data: bytes,
        status: 200,
        headers: { "content-type": "application/pdf; charset=binary" },
      });
      const target = join(root, "nested", "out.pdf");
      const result = await executeRestCall(client, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
        saveToPath: target,
      });
      expect(result).toEqual({
        savedTo: target,
        contentType: "application/pdf",
        size: bytes.length,
      });
      expect(await readFile(target)).toEqual(bytes);
    } finally {
      if (previous === undefined) delete process.env.GOOGLE_MCP_SAVE_ROOT;
      else process.env.GOOGLE_MCP_SAVE_ROOT = previous;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("streams stream response bodies to saveToPath", async () => {
    const root = await mkdtemp(join(tmpdir(), "rest-save-stream-"));
    const previous = process.env.GOOGLE_MCP_SAVE_ROOT;
    process.env.GOOGLE_MCP_SAVE_ROOT = root;
    try {
      const request = vi.fn(async () => ({
        data: Readable.from([Buffer.from("ab"), Buffer.from("cd")]),
        status: 200,
        headers: { "content-type": "application/pdf" },
      }));
      const target = join(root, "nested", "out.pdf");
      const result = await executeRestCall({ request }, makeCatalog(), makeMethod(), {
        params: { userId: "me" },
        saveToPath: target,
      });
      expect(result).toEqual({
        savedTo: target,
        contentType: "application/pdf",
        size: 4,
      });
      expect(await readFile(target, "utf8")).toBe("abcd");
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ responseType: "stream", timeout: expect.any(Number) }),
      );
    } finally {
      if (previous === undefined) delete process.env.GOOGLE_MCP_SAVE_ROOT;
      else process.env.GOOGLE_MCP_SAVE_ROOT = previous;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses saveToPath outside the save root before sending the request", async () => {
    const root = await mkdtemp(join(tmpdir(), "rest-save-root-"));
    const previous = process.env.GOOGLE_MCP_SAVE_ROOT;
    process.env.GOOGLE_MCP_SAVE_ROOT = root;
    try {
      const { client, request } = stubClient();
      await expect(
        executeRestCall(client, makeCatalog(), makeMethod(), {
          params: { userId: "me" },
          saveToPath: "/etc/rest-save-outside",
        }),
      ).rejects.toThrow(/saveToPath must stay inside/);
      expect(request).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.GOOGLE_MCP_SAVE_ROOT;
      else process.env.GOOGLE_MCP_SAVE_ROOT = previous;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects saveToPath when the response body is not raw bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "rest-save-root-"));
    const previous = process.env.GOOGLE_MCP_SAVE_ROOT;
    process.env.GOOGLE_MCP_SAVE_ROOT = root;
    try {
      const { client } = stubClient({ data: { parsed: true }, status: 200 });
      await expect(
        executeRestCall(client, makeCatalog(), makeMethod(), {
          params: { userId: "me" },
          saveToPath: join(root, "out.json"),
        }),
      ).rejects.toThrow(/raw HTTP response body/);
    } finally {
      if (previous === undefined) delete process.env.GOOGLE_MCP_SAVE_ROOT;
      else process.env.GOOGLE_MCP_SAVE_ROOT = previous;
      await rm(root, { recursive: true, force: true });
    }
  });

  describe("media uploads", () => {
    const youtubeCatalog = makeCatalog({
      name: "youtube",
      version: "v3",
      rootUrl: "https://youtube.googleapis.com/",
      servicePath: "",
      discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest",
    });
    const uploadMethod = makeMethod({
      id: "youtube.videos.insert",
      httpMethod: "POST",
      path: "youtube/v3/videos",
      parameters: [{ name: "part", location: "query", type: "string", required: true }],
      request: { $ref: "Video" },
      supportsMediaUpload: true,
      mediaUpload: { simplePath: "/upload/youtube/v3/videos", accept: ["video/*"] },
    });

    it("sends a multipart/related upload from base64 with JSON metadata", async () => {
      const { client, requests } = stubClient(jsonResponse({ id: "v1" }));
      const media = Buffer.from("MEDIABYTES");
      const result = await executeRestCall(client, youtubeCatalog, uploadMethod, {
        params: { part: "snippet" },
        body: { snippet: { title: "T" } },
        upload: { contentBase64: media.toString("base64"), mimeType: "video/mp4" },
      });

      expect(result).toEqual({ id: "v1" });
      expect(requests).toHaveLength(1);
      const request = requests[0];
      expect(request?.url).toBe(
        "https://youtube.googleapis.com/upload/youtube/v3/videos?part=snippet&uploadType=multipart",
      );
      expect(request?.method).toBe("POST");
      const contentType = request?.headers?.["Content-Type"] ?? "";
      const match = /^multipart\/related; boundary=(.+)$/.exec(contentType);
      expect(match).not.toBeNull();
      const boundary = match?.[1];
      expect(boundary).toBeTruthy();
      const data = request?.data;
      expect(Buffer.isBuffer(data)).toBe(true);
      if (!Buffer.isBuffer(data)) return;
      expect(data.toString("utf8")).toBe(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"snippet":{"title":"T"}}\r\n--${boundary}\r\nContent-Type: video/mp4\r\n\r\nMEDIABYTES\r\n--${boundary}--\r\n`,
      );
    });

    it("reads upload bytes from a local path and defaults metadata to an empty object", async () => {
      const dir = await mkdtemp(join(tmpdir(), "rest-upload-"));
      const previousUploadRoot = process.env.GOOGLE_MCP_UPLOAD_ROOT;
      process.env.GOOGLE_MCP_UPLOAD_ROOT = dir;
      try {
        const file = join(dir, "thumb.png");
        const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
        await writeFile(file, bytes);
        const { client, requests } = stubClient(jsonResponse({ id: "thumb" }));
        await executeRestCall(client, youtubeCatalog, uploadMethod, {
          params: { part: "snippet" },
          upload: { path: file, mimeType: "image/png" },
        });
        const raw = requests[0]?.data;
        expect(Buffer.isBuffer(raw)).toBe(true);
        if (!Buffer.isBuffer(raw)) return;
        const data = raw.toString("utf8");
        expect(data).toContain("Content-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n");
        expect(data).toContain("Content-Type: image/png\r\n\r\n");
        expect(data).toContain(bytes.toString("utf8"));
      } finally {
        if (previousUploadRoot === undefined) delete process.env.GOOGLE_MCP_UPLOAD_ROOT;
        else process.env.GOOGLE_MCP_UPLOAD_ROOT = previousUploadRoot;
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("resolves a relative upload path against the upload root", async () => {
      const dir = await mkdtemp(join(tmpdir(), "rest-upload-relative-"));
      const previousUploadRoot = process.env.GOOGLE_MCP_UPLOAD_ROOT;
      process.env.GOOGLE_MCP_UPLOAD_ROOT = dir;
      try {
        const bytes = Buffer.from("relative-bytes");
        await writeFile(join(dir, "thumb.png"), bytes);
        const { client, requests } = stubClient(jsonResponse({ id: "thumb" }));
        await executeRestCall(client, youtubeCatalog, uploadMethod, {
          params: { part: "snippet" },
          upload: { path: "thumb.png", mimeType: "image/png" },
        });
        const raw = requests[0]?.data;
        expect(Buffer.isBuffer(raw)).toBe(true);
        if (!Buffer.isBuffer(raw)) return;
        expect(raw.toString("utf8")).toContain(bytes.toString("utf8"));
      } finally {
        if (previousUploadRoot === undefined) delete process.env.GOOGLE_MCP_UPLOAD_ROOT;
        else process.env.GOOGLE_MCP_UPLOAD_ROOT = previousUploadRoot;
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("rejects upload paths outside the upload root before reading or sending", async () => {
      const root = await mkdtemp(join(tmpdir(), "rest-upload-root-"));
      const outside = await mkdtemp(join(tmpdir(), "rest-upload-outside-"));
      const previousUploadRoot = process.env.GOOGLE_MCP_UPLOAD_ROOT;
      process.env.GOOGLE_MCP_UPLOAD_ROOT = root;
      try {
        const file = join(outside, "secret.txt");
        await writeFile(file, "secret");
        const { client, request } = stubClient();
        await expect(
          executeRestCall(client, youtubeCatalog, uploadMethod, {
            params: { part: "snippet" },
            upload: { path: file, mimeType: "text/plain" },
          }),
        ).rejects.toThrow(/upload\.path must stay inside/);
        expect(request).not.toHaveBeenCalled();
      } finally {
        if (previousUploadRoot === undefined) delete process.env.GOOGLE_MCP_UPLOAD_ROOT;
        else process.env.GOOGLE_MCP_UPLOAD_ROOT = previousUploadRoot;
        await rm(root, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
      }
    });

    it("enforces method maxSize and a configured upload cap before sending", async () => {
      const dir = await mkdtemp(join(tmpdir(), "rest-upload-limit-"));
      const previousUploadRoot = process.env.GOOGLE_MCP_UPLOAD_ROOT;
      process.env.GOOGLE_MCP_UPLOAD_ROOT = dir;
      try {
        const file = join(dir, "big.bin");
        await writeFile(file, Buffer.alloc(10));
        const limitedMethod = {
          ...uploadMethod,
          mediaUpload: { ...uploadMethod.mediaUpload, maxSize: "8" },
        };
        const { client, request } = stubClient();
        await expect(
          executeRestCall(client, youtubeCatalog, limitedMethod, {
            params: { part: "snippet" },
            upload: { path: file, mimeType: "video/mp4" },
          }),
        ).rejects.toThrow(/over the 8-byte upload limit/);
        await expect(
          executeRestCall(client, youtubeCatalog, limitedMethod, {
            params: { part: "snippet" },
            upload: { contentBase64: Buffer.alloc(9).toString("base64"), mimeType: "video/mp4" },
          }),
        ).rejects.toThrow(/over the 8-byte upload limit/);
        await expect(
          executeRestCall(
            client,
            youtubeCatalog,
            uploadMethod,
            {
              params: { part: "snippet" },
              upload: { contentBase64: "YWJj", mimeType: "video/mp4" },
            },
            { maxUploadBytes: 2 },
          ),
        ).rejects.toThrow(/over the 2-byte upload limit/);
        expect(request).not.toHaveBeenCalled();
      } finally {
        if (previousUploadRoot === undefined) delete process.env.GOOGLE_MCP_UPLOAD_ROOT;
        else process.env.GOOGLE_MCP_UPLOAD_ROOT = previousUploadRoot;
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("rejects non-regular upload files and invalid mime types before sending", async () => {
      const dir = await mkdtemp(join(tmpdir(), "rest-upload-special-"));
      const previousUploadRoot = process.env.GOOGLE_MCP_UPLOAD_ROOT;
      process.env.GOOGLE_MCP_UPLOAD_ROOT = dir;
      try {
        const subdir = join(dir, "folder");
        await mkdir(subdir);
        const { client, request } = stubClient();
        await expect(
          executeRestCall(client, youtubeCatalog, uploadMethod, {
            params: { part: "snippet" },
            upload: { path: subdir, mimeType: "image/png" },
          }),
        ).rejects.toThrow(/upload\.path must be a regular file/);
        await expect(
          executeRestCall(client, youtubeCatalog, uploadMethod, {
            params: { part: "snippet" },
            upload: { contentBase64: "YQ==", mimeType: "video/mp4\r\nX-Injected: 1" },
          }),
        ).rejects.toThrow(/upload\.mimeType must be a MIME type/);
        expect(request).not.toHaveBeenCalled();
      } finally {
        if (previousUploadRoot === undefined) delete process.env.GOOGLE_MCP_UPLOAD_ROOT;
        else process.env.GOOGLE_MCP_UPLOAD_ROOT = previousUploadRoot;
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("requires exactly one of path or contentBase64 and a mimeType", async () => {
      const { client, request } = stubClient();
      await expect(
        executeRestCall(client, youtubeCatalog, uploadMethod, {
          params: { part: "snippet" },
          upload: { mimeType: "video/mp4" },
        }),
      ).rejects.toThrow(/exactly one of path or contentBase64/);
      await expect(
        executeRestCall(client, youtubeCatalog, uploadMethod, {
          params: { part: "snippet" },
          upload: { path: "/tmp/a", contentBase64: "YQ==", mimeType: "video/mp4" },
        }),
      ).rejects.toThrow(/exactly one of path or contentBase64/);
      await expect(
        executeRestCall(client, youtubeCatalog, uploadMethod, {
          params: { part: "snippet" },
          upload: { contentBase64: "YQ==", mimeType: "  " },
        }),
      ).rejects.toThrow(/upload\.mimeType is required/);
      expect(request).not.toHaveBeenCalled();
    });

    it("rejects upload on methods without media upload support or a simple path", async () => {
      const { client, request } = stubClient();
      await expect(
        executeRestCall(client, makeCatalog(), makeMethod(), {
          params: { userId: "me" },
          upload: { contentBase64: "YQ==", mimeType: "text/plain" },
        }),
      ).rejects.toThrow(/does not accept a media upload/);

      const resumableOnly = makeMethod({
        id: "youtube.thumbnails.set",
        httpMethod: "POST",
        path: "youtube/v3/thumbnails/set",
        parameters: [{ name: "videoId", location: "query", type: "string" }],
        supportsMediaUpload: true,
        mediaUpload: {},
      });
      await expect(
        executeRestCall(client, youtubeCatalog, resumableOnly, {
          upload: { contentBase64: "YQ==", mimeType: "image/png" },
        }),
      ).rejects.toThrow(/no simple upload path/);
      expect(request).not.toHaveBeenCalled();
    });
  });
});

describe("formatRestError", () => {
  it("formats 401 errors and redacts tokens in the message", () => {
    const message = formatRestError({
      response: {
        status: 401,
        data: Buffer.from(
          JSON.stringify({ error: { message: "Invalid Credentials Bearer ya29.SECRETTOKEN" } }),
        ),
      },
      message: "Request failed with status code 401",
    });
    expect(message).toContain(
      "Google REST API rejected the credentials (HTTP 401): Invalid Credentials",
    );
    expect(message).toContain("google-services-mcp add <account>");
    expect(message).toContain("Bearer [redacted]");
    expect(message).not.toContain("SECRETTOKEN");
  });

  it("formats 403 errors with API and scope guidance from ArrayBuffer data", () => {
    const data = new TextEncoder().encode(
      JSON.stringify({ error: { message: "API not enabled for Bearer ya29.SECRETTOKEN" } }),
    ).buffer;
    const message = formatRestError({
      response: { status: 403, data },
      message: "Request failed with status code 403",
    });
    expect(message).toContain("Google REST API refused the request (HTTP 403): API not enabled");
    expect(message).toContain("Check that the API is enabled in the Cloud project");
    expect(message).toContain("google_rest_methods lists method scopes");
    expect(message).not.toContain("SECRETTOKEN");
  });

  it("formats 429 quota errors", () => {
    const message = formatRestError({
      response: { status: 429, data: '{"error":{"message":"Quota exceeded"}}' },
      message: "Request failed",
    });
    expect(message).toBe(
      "Google REST API quota is exhausted (HTTP 429): Quota exceeded. Wait for the quota to reset and retry.",
    );
  });

  it("formats other HTTP statuses and already-parsed error objects", () => {
    const message = formatRestError({
      response: { status: 404, data: { error: { message: "File not found" } } },
      message: "Request failed",
    });
    expect(message).toBe("Google REST API returned HTTP 404: File not found");
  });

  it("truncates long error details", () => {
    const message = formatRestError({
      response: { status: 500, data: "x".repeat(700) },
      message: "Request failed",
    });
    expect(message).toContain(`${"x".repeat(600)}...`);
    expect(message).not.toContain("x".repeat(601));
  });

  it("reports timeouts without claiming the request did not run", () => {
    const message = formatRestError({ name: "AbortError", message: "aborted" });
    expect(message).toContain("did not answer before the request timeout");
    expect(message).toContain("may still have completed");
    expect(message).toContain("GOOGLE_MCP_REQUEST_TIMEOUT_MS");
    expect(formatRestError({ code: "ECONNABORTED", message: "timeout" })).toContain(
      "before the request timeout",
    );
    const wrapped = Object.assign(new Error("Request aborted"), {
      name: "Error",
      cause: Object.assign(new Error("timed out"), { name: "TimeoutError" }),
    });
    expect(formatRestError(wrapped)).toContain("may still have completed");
    expect(formatRestError(wrapped)).toContain("GOOGLE_MCP_REQUEST_TIMEOUT_MS");
  });

  it("rejects non-regular save destinations before sending the request", async () => {
    const root = await mkdtemp(join(tmpdir(), "rest-save-special-"));
    const previous = process.env.GOOGLE_MCP_SAVE_ROOT;
    process.env.GOOGLE_MCP_SAVE_ROOT = root;
    try {
      const directory = join(root, "subdir");
      await mkdir(directory);
      const { client, request } = stubClient();
      await expect(
        executeRestCall(client, makeCatalog(), makeMethod(), {
          params: { userId: "me" },
          saveToPath: directory,
        }),
      ).rejects.toThrow(/regular file/);
      expect(request).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.GOOGLE_MCP_SAVE_ROOT;
      else process.env.GOOGLE_MCP_SAVE_ROOT = previous;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("leaves an existing save target intact when the API request fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "rest-save-failure-"));
    const previous = process.env.GOOGLE_MCP_SAVE_ROOT;
    process.env.GOOGLE_MCP_SAVE_ROOT = root;
    try {
      const target = join(root, "keep.bin");
      await writeFile(target, "existing");
      const request = vi.fn(async () => {
        throw {
          response: { status: 500, data: Buffer.from('{"error":{"message":"boom"}}') },
          message: "Request failed",
        };
      });
      await expect(
        executeRestCall({ request }, makeCatalog(), makeMethod(), {
          params: { userId: "me" },
          saveToPath: target,
        }),
      ).rejects.toThrow(/Request failed/);
      expect(await readFile(target, "utf8")).toBe("existing");
    } finally {
      if (previous === undefined) delete process.env.GOOGLE_MCP_SAVE_ROOT;
      else process.env.GOOGLE_MCP_SAVE_ROOT = previous;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("joins Calendar and Drive service paths without duplicating them", async () => {
    const snapshotCatalog = (service: RestServiceName): RestServiceCatalog => {
      const snapshot = REST_DISCOVERY_SNAPSHOT[service];
      return {
        name: service,
        version: snapshot.version,
        rootUrl: snapshot.rootUrl,
        servicePath: snapshot.servicePath,
        discoveryUrl: REST_SERVICES[service].discoveryUrl,
        methods: snapshot.methods,
      };
    };
    const calendar = snapshotCatalog("calendar");
    const calendarMethod = calendar.methods.find((entry) => entry.id === "calendar.calendars.get");
    expect(calendarMethod).toBeDefined();
    if (calendarMethod === undefined) return;
    const calendarClient = stubClient(jsonResponse({ id: "primary" }));
    await executeRestCall(calendarClient.client, calendar, calendarMethod, {
      params: { calendarId: "primary" },
    });
    expect(calendarClient.requests[0]?.url).toBe(
      "https://www.googleapis.com/calendar/v3/calendars/primary",
    );

    const drive = snapshotCatalog("drive");
    const driveMethod = drive.methods.find((entry) => entry.id === "drive.about.get");
    expect(driveMethod).toBeDefined();
    if (driveMethod === undefined) return;
    const driveClient = stubClient(jsonResponse({ user: {} }));
    await executeRestCall(driveClient.client, drive, driveMethod, {});
    expect(driveClient.requests[0]?.url).toBe("https://www.googleapis.com/drive/v3/about");
  });

  it("collapses newlines in error details to one line", () => {
    const message = formatRestError({
      response: { status: 500, data: { error: { message: "line one\nline two\r\nline three" } } },
      message: "Request failed",
    });
    expect(message).toBe("Google REST API returned HTTP 500: line one line two line three");
  });

  it("redacts plain errors and non-Error values", () => {
    expect(
      formatRestError(
        new Error(
          "call failed access_token=secret123&x=1 refresh_token=r1 client_secret=s1 key=AIzaSyVerySecretLongValue",
        ),
      ),
    ).toBe(
      "call failed access_token=[redacted]&x=1 refresh_token=[redacted] client_secret=[redacted] key=[redacted]",
    );
    expect(formatRestError("failed with Bearer ya29.SECRET")).toBe("failed with Bearer [redacted]");
    expect(
      formatRestError('{"accessToken": "abc", "refreshToken": "def", "client_secret": "ghi"}'),
    ).toBe(
      '{"accessToken": "[redacted]", "refreshToken": "[redacted]", "client_secret": "[redacted]"}',
    );
    expect(formatRestError(new Error("first line\nsecond line"))).toBe("first line second line");
  });
});
