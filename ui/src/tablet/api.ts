/** The tablet page's requests to the app on the Mac (see src/tablet.rs). */

export interface TabletScene {
  id: string;
  title: string;
  chapter: string | null;
  // The id of the character whose scene it is, and of everyone present.
  focus: string | null;
  characters: string[];
  // The location's title.
  place: string | null;
  body: string;
  revision: string;
  // What was marked while reading (see lib/remarks.ts); null from an app that has none yet.
  remarks: { body: string; revision: string } | null;
}

export interface TabletStory {
  version: number;
  language: string | null;
  // Identifies the open story; null when none is open.
  story: string | null;
  title: string;
  needs_migration: boolean;
  chapters: { id: string; title: string; order: string[] }[];
  scenes: TabletScene[];
  characters: { id: string; title: string; aliases: string[] }[];
}

export class ApiError extends Error {
  constructor(readonly code: string, readonly current?: { body: string; revision: string }) {
    super(code);
  }
}

const TOKEN = "sweb.tablet.token";
export const isPaired = () => !!localStorage.getItem(TOKEN);

async function request<T>(path: string, { body, signal, timeout = 15_000 }: { body?: unknown; signal?: AbortSignal; timeout?: number } = {}): Promise<T> {
  const stop = new AbortController();
  const abort = () => stop.abort();
  const timer = setTimeout(abort, timeout);
  signal?.addEventListener("abort", abort);
  try {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${localStorage.getItem(TOKEN) ?? ""}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: stop.signal,
    });
    const answer = await response.json();
    if (response.ok) return answer as T;
    if (response.status === 401) localStorage.removeItem(TOKEN);
    throw new ApiError(answer.code ?? "failed", answer.current);
  } catch (error) {
    throw error instanceof ApiError ? error : new ApiError("unreachable");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export async function pair(code: string): Promise<void> {
  const device = /Android/.test(navigator.userAgent) ? "Android" : /iPad|Macintosh/.test(navigator.userAgent) ? "iPad / Mac" : "Browser";
  const { token } = await request<{ token: string }>("/api/pair", { body: { code, device } });
  localStorage.setItem(TOKEN, token);
}

/** The page can be newer than the running app, which then sends no names yet: without
 *  them the text is still there to read. */
export async function loadStory(): Promise<TabletStory> {
  const story = await request<TabletStory>("/api/story");
  return {
    ...story,
    characters: story.characters ?? [],
    scenes: story.scenes.map((s) => ({ ...s, focus: s.focus ?? null, characters: s.characters ?? [], place: s.place ?? null, remarks: s.remarks ?? null })),
  };
}

/** Answers once the story is no longer at `version`, or after a while without a change. */
export const waitForChange = (version: number, signal: AbortSignal) =>
  request<{ version: number }>(`/api/changes?version=${version}`, { signal, timeout: 40_000 });

export const saveScene = (story: string, scene: string, revision: string, body: string) =>
  request<{ revision: string; checkpoint: boolean }>(`/api/scenes/${encodeURIComponent(scene)}`, { body: { story, revision, body } });

/** Changes a scene's remarks, again with the newer ones when others were made meanwhile. */
export async function saveRemarks(story: string, scene: string, known: { body: string; revision: string }, change: (body: string) => string) {
  let { body, revision } = known;
  for (let attempt = 0; ; attempt++) {
    const next = change(body);
    try {
      const saved = await request<{ revision: string }>(`/api/scenes/${encodeURIComponent(scene)}/remarks`, { body: { story, revision, body: next } });
      return { body: next, revision: saved.revision };
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "conflict" || !error.current || attempt === 3) throw error;
      ({ body, revision } = error.current);
    }
  }
}
