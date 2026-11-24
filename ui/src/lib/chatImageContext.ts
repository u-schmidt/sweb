/** chatImageContext — the image selected on the Bilder page as chat context:
 *  where it is used in the story and what cull knows about it (prompt,
 *  model, project, collections, stars, AI grade and critique), plus its file
 *  path as the agent sees it, if a path mapping fits. Kept small: it goes
 *  with every message while the image is selected. */

import type { CullImage } from "./cullFilter";
import type { ImageUse } from "./imageUsage";

export interface ChatImage {
  hash: string;
  filename: string;
  // The file in the agent's view (container path); null = unknown.
  agentPath: string | null;
  // True when no path mapping fits: agentPath is then the Mac path, which an
  // agent in a container probably can't open.
  agentPathUnmapped?: boolean;
  uses: ImageUse[];
  cull?: CullImage;
}

const grade = (label: string, score: number | null) => (score != null ? `${label} ${score}` : null);

// The block the agent gets, in German like the rest of the chat context.
export function imageContextText(image: ChatImage): string {
  const lines = [`Ausgewähltes Bild (Bilder-Seite): ${image.filename} (Hash ${image.hash})`];
  if (image.agentPath) {
    lines.push(
      image.agentPathUnmapped
        ? `Bilddatei (Mac-Pfad, kein Pfad-Mapping passt; für dich vermutlich nicht erreichbar): ${image.agentPath}`
        : `Bilddatei für dich: ${image.agentPath}`,
    );
  }
  lines.push(
    image.uses.length
      ? `Verwendet bei: ${image.uses.map((u) => `${u.type} "${u.title}"${u.cover ? " (Cover)" : ""}`).join(", ")}`
      : "In der Story noch nicht verwendet.",
  );
  const c = image.cull;
  if (c) {
    const facts = [
      c.project ? `Projekt ${c.project}` : null,
      c.collections.length ? `Collections ${c.collections.join(", ")}` : null,
      c.rating != null ? `Sterne ${c.rating}/5` : null,
      c.grade != null
        ? `KI-Note ${c.grade}/10` + (() => {
          const parts = [grade("Prompt", c.grade_prompt), grade("Qualität", c.grade_quality), grade("Kohärenz", c.grade_coherence), grade("Hinweis", c.grade_guidance)]
            .filter(Boolean);
          return parts.length ? ` (${parts.join(", ")})` : "";
        })()
        : null,
    ].filter(Boolean);
    if (facts.length) lines.push(`cull: ${facts.join(" · ")}`);
    if (c.prompt) lines.push(`cull-Prompt: ${c.prompt}`);
    if (c.model) lines.push(`Modell: ${c.model}`);
    if (c.critique) lines.push(`KI-Kritik aus cull: ${c.critique}`);
  }
  return lines.join("\n");
}

// One short line for "Kontext für die nächste Nachricht".
export function imageContextSummary(image: ChatImage): string {
  const c = image.cull;
  const facts = [c?.rating != null ? `★${c.rating}` : null, c?.grade != null ? `KI ${c.grade}/10` : null].filter(Boolean);
  return `${image.filename}${facts.length ? ` (${facts.join(", ")})` : ""}`;
}
