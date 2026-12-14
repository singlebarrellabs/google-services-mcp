import { describe, expect, it } from "vitest";
import { mcpIdToRest, restIdToMcp } from "../../src/bridge/adapters/tasks-ids.js";

describe("Tasks id conversion", () => {
  it("round-trips the measured live REST and MCP id pair as literals", () => {
    const rest = "QU5kMkZzams0ZWwtclU3Tw";
    const mcp = "ANd2Fsjk4el-rU7O";
    expect(restIdToMcp(rest, "taskId")).toBe(mcp);
    expect(mcpIdToRest(mcp)).toBe(rest);
  });

  it("round-trips the default-list raw id shape", () => {
    const rest = "MTIzNDU2Nzg5MDEyMzQ1Njc4OTA6MDox";
    const raw = "12345678901234567890:0:1";
    expect(restIdToMcp(rest, "taskId")).toBe(raw);
    expect(mcpIdToRest(raw)).toBe(rest);
  });

  it("rejects a value outside the unpadded 22-character REST encoding", () => {
    const invalid = [
      "",
      "QU5kMkZzams0ZWwtclU3T",
      "QU5kMkZzams0ZWwtclU3TwA",
      "QU5kMkZzams0ZWwtclU3Tw=",
      "QU5kMkZzams0ZWwtclU3Tw+",
      "QU5kMkZzams0ZWwtclU3Tw/",
      "ANd2Fsjk4el-rU7O",
    ];
    for (const value of invalid) {
      expect(() => restIdToMcp(value, "taskId"), value).toThrow(/taskId/);
    }
  });

  it("rejects a 22-character value that is not a canonical 16-character raw id", () => {
    // The last character carries non-zero trailing bits.
    expect(() => restIdToMcp("QU5kMkZzams0ZWwtclU3Tx", "taskId")).toThrow(/REST id/);
    // 16 bytes that are not valid UTF-8.
    const badUtf8 = Buffer.alloc(16, 0xff).toString("base64url");
    expect(badUtf8).toHaveLength(22);
    expect(() => restIdToMcp(badUtf8, "taskId")).toThrow(/REST id/);
    // Decodes to "task raw id 0001", with spaces outside the raw-id alphabet.
    const badAlphabet = Buffer.from("task raw id 0001", "utf8").toString("base64url");
    expect(badAlphabet).toHaveLength(22);
    expect(() => restIdToMcp(badAlphabet, "taskId")).toThrow(/REST id/);
  });

  it("rejects an upstream raw id in an unrecognized shape", () => {
    expect(() => mcpIdToRest("not-a-task-id")).toThrow(/unrecognized format/);
  });

  it("names the argument in the error", () => {
    expect(() => restIdToMcp("short", "tasklistId")).toThrow(/tasklistId/);
  });
});
