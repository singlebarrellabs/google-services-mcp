import PDFDocument from "pdfkit";

/**
 * Typographic characters the built-in PDF fonts can draw that sit outside
 * Latin-1. The built-in fonts use WinAnsi, which is Windows-1252 (CP1252):
 * Latin-1 plus this 0x80..0x9F block, where the codes map to punctuation
 * rather than controls.
 */
const WIN_ANSI_EXTRAS = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

function isWinAnsi(ch: string): boolean {
  const cp = ch.codePointAt(0) as number;
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WIN_ANSI_EXTRAS.has(ch);
}

/**
 * Replace anything the built-in fonts cannot draw with "?" and count it, so a
 * caller learns the PDF lost glyphs instead of finding a silently mangled
 * rendered page. Characters outside the range cannot be dropped: "?" keeps the
 * position visible in the text.
 */
export function winAnsiSafe(text: string): { text: string; replaced: number } {
  let replaced = 0;
  let out = "";
  for (const ch of text) {
    if (isWinAnsi(ch)) {
      out += ch;
    } else {
      out += "?";
      replaced += 1;
    }
  }
  return { text: out, replaced };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  euro: "€",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
};

function numericEntity(code: number, original: string): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return original;
  // Surrogate halves are not valid code points on their own.
  if (code >= 0xd800 && code <= 0xdfff) return original;
  return String.fromCodePoint(code);
}

/** Decode the HTML entities a receipt body actually uses; leave unknown ones readable. */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (match, body: string) => {
      if (body.startsWith("#x") || body.startsWith("#X")) {
        return numericEntity(Number.parseInt(body.slice(2), 16), match);
      }
      if (body.startsWith("#")) return numericEntity(Number.parseInt(body.slice(1), 10), match);
      return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    },
  );
}

/**
 * Turn an HTML body into plain text, in one pass over the string. Tags go
 * before entities are decoded, so an escaped `&lt;b&gt;` stays text rather
 * than becoming a tag. Nothing is fetched or executed: the contents of
 * script, style, iframe, object, head and title are skipped, and every other
 * tag is dropped.
 *
 * Single pass on purpose: a regex that scans to end of input for each unclosed
 * opener is quadratic, and the body is sender-controlled. Indices always refer
 * to the original string; nothing is lowercased wholesale, because lowercasing
 * changes length (U+0130 becomes two code units) and would desynchronise them.
 */
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "head", "title"]);
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);
const BLOCK_BREAKS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "table",
  "section",
  "article",
  "tr",
  "li",
]);
const LINE_BREAKS = new Set(["div"]);

/** Index of the `>` that ends a tag, skipping a `>` inside a quoted attribute value. */
function findTagEnd(html: string, from: number): number {
  let quote = "";
  for (let j = from; j < html.length; j += 1) {
    const ch = html[j];
    if (quote !== "") {
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === ">") return j;
    if (ch === '"' || ch === "'") {
      // A quote starts an attribute value only when it follows "=". Otherwise
      // it is an apostrophe inside an unquoted value, as in title=Don't, and
      // treating it as a delimiter would swallow the rest of the message.
      let k = j - 1;
      while (k >= from && (html[k] === " " || html[k] === "\t" || html[k] === "\n")) k -= 1;
      if (html[k] === "=") quote = ch;
    }
  }
  // Unbalanced quote: fall back to the first ">" so the tag ends somewhere
  // rather than the whole remainder being emitted as text.
  return html.indexOf(">", from);
}

/** Index of `</name` in any case, requiring a delimiter after the name so `</scripts` does not match `script`. */
function findCloseTag(html: string, name: string, from: number): number {
  const needleLength = name.length + 2;
  let pos = from;
  for (;;) {
    const at = html.indexOf("</", pos);
    if (at < 0) return -1;
    const candidate = html.slice(at, at + needleLength).toLowerCase();
    const after = html[at + needleLength] ?? "";
    if (candidate === `</${name}` && (after === "" || /[\s/>]/.test(after))) return at;
    pos = at + 2;
  }
}

