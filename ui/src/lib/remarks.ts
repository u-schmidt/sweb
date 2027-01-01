/** remarks — what someone marked while reading a scene, to come back to it. They stand
 *  in a file of their own beside the scene, so the text itself stays as it is:
 *
 *    > Das Wasser lag ==so still== am Steg.
 *
 *    holprig: zu oft „still“
 *
 *  Each one quotes its paragraph, with `==…==` around the marked words when it is not
 *  the whole paragraph, and then says something about it, or nothing. The quote is also
 *  how the place is found again; a paragraph reworded since is found by its likeness. */

import { paragraphsOf } from "./correction";

export interface Remark {
  // The paragraph as it was written, and the marked part of it.
  quote: string;
  from: number;
  to: number;
  note: string;
}

export interface RemarkPlace {
  // 0-based line in the scene's text, and the marked part of that line.
  line: number;
  from: number;
  to: number;
}

interface Block extends Remark { start: number; end: number }

function parseQuote(written: string): Omit<Remark, "note"> {
  const parts = written.split("==");
  if (parts.length !== 3 || !parts[1]) return { quote: written, from: 0, to: written.length };
  return { quote: parts.join(""), from: parts[0].length, to: parts[0].length + parts[1].length };
}

function blocksOf(lines: string[]): Block[] {
  const starts = lines.flatMap((line, i) => (line.startsWith(">") ? [i] : []));
  return starts.map((start, i) => {
    const end = starts[i + 1] ?? lines.length;
    const note = lines.slice(start + 1, end).map((line) => line.replace(/^\\>/, ">")).join("\n").trim();
    return { ...parseQuote(lines[start].replace(/^> ?/, "").trimEnd()), note, start, end };
  });
}

const linesOf = (file: string) => file.replace(/\r\n?/g, "\n").split("\n");

export function parseRemarks(file: string): Remark[] {
  return blocksOf(linesOf(file)).map(({ quote, from, to, note }) => ({ quote, from, to, note }));
}

/** A remark on part of a paragraph. Blanks at the edges of the marked part do not count. */
export function remarkOn(paragraph: string, from = 0, to = paragraph.length, note = ""): Remark {
  const quote = paragraph.trimEnd();
  const marked = quote.slice(from, to);
  const start = from + marked.length - marked.trimStart().length;
  const end = from + marked.trimEnd().length;
  // Signs of the same kind in the text would make the mark ambiguous.
  if (end <= start || quote.includes("==")) return { quote, from: 0, to: quote.length, note: note.trim() };
  return { quote, from: start, to: end, note: note.trim() };
}

function write({ quote, from, to, note }: Remark): string[] {
  const whole = from <= 0 && to >= quote.length;
  const marked = whole ? quote : `${quote.slice(0, from)}==${quote.slice(from, to)}==${quote.slice(to)}`;
  const said = note.trim().replace(/^>/gm, "\\>");
  return [`> ${marked}`, "", ...(said ? [...said.split("\n"), ""] : [])];
}

const same = (a: Remark, b: Remark) => a.quote === b.quote && a.from === b.from && a.to === b.to && a.note === b.note;

/** The file with one remark added (`before` null), changed, or removed (`after` null).
 *  Everything else in it stays; a remark that is gone by now stays gone when removed. */
export function changeRemark(file: string, before: Remark | null, after: Remark | null): string {
  const lines = linesOf(file);
  const block = before && blocksOf(lines).find((b) => same(b, before));
  if (block) lines.splice(block.start, block.end - block.start, ...(after ? write(after) : []));
  else if (after) return [...(file.trim() ? [lines.join("\n").trimEnd(), ""] : []), ...write(after)].join("\n").trimEnd() + "\n";
  const text = lines.join("\n").trimEnd();
  return text && `${text}\n`;
}

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// The share of words two texts have in common, from 0 to 1.
function likeness(a: string[], b: string[]): number {
  const left = new Map<string, number>();
  for (const word of a) left.set(word, (left.get(word) ?? 0) + 1);
  let common = 0;
  for (const word of b) {
    const count = left.get(word) ?? 0;
    if (count) { common++; left.set(word, count - 1); }
  }
  return (2 * common) / (a.length + b.length);
}

/** Where a remark belongs in the scene's text as it is now; null when nothing there
 *  resembles the paragraph any more. */
export function placeOf(remark: Remark, text: string): RemarkPlace | null {
  const paragraphs = paragraphsOf(text.replace(/\r\n?/g, "\n"));
  const unchanged = paragraphs.find((p) => p.text.trimEnd() === remark.quote);
  if (unchanged) return { line: unchanged.line, from: remark.from, to: remark.to };
  const words = wordsOf(remark.quote);
  if (words.length < 3) return null;
  let best: { line: number; text: string } | null = null;
  let score = 0.5;
  for (const p of paragraphs) {
    const value = likeness(words, wordsOf(p.text));
    if (value > score) [best, score] = [p, value];
  }
  if (!best) return null;
  const marked = remark.quote.slice(remark.from, remark.to);
  const at = best.text.indexOf(marked);
  return at < 0
    ? { line: best.line, from: 0, to: best.text.trimEnd().length }
    : { line: best.line, from: at, to: at + marked.length };
}

/** For each character of a paragraph as it is shown, where it stands in the written one:
 *  the signs for emphasis, headings and the like are not shown. */
export function writtenOffsets(written: string, shown: string): number[] {
  const offsets: number[] = [];
  let at = 0;
  for (const char of shown) {
    const next = written.indexOf(char, at);
    if (next >= 0) at = next;
    for (let i = 0; i < char.length; i++) offsets.push(Math.min(at + i, written.length));
    if (next >= 0) at = next + char.length;
  }
  return offsets;
}
