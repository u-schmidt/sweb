import { editorDraftKey } from "./editorDraft";
import type { CommandFailure } from "./commandError";

export type DraftStatus = "saved" | "pending" | "saving" | "error" | "conflict";
export interface DraftSnapshot {
  body: string;
  status: DraftStatus;
  error: string | CommandFailure | null;
  externalChange: string | null;
  externalRevision: string | null;
  recoveryError: string | null;
  resetVersion: number;
  isSaving: boolean;
}
type StorageBackend = Pick<Storage, "getItem" | "setItem" | "removeItem">;
interface Options {
  storage?: StorageBackend;
  schedule?: typeof setTimeout;
  cancel?: typeof clearTimeout;
}
const PREFIX = "sweb.draft.v1:";

function storedFailure(value: unknown): CommandFailure | null {
  if (value && typeof value === "object" && "code" in value && typeof value.code === "string") {
    return value as CommandFailure;
  }
  return null;
}

/** Whether the file still holds `base`. Reading a file drops its final newline, so
 *  a text saved with one comes back without it. Blank beats or notes have no file. */
function holdsText(base: string, onDisk: string): boolean {
  return onDisk === base || `${onDisk}\n` === base || (!onDisk && !base.trim());
}

/** Owns text independently of mounted editors. One write at a time per identity. */
export class EditorDraft {
  private savedBody: string;
  private observedBody: string;
  private savedRevision: string | null;
  private observedRevision: string | null;
  private deferredObservation: { body: string; revision: string } | null = null;
  private state: DraftSnapshot;
  private listeners = new Set<() => void>();
  private writer: ((body: string, expectedRevision: string | null) => Promise<string | void>) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<boolean> | null = null;
  private savingBody: string | null = null;

  constructor(private key: string, initialBody: string, private options: Options, initialRevision: string | null = null) {
    this.savedBody = initialBody;
    this.savedRevision = initialRevision;
    this.observedRevision = initialRevision;
    this.observedBody = initialBody;
    this.state = { body: initialBody, status: "saved", error: null, externalChange: null, externalRevision: null, recoveryError: null, resetVersion: 0, isSaving: false };
    try {
      const raw = options.storage?.getItem(PREFIX + key);
      if (raw) {
        const recovery = JSON.parse(raw);
        if (typeof recovery.body !== "string" || typeof recovery.base !== "string") throw new Error("Ungültige Entwurfsdaten");
        if (recovery.body === initialBody) options.storage?.removeItem(PREFIX + key);
        if (recovery.body !== initialBody) {
          this.savedBody = recovery.base;
          this.savedRevision = typeof recovery.baseRevision === "string" ? recovery.baseRevision : null;
          this.state = { ...this.state, body: recovery.body, status: "pending", error: typeof recovery.error === "string" ? recovery.error : storedFailure(recovery.error) };
          if (holdsText(recovery.base, initialBody)) this.savedRevision = initialRevision ?? this.savedRevision;
          if (!holdsText(recovery.base, initialBody)) {
            this.state.externalChange = initialBody;
            this.state.externalRevision = initialRevision;
            this.state.status = "conflict";
          } else if (this.state.error) this.state.status = "error";
        }
      }
    } catch (error) { this.state.recoveryError = String(error); }
  }

