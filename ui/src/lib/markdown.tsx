/** renderMarkdown — minimales Markdown-Rendering ohne externe Dependency:
 *  Überschriften, Absätze, Listen, Bold, Inline-Code, Code-Blöcke. Bewusst
 *  schlank gehalten — kein vollständiger Markdown-Parser, nur die Elemente,
 *  die in Sweb tatsächlich vorkommen (Chat-Antworten, Entitäts-Notizen).
 *  Geteilt zwischen ChatPanel (Agent-Antworten) und MarkdownEditor (Vorschau). */

import type { ReactNode, ElementType } from "react";

const HEADING_CLASS: Record<number, string> = {
  1: "text-xl font-bold mt-4 mb-2 first:mt-0",
  2: "text-lg font-semibold mt-3 mb-1.5 first:mt-0",
  3: "text-base font-semibold mt-2 mb-1 first:mt-0",
  4: "text-sm font-semibold mt-2 mb-1 first:mt-0",
  5: "text-sm font-semibold mt-1 mb-0.5 first:mt-0",
  6: "text-xs font-semibold uppercase tracking-wide mt-1 mb-0.5 first:mt-0",
};

export interface MarkdownOptions {
  // Renders a fenced block with this language itself (e.g. ```cull in the
  // chat); returning null falls back to the plain code block.
  codeBlock?: (lang: string, code: string, key: number) => ReactNode | null;
  // The line (0-based) to mark as being read aloud.
  markLine?: number;
}

export function renderMarkdown(text: string, options: MarkdownOptions = {}): ReactNode[] {
  const nodes: ReactNode[] = [];
  const lines = text.split("\n");
  let i = 0;
  let key = 0;
  const mark = (line: number) => (line === options.markLine ? { "data-reading": true } : {});

  // Inline-Formatierung: **bold**, *italic* und `code`
  function inline(s: string): ReactNode[] {
    const parts: ReactNode[] = [];
    const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(s)) !== null) {
      if (m.index > last) parts.push(s.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith("**")) {
        parts.push(<strong key={key++} className="font-semibold text-ink">{tok.slice(2, -2)}</strong>);
      } else if (tok.startsWith("*")) {
        parts.push(<em key={key++} className="italic">{tok.slice(1, -1)}</em>);
      } else {
        parts.push(<code key={key++} className="bg-surface-2 rounded px-1 text-ink">{tok.slice(1, -1)}</code>);
      }
      last = m.index + tok.length;
    }
    if (last < s.length) parts.push(s.slice(last));
    return parts;
  }

  while (i < lines.length) {
    const line = lines[i];

    // Code-Block (``` ... ```)
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim().toLowerCase();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      i++; // schließende ```
      const custom = lang && options.codeBlock ? options.codeBlock(lang, buf.join("\n"), key) : null;
      if (custom) {
        nodes.push(custom);
        key++;
        continue;
      }
      nodes.push(
        <pre key={key++} className="bg-surface-1 border border-line rounded-lg px-3 py-2 text-xs text-ink overflow-x-auto my-1">
          {buf.join("\n")}
        </pre>
      );
      continue;
    }

    // Überschrift (# ... ######)
    const heading = line.match(/^(#{1,6})\s+(.*)/);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${level}` as ElementType;
      nodes.push(
        <Tag key={key++} {...mark(i)} className={HEADING_CLASS[level]}>
          {inline(heading[2])}
        </Tag>
      );
      i++;
      continue;
    }

    // Horizontale Linie (---, *** oder ___ allein auf einer Zeile)
    if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      nodes.push(<hr key={key++} className="border-line my-3" />);
      i++;
      continue;
    }

    // Leerzeile → Absatz-Trenner
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Liste (- oder * oder 1.)
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && (/^\s*[-*]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
        const item = lines[i].replace(/^\s*[-*]\s+/, "").replace(/^\s*\d+\.\s+/, "");
        items.push(<li key={key++} {...mark(i)}>{inline(item)}</li>);
        i++;
      }
      nodes.push(<ul key={key++} className="list-disc pl-5 my-1 space-y-0.5">{items}</ul>);
      continue;
    }

    // Normaler Absatz
    nodes.push(<p key={key++} {...mark(i)} className="my-1">{inline(line)}</p>);
    i++;
  }
  return nodes;
}