export function stripHtml(html: string): string {
  let text = "";
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      text += html.slice(i);
      break;
    }
    text += html.slice(i, lt);
    if (html.startsWith("<!--", lt)) {
      // HTML5's two shorthand empty comments.
      if (html.startsWith("<!-->", lt)) {
        i = lt + 5;
        continue;
      }
      if (html.startsWith("<!--->", lt)) {
        i = lt + 6;
        continue;
      }
      const end = html.indexOf("-->", lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const gt = findTagEnd(html, lt + 1);
    if (gt < 0) {
      // An unterminated "<" is text, not a tag.
      text += html.slice(lt);
      break;
    }
    // Lowercase only the bounded tag body: a whole-string toLowerCase() can
    // change length and desynchronise indices from `html`.
    const inner = html
      .slice(lt + 1, gt)
      .trim()
      .toLowerCase();
    if (inner.startsWith("/")) {
      const name = inner.slice(1).trim();
      if (BLOCK_BREAKS.has(name)) text += "\n\n";
      else if (LINE_BREAKS.has(name)) text += "\n";
      i = gt + 1;
      continue;
    }
    const name = inner.split(/[\s/]/, 1)[0] ?? "";
    if (VOID_TAGS.has(name)) {
      // A void element has no closing tag, so it must not enter the skip
      // branch: waiting for </embed> would swallow the rest of the message.
      if (name === "br") text += "\n";
      i = gt + 1;
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      // Skip the element and its contents. The closing tag is searched from
      // here, so each opener is visited once; a missing close ends the scan.
      const close = findCloseTag(html, name, gt + 1);
      if (close < 0) break;
      const closeGt = findTagEnd(html, close + 1);
      if (closeGt < 0) break;
      i = closeGt + 1;
      // One space, as the element occupied a position in the text flow. A
      // newline here would invent a paragraph break the message did not have.
      text += " ";
      continue;
    }
    // An opening paragraph-level tag starts a new block, so text before and
    // after it must not run together. Div and span stay inline: their closing
    // tag already ends a line, and a break on both sides would double it.
    if (BLOCK_BREAKS.has(name)) text += "\n\n";
    i = gt + 1;
  }
  const lines = decodeEntities(text)
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(/[ \t]+$/g, ""));
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface PdfMessage {
  from: string;
  to: string;
  subject: string;
  date: string;
  messageId: string;
  body: string;
}

/** Footer line stating what this document is, so it is never mistaken for the original. */
export function pdfFooter(messageId: string, renderedOn: Date): string {
  // UTC: a local date would differ between the machine that rendered the file
  // and a reader anywhere else.
  const day = renderedOn.toISOString().slice(0, 10);
  return (
    `Rendered from Gmail message ${messageId} on ${day} (UTC). ` +
    "A text rendition of the email body, not the original document from the sender."
  );
}

/** Split body text into paragraphs on blank lines, keeping single breaks inside one. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\n+$/g, ""))
    .filter((paragraph) => paragraph.trim() !== "");
}

/**
 * Render a message as a US Letter PDF: header block, body, footer. Built-in
 * fonts only: no font file ships with the package and nothing outside the
 * message is loaded.
 */
export async function renderMessagePdf(
  message: PdfMessage,
  renderedOn: Date = new Date(),
): Promise<{ buffer: Buffer; replacedCharacters: number }> {
  // Header fields are sender-controlled too, so their replacements count as
  // well: a subject of "Invoice ✓" must not report zero lost glyphs.
  let replacedCharacters = 0;
  const safe = (text: string): string => {
    const result = winAnsiSafe(text);
    replacedCharacters += result.replaced;
    return result.text;
  };
  // Sanitize the subject once: it is used twice (document title and heading)
  // and counting it twice would overstate how many glyphs were lost.
  const subject = safe(message.subject || "(no subject)");
  const doc = new PDFDocument({
    size: "LETTER",
    margins: { top: 72, bottom: 72, left: 72, right: 72 },
    info: {
      Title: subject,
      Creator: "google-services-mcp",
    },
  });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const width = doc.page.width - 144;
  doc.font("Helvetica-Bold").fontSize(14).fillColor("#000");
  doc.text(subject, { width });
  doc.moveDown(0.5);

  doc.font("Helvetica").fontSize(9).fillColor("#444");
  const rows: Array<[string, string]> = [
    ["From", message.from],
    ["To", message.to],
    ["Date", message.date],
    ["Message ID", message.messageId],
  ];
  for (const [label, value] of rows) {
    if (!value) continue;
    doc.text(`${label}: ${safe(value)}`, { width });
  }

  doc.moveDown(0.75);
  const ruleY = doc.y;
  doc.strokeColor("#cccccc").lineWidth(0.5);
  doc
    .moveTo(72, ruleY)
    .lineTo(72 + width, ruleY)
    .stroke();
  doc.moveDown(0.75);

  doc.font("Helvetica").fontSize(11).fillColor("#000");
  // pdfkit collapses a blank line inside one text() call, which runs
  // paragraphs together. Render each paragraph separately so the gap survives.
  for (const paragraph of splitParagraphs(safe(message.body))) {
    doc.text(paragraph, { width, lineGap: 2 });
    // A full line of space, because a smaller gap reads as the next line of the
    // same paragraph both on the page and in extracted text.
    doc.moveDown(2);
  }

  doc.moveDown(2);
  doc.fontSize(8).fillColor("#777").text(pdfFooter(message.messageId, renderedOn), { width });

  doc.end();
  return { buffer: await finished, replacedCharacters };
}