  snapshot = (): DraftSnapshot => this.state;
  savedRevisionFor(body: string): string | null {
    return this.state.status === "saved" && this.state.body === body ? this.savedRevision : null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  hasWriter(): boolean { return this.writer !== null; }
  configure(writer: (body: string, expectedRevision: string | null) => Promise<string | void>): void {
    const first = this.writer === null;
    this.writer = writer;
    if (first) this.publish({});
  }

  private publish(patch: Partial<DraftSnapshot>, persist = true): void {
    this.state = { ...this.state, ...patch };
    if (persist && this.options.storage) {
      try {
        if (this.state.body === this.savedBody && !this.state.error && this.state.externalChange === null && (this.savingBody === null || this.savingBody === this.state.body)) this.options.storage.removeItem(PREFIX + this.key);
        else this.options.storage.setItem(PREFIX + this.key, JSON.stringify({ body: this.state.body, base: this.savedBody, baseRevision: this.savedRevision, error: this.state.error }));
        this.state.recoveryError = null;
      } catch (error) { this.state.recoveryError = String(error); }
    }
    for (const listener of this.listeners) listener();
  }
  private cancelTimer(): void {
    if (this.timer !== null) (this.options.cancel ?? clearTimeout)(this.timer);
    this.timer = null;
  }
  private schedule(): void {
    this.cancelTimer();
    if (this.state.externalChange !== null) return;
    this.timer = (this.options.schedule ?? setTimeout)(() => {
      this.timer = null;
      return this.flush();
    }, 800);
  }

  edit(body: string): void {
    this.publish({ body, error: null, status: this.state.externalChange !== null ? "conflict" : this.running ? "saving" : body === this.savedBody ? "saved" : "pending" });
    this.schedule();
  }

  /** Observe disk echoes without replacing a dirty or currently-saving draft. */
  observe(body: string, revision: string | null = null): void {
    if (body === this.observedBody && revision === this.observedRevision) return;
    this.observedBody = body;
    this.observedRevision = revision;
    // A watcher may observe our publication before its acknowledgement arrives.
    // Compare that observation with the acknowledged hash before deciding it is ours.
    if (this.running && this.savingBody !== null && revision !== null && revision !== this.savedRevision) {
      this.deferredObservation = { body, revision };
      return;
    }
    if (revision !== null ? revision === this.savedRevision : body === this.savedBody || body === this.state.body || body === this.savingBody) return;
    // Only the metadata changed (a status, an image): the text has nothing to resolve.
    if (revision !== null && this.state.externalChange === null && holdsText(this.savedBody, body)) {
      this.savedRevision = revision;
      this.publish({});
      return;
    }
    if (this.state.body === this.savedBody && !this.running) {
      this.savedBody = body;
      this.savedRevision = revision;
      this.publish({ body, status: "saved", error: null, externalChange: null, externalRevision: null, resetVersion: this.state.resetVersion + 1 });
    } else {
      this.cancelTimer();
      this.publish({ externalChange: body, externalRevision: revision, status: "conflict" });
    }
  }

  private checkDeferredObservation(): void {
    const observed = this.deferredObservation;
    this.deferredObservation = null;
    if (observed && observed.revision !== this.savedRevision) {
      if (holdsText(this.savedBody, observed.body)) { this.savedRevision = observed.revision; return; }
      this.cancelTimer();
      this.publish({ externalChange: observed.body, externalRevision: observed.revision, status: "conflict" });
    }
  }

  adoptExternal(): void {
    const body = this.state.externalChange;
    if (body === null || this.running) return;
    this.cancelTimer(); this.savedBody = body;
    this.savedRevision = this.state.externalRevision;
    this.publish({ body, status: "saved", error: null, externalChange: null, externalRevision: null, resetVersion: this.state.resetVersion + 1 });
  }
  keepLocal(): void {
    if (this.state.externalChange === null || this.running) return;
    this.savedBody = this.state.externalChange;
    this.savedRevision = this.state.externalRevision;
    this.publish({ externalChange: null, externalRevision: null, status: this.state.body === this.savedBody ? "saved" : "pending", error: null });
    this.schedule();
  }

  /** Give up the local text and its recovery copy. */
  discard(): void {
    if (this.running) return;
    this.cancelTimer();
    this.publish({ body: this.savedBody, status: "saved", error: null, externalChange: null, externalRevision: null, resetVersion: this.state.resetVersion + 1 });
  }

  flush(): Promise<boolean> {
    this.cancelTimer();
    if (this.running) return this.running;
    if (this.state.externalChange !== null) return Promise.resolve(false);
    if (this.state.body === this.savedBody && !this.state.error) return Promise.resolve(true);
    // Defer drain one microtask so running is installed before synchronous writer failures.
    this.running = Promise.resolve().then(() => this.drain()).finally(() => { this.running = null; this.publish({ isSaving: false }); });
    return this.running;
  }
  private async drain(): Promise<boolean> {
    while (this.state.body !== this.savedBody || this.state.error !== null) {
      if (this.state.externalChange !== null) return false;
      const body = this.state.body;
      const writer = this.writer;
      const expected = this.savedRevision;
      this.savingBody = body;
      this.publish({ status: "saving", error: null, isSaving: true });
      try {
        if (!writer) throw { code: "no_save_target" };
        const revision = await writer(body, expected);
        this.savedBody = body;
        if (typeof revision === "string") this.savedRevision = revision;
        this.checkDeferredObservation();
        this.publish({ status: this.state.externalChange !== null ? "conflict" : this.state.body === body ? "saved" : "pending", error: null });
      } catch (error) {
        this.cancelTimer();
        this.checkDeferredObservation();
        const legacy = error as { failure?: CommandFailure; kind?: string; message?: string; current?: { body: string; revision: string } } | null;
        const command = storedFailure(legacy?.failure) ?? storedFailure(error);
        const failure = command ?? legacy;
        const current = failure?.kind === "conflict" ? failure.current : null;
        if (this.state.externalChange === null && typeof current?.body === "string" && typeof current.revision === "string"
          && current.revision !== expected && holdsText(this.savedBody, current.body)) {
          // Refused for a metadata change alone: save the same text against the new revision.
          this.savedRevision = current.revision;
          this.publish({ status: this.state.body === this.savedBody ? "saved" : "pending" });
          continue;
        }
        if (failure?.kind === "conflict" && typeof failure.current?.body === "string" && typeof failure.current?.revision === "string") {
          this.publish({ status: "conflict", externalChange: failure.current.body, externalRevision: failure.current.revision, error: null });
        } else {
          this.publish({ status: this.state.externalChange !== null ? "conflict" : "error", error: command ?? legacy?.message ?? String(error) });
        }
        return false;
      } finally { this.savingBody = null; }
    }
    this.cancelTimer();
    return this.state.externalChange === null;
  }
}

export class EditorDraftStore {
  private drafts = new Map<string, EditorDraft>();
  private listeners = new Set<() => void>();
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  unsaved(path: string): { entityKey: string; snapshot: DraftSnapshot }[] {
    return [...this.drafts].flatMap(([key, draft]) => {
      const [storyPath, entityKey] = JSON.parse(key) as [string, string];
      const snapshot = draft.snapshot();
      return storyPath === path && (snapshot.status !== "saved" || snapshot.isSaving) ? [{ entityKey, snapshot }] : [];
    });
  }
  constructor(private options: Options = {}) {}
  /** Explicit app-wide save; unopened recovery copies wait until their writer is configured. */
  async flushStory(path: string): Promise<boolean> {
    const drafts = [...this.drafts].filter(([key, draft]) => JSON.parse(key)[0] === path && draft.hasWriter());
    const results = await Promise.all(drafts.map(([, draft]) => draft.flush()));
    return results.every(Boolean);
  }
  /** Discover recovery copies for existing files and observe watcher updates while away. */
  restoreStory(path: string, bodies: Record<string, string>, revisions: Record<string, string> = {}): void {
    let added = false;
    for (const [entityKey, body] of Object.entries(bodies)) {
      const key = editorDraftKey(path, entityKey);
      const existing = this.drafts.get(key);
      if (existing) { existing.observe(body, revisions[entityKey] ?? null); continue; }
      try {
        if (this.options.storage?.getItem(PREFIX + key)) { this.open(path, entityKey, body, revisions[entityKey] ?? null); added = true; }
      } catch { /* Opening the editor reports recovery storage errors. */ }
    }
    if (added) for (const listener of this.listeners) listener();
  }
  /** Drop the unsaved text of one key; the next opening starts from the file. */
  discard(path: string, entityKey: string): void {
    const key = editorDraftKey(path, entityKey);
    const draft = this.drafts.get(key);
    if (!draft || draft.snapshot().isSaving) return;
    draft.discard();
    this.drafts.delete(key);
    for (const listener of this.listeners) listener();
  }
  /** The draft of a key, if one has been opened. */
  peek(path: string, entityKey: string): EditorDraft | undefined {
    return this.drafts.get(editorDraftKey(path, entityKey));
  }
  open(path: string, entityKey: string, initialBody: string, initialRevision: string | null = null): EditorDraft {
    const key = editorDraftKey(path, entityKey);
    let draft = this.drafts.get(key);
    if (!draft) {
      draft = new EditorDraft(key, initialBody, this.options, initialRevision);
      draft.subscribe(() => { for (const listener of this.listeners) listener(); });
      this.drafts.set(key, draft);
    }
    return draft;
  }
}

function recoveryStorage(): StorageBackend | undefined {
  try { return typeof window === "undefined" ? undefined : window.localStorage; }
  catch { return undefined; }
}
export const editorDraftStore = new EditorDraftStore({ storage: recoveryStorage() });
