/** A ```cull block in an agent answer: a prompt for cull's Generate form,
 *  as described in docs/agent-skills/sweb-cull-prompt. Field names match
 *  cull's POST /api/handoff (sent through the send_to_cull command). */

export interface CullHandoff {
  prompt: string;
  neg_prompt?: string;
  preset?: string;
  origin?: string;
  goal?: string;
  tags?: string[];
  collection?: string;
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

// The block's JSON, or null when it isn't an object with a prompt.
export function parseCullBlock(code: string): CullHandoff | null {
  let raw: unknown;
  try {
    raw = JSON.parse(code);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const prompt = text(v.prompt);
  if (!prompt) return null;
  return {
    prompt,
    neg_prompt: text(v.neg_prompt) ?? text(v.negative_prompt),
    preset: text(v.preset),
    origin: text(v.origin),
    goal: text(v.goal),
    tags: Array.isArray(v.tags) ? v.tags.map(text).filter((t): t is string => Boolean(t)) : undefined,
    collection: text(v.collection),
  };
}
