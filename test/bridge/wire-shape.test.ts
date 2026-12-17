import { describe, expect, it } from "vitest";
import { stripOuid } from "../../src/bridge/adapters/wire-shape.js";

describe("stripOuid", () => {
  const cases: Array<[string, unknown, unknown]> = [
    [
      "removes ouid and keeps other parameters",
      "https://x/y?a=b&ouid=1&c=d",
      "https://x/y?a=b&c=d",
    ],
    ["removes every ouid parameter", "https://x/y?ouid=1&a=b&ouid=2", "https://x/y?a=b"],
    ["removes an encoded ouid key", "https://x/y?%6Fuid=1&a=2", "https://x/y?a=2"],
    ["removes a bare ouid key", "https://x/y?ouid&a=1", "https://x/y?a=1"],
    ["removes a lone ouid parameter", "https://x/y?ouid=1", "https://x/y"],
    ["keeps a plus in a key", "https://x/y?ou+id=1", "https://x/y?ou+id=1"],
    ["keeps values byte for byte", "https://x/y?a=b%20c&ouid=1#frag", "https://x/y?a=b%20c#frag"],
    ["leaves a URL without a query alone", "https://x/y", "https://x/y"],
    ["leaves an empty query alone", "https://x/y?", "https://x/y?"],
    [
      "leaves a question mark inside a fragment alone",
      "https://x/y#x?ouid=1&a=b",
      "https://x/y#x?ouid=1&a=b",
    ],
    ["leaves a URL without ouid alone", "https://x/y?a=1#frag", "https://x/y?a=1#frag"],
    ["passes a non-string through", 42, 42],
  ];

  for (const [name, input, expected] of cases) {
    it(name, () => {
      expect(stripOuid(input)).toBe(expected);
    });
  }
});
