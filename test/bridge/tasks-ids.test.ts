import { describe, expect, it } from "vitest";
import {
  isRecognizedTasksId,
  mcpIdToRest,
  restIdToMcp,
  restIdToMcpIfEncoded,
  UNRECOGNIZED_TASK_ID_WARNING,
} from "../../src/bridge/adapters/tasks-ids.js";

describe("Tasks id conversion", () => {
  it("round-trips the measured live REST and MCP id pair as literals", () => {
    const rest = "QU5kMkZzams0ZWwtclU3Tw";
    const mcp = "ANd2Fsjk4el-rU7O";
    expect(restIdToMcp(rest, "taskId")).toBe(mcp);
    expect(mcpIdToRest(mcp)).toBe(rest);
  });

  it("leaves the default-list digits shape unconverted", () => {
    const rest = "MTIzNDU2Nzg5MDEyMzQ1Njc4OTA6MDox";
    const raw = "12345678901234567890:0:1";
    expect(() => restIdToMcp(rest, "taskId")).toThrow(/REST id/);
    expect(mcpIdToRest(raw)).toBe(raw);
  });

  it("rejects overlapping and trailing-terminator inputs", () => {
    // 16 base64url characters that also decode to a digits-shaped value.
    expect(() => restIdToMcp("MTIzOjQ1OjY3ODkw", "taskId")).toThrow(/REST id/);
    const withNewline = Buffer.from("ANd2Fsjk4el-rU7O\n", "utf8").toString("base64url");
    expect(() => restIdToMcp(withNewline, "taskId")).toThrow(/REST id/);
    expect(isRecognizedTasksId("ANd2Fsjk4el-rU7O\n")).toBe(false);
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

  it("leaves an unrecognized upstream raw id unchanged and reports it", () => {
    expect(isRecognizedTasksId("ANd2Fsjk4el-rU7O")).toBe(true);
    expect(isRecognizedTasksId("12345678901234567890:0:1")).toBe(false);
    expect(isRecognizedTasksId("not-a-task-id")).toBe(false);
    expect(mcpIdToRest("not-a-task-id")).toBe("not-a-task-id");
  });

  it("pins the warning wording in full", () => {
    expect(UNRECOGNIZED_TASK_ID_WARNING).toBe(
      "Google returned a Tasks id outside the observed raw-id shapes; it is shown unchanged and must not be reused on bridged Tasks writes.",
    );
  });

  it("names the argument in the error", () => {
    expect(() => restIdToMcp("short", "tasklistId")).toThrow(/tasklistId/);
  });

  it("leniently converts a REST id and leaves raw or unrecognized ids alone", () => {
    expect(restIdToMcpIfEncoded("QU5kMkZzams0ZWwtclU3Tw")).toBe("ANd2Fsjk4el-rU7O");
    expect(restIdToMcpIfEncoded("ANd2Fsjk4el-rU7O")).toBe("ANd2Fsjk4el-rU7O");
    expect(restIdToMcpIfEncoded("12345678901234567890:0:1")).toBe("12345678901234567890:0:1");
    expect(restIdToMcpIfEncoded("~default")).toBe("~default");
  });
});
