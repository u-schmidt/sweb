/** Find the first literal match using the editor's UTF-16 offsets. */
export function findTextMatch(text: string, query: string): { anchor: number; head: number } | null {
  if (!query) return null;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(escaped, "iu").exec(text);
  return match ? { anchor: match.index, head: match.index + match[0].length } : null;
}
