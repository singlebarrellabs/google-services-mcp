import { describe, expect, it } from "vitest";
import {
  decodeEntities,
  pdfFooter,
  renderMessagePdf,
  splitParagraphs,
  stripHtml,
  winAnsiSafe,
} from "../src/util/email-pdf.js";

describe("stripHtml", () => {
  it("drops script, style and iframe contents", () => {
    const html =
      "<style>p{color:red}</style><iframe src='https://example.com'>ignored</iframe>" +
      "<p>Total 42.00</p><script>alert('x')</script>";
    expect(stripHtml(html)).toBe("Total 42.00");
  });

  it("keeps a line break for each block boundary", () => {
    expect(stripHtml("<p>one</p><p>two</p>")).toBe("one\n\ntwo");
    expect(stripHtml("one<br>two")).toBe("one\ntwo");
    expect(stripHtml("<div>a</div><div>b</div>")).toBe("a\nb");
  });

  it("decodes entities rather than leaving them literal", () => {
    expect(stripHtml("Total &amp; tax &lt;1&gt;")).toBe("Total & tax <1>");
  });

  it("collapses runs of blank lines left by nested markup", () => {
    expect(stripHtml("<div><p>a</p>\n\n\n<p>b</p></div>")).toBe("a\n\nb");
  });

  it("returns an empty string for markup with no text", () => {
    expect(stripHtml("<div><span></span></div>")).toBe("");
  });

  it("keeps indices aligned when a character lowercases to two code units", () => {
    // "İ".toLowerCase() is two code units: lowercasing the whole string would
    // shift every index and let script content through.
    expect(stripHtml("İ<script>evil()</script>y")).toBe("İ y");
    expect(stripHtml("İ<style>p{}</style>visible")).toBe("İ visible");
  });

  it("ends the tag at an apostrophe inside an unquoted attribute value", () => {
    expect(stripHtml("<a title=Don't>Click</a><p>Total</p>")).toBe("Click\n\nTotal");
  });

  it("drops a void element without swallowing what follows", () => {
    expect(stripHtml("<embed src='x'><p>after</p>")).toBe("after");
    expect(stripHtml("<img src='x.png'><p>after</p>")).toBe("after");
  });

  it("ends a tag at a > outside a quoted attribute", () => {
    expect(stripHtml('<img alt="a>b">visible')).toBe("visible");
  });

  it("does not treat a longer tag name as the close of the element", () => {
    expect(stripHtml("<script>x</scripts>y</script>z")).toBe("z");
  });

  it("finishes on a body full of unclosed openers", () => {
    // A regex that rescans to end of input per opener would spend minutes here;
    // the scan is single pass, so this returns at once with nothing after the
    // unterminated element.
    expect(stripHtml("<script>".repeat(200_000))).toBe("");
    expect(stripHtml("<!--".repeat(100_000) + "text")).toBe("");
  });
});

describe("decodeEntities", () => {
  it("decodes named and numeric entities", () => {
    expect(decodeEntities("a&amp;b&nbsp;c&#36;42&#x2713;")).toBe("a&b c$42✓");
  });

  it("leaves an unknown entity untouched instead of dropping it", () => {
    expect(decodeEntities("&notarealentity;")).toBe("&notarealentity;");
  });
});

describe("winAnsiSafe", () => {
  it("keeps Latin-1 and the typographic characters WinAnsi covers", () => {
    const { text, replaced } = winAnsiSafe("café — “quoted” • 42€");
    expect(text).toBe("café — “quoted” • 42€");
    expect(replaced).toBe(0);
  });

  it("replaces a character the built-in fonts cannot render and counts it", () => {
    const { text, replaced } = winAnsiSafe("paid ✓");
    expect(text).toBe("paid ?");
    expect(replaced).toBe(1);
  });
});

describe("splitParagraphs", () => {
  it("keeps single line breaks and separates on blank lines", () => {
    expect(splitParagraphs("a\nb\n\nc")).toEqual(["a\nb", "c"]);
  });

  it("ignores trailing blank lines and whitespace-only paragraphs", () => {
    expect(splitParagraphs("a\n\n \n\nb\n\n")).toEqual(["a", "b"]);
  });
});

describe("pdfFooter", () => {
  it("names the message, the render date, and that it is a rendition", () => {
    const footer = pdfFooter("m1", new Date("2026-12-11T12:00:00Z"));
    expect(footer).toContain("m1");
    expect(footer).toContain("2026-12-11");
    expect(footer).toMatch(/media|UTC/);
    expect(footer).toMatch(/not the .*original|text rendition/i);
  });
});

describe("renderMessagePdf", () => {
  it("counts every character it had to replace, subject and body alike", async () => {
    const { buffer, replacedCharacters } = await renderMessagePdf({
      from: "Vendor <billing@example.com>",
      to: "owner@example.com",
      subject: "Receipt ✓",
      date: "Wed, 10 Dec 2026 09:00:00 -0700",
      messageId: "<abc@example.com>",
      body: "Total ✓",
    });
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(replacedCharacters).toBe(2);
  });
});
