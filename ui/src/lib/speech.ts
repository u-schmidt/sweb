/** speech — reading a text aloud: the text in pieces, each spoken by the backend
 *  and played in turn. Only a stretch around the current place is kept, so that a
 *  whole chapter does not sit in memory as sound. */

import { parseBeat } from "./inlineBeats";

/** A paragraph of a scene, found by its words rather than its position: the text
 *  with its beats, the one without them and one edited meanwhile all have it. */
export interface Place {
  scene: string;
  text: string;
  // How many paragraphs with the same words come before it.
  nth: number;
}

export interface Piece {
  text: string;
  // Silence after it, in seconds.
  pause: number;
  // The text it belongs to, as shown while it is read.
  label: string;
  place: Place | null;
}

export interface Section {
  label: string;
  text: string;
  // The scene the text is of, so that its views can show what is being read.
  scene?: string;
  // Only this part of the text is read.
  from?: number;
  to?: number;
}

const WITHIN_PARAGRAPH = 0.2;
const PARAGRAPH = 0.45;
const DIVIDER = 1.4;

// A paragraph longer than this is read in parts; the first part is short, so that
// reading starts soon.
const MOST = 700;
const FIRST = 220;

const isDivider = (line: string) => /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line);

/** A line as it is heard: Markdown's marks and Obsidian's comments left out. */
export function plain(line: string): string {
  return line
    .replace(/%%.*?%%/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/^\s*(?:#{1,6}|>+|[-*+])\s+/, "")
    .replace(/(\*\*\*|\*\*|\*|~~|`)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}_])(__?)(\S(?:.*?\S)?)\2(?![\p{L}\p{N}_])/gu, "$1$3")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cuts a paragraph after sentences where it is too long, else between words. */
function parts(text: string, first: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > (out.length ? MOST : first)) {
    const limit = out.length ? MOST : first;
    const window = rest.slice(0, limit + 1);
    let cut = 0;
    for (const end of window.matchAll(/[.!?…]+["“”«»‹›’')]*\s/g)) cut = end.index + end[0].length;
    if (!cut) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = limit;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** The sections in pieces. A piece never crosses a paragraph; every line is one,
 *  as in the preview. */
export function pieces(sections: Section[]): Piece[] {
  const out: Piece[] = [];
  const breakHere = () => { if (out.length) out[out.length - 1].pause = DIVIDER; };
  for (const { label, text, scene, from = 0, to = text.length } of sections) {
    breakHere();
    const seen = new Map<string, number>();
    let start = 0;
    for (const line of text.split("\n")) {
      const begin = start;
      start += line.length + 1;
      const whole = line.trim();
      const nth = seen.get(whole) ?? 0;
      seen.set(whole, nth + 1);
      if (begin + line.length < from || begin >= to || parseBeat(line)) continue;
      if (isDivider(line)) {
        breakHere();
        continue;
      }
      const heard = plain(line.slice(Math.max(0, from - begin), to - begin));
      if (!/[\p{L}\p{N}]/u.test(heard)) continue;
      const place = scene === undefined ? null : { scene, text: whole, nth };
      const cut = parts(heard, out.length ? MOST : FIRST);
      cut.forEach((part, i) => out.push({ text: part, pause: i < cut.length - 1 ? WITHIN_PARAGRAPH : PARAGRAPH, label, place }));
    }
  }
  return out;
}

/** The line of `text` (0-based) that `place` means, or -1 where it is gone. */
export function placeLine(text: string, place: Place): number {
  let seen = 0;
  return text.split("\n").findIndex((line) => line.trim() === place.text && seen++ === place.nth);
}

/** What to read of a text being written: the selection, else from the sentence at
 *  the cursor on, else (cursor at the end) all of it. */
export function rangeToRead(text: string, selection: { anchor: number; head: number } | undefined): { from: number; to: number } {
  const all = { from: 0, to: text.length };
  if (!selection) return all;
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  if (from !== to) return { from, to };
  if (!text.slice(from).trim()) return all;
  const line = text.lastIndexOf("\n", from - 1) + 1;
  let start = line;
  for (const end of text.slice(line, from).matchAll(/[.!?…]+["“”«»‹›’')]*\s+/g)) start = line + end.index + end[0].length;
  return { from: start, to: text.length };
}

/** The sound with `pause` seconds of silence at its end, however much it came with,
 *  and with its sizes written in: one sent while it was made does not know them, and
 *  a player may then not jump in it. Null where it is no 16-bit WAV. */
export function shapeWav(wav: ArrayBuffer, pause: number): { wav: ArrayBuffer; seconds: number } | null {
  const view = new DataView(wav);
  const tag = (at: number) => String.fromCharCode(...new Uint8Array(wav, at, 4));
  if (wav.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let rate = 0;
  let frame = 0;
  for (let at = 12; at + 8 <= wav.byteLength; ) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === "fmt " && at + 24 <= wav.byteLength) {
      if (view.getUint16(at + 22, true) !== 16) return null;
      rate = view.getUint32(at + 12, true);
      frame = view.getUint16(at + 20, true);
    }
    if (tag(at) === "data") {
      if (!rate || !frame) return null;
      const start = at + 8;
      const samples = Math.floor(Math.min(size, wav.byteLength - start) / 2);
      let last = samples - 1;
      while (last >= 0 && Math.abs(view.getInt16(start + last * 2, true)) < 300) last--;
      const frames = Math.ceil(((last + 1) * 2) / frame) + Math.round(rate * pause);
      const bytes = frames * frame;
      const out = new Uint8Array(start + bytes);
      out.set(new Uint8Array(wav, 0, Math.min(wav.byteLength, start + samples * 2, start + bytes)));
      const head = new DataView(out.buffer);
      head.setUint32(4, out.byteLength - 8, true);
      head.setUint32(at + 4, bytes, true);
      return { wav: out.buffer, seconds: frames / rate };
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** Seconds as a clock says them: 3:07, 1:02:09. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor(s / 60) % 60;
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(s % 60)}`;
}

export type Speak = (text: string) => Promise<ArrayBuffer>;

export type Problem = { kind: "empty" } | { kind: "playback" } | { kind: "source"; message: string };

export interface Reading {
  // What is being read, as its starter named it; null when nothing is.
  what: string | null;
  label: string;
  // The paragraph being read; the same object for all its pieces.
  place: Place | null;
  // Seconds from the beginning, and all of them; guessed until `exact`.
  at: number;
  total: number;
  exact: boolean;
  // Waiting for a piece to be spoken.
  waiting: boolean;
  paused: boolean;
  // Why reading ended, if it went wrong.
  problem: Problem | null;
}

const IDLE: Reading = { what: null, label: "", place: null, at: 0, total: 0, exact: false, waiting: false, paused: false, problem: null };

// Seconds a character takes, until the voice has shown its own pace.
const PACE = 0.065;
// Seconds of sound prepared beyond the current piece.
const AHEAD = 60;
// Pieces kept behind it, for a short jump back.
const BEHIND = 3;

/** Reads one thing at a time; starting another ends the one before. */
export class Reader {
  private state: Reading = IDLE;
  private listeners = new Set<() => void>();
  // Counts readings: what was spoken for an earlier one is dropped.
  private run = 0;
  // Counts places played from: a jump ends the one before.
  private playing = 0;
  private speak: Speak;
  private list: Piece[] = [];
  private lengths: number[] = [];
  private known = new Set<number>();
  private sounds = new Map<number, ArrayBuffer>();
  private current = 0;
  private filling = 0;
  private wake: (() => void) | null = null;
  private sound: { audio: HTMLAudioElement; end: (played: boolean) => void } | null = null;

  constructor(private usual: Speak) {
    this.speak = usual;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;

  private set(change: Partial<Reading>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }

  start(what: string, sections: Section[], speak: Speak = this.usual) {
    this.stop();
    this.list = pieces(sections);
    if (!this.list.length) return this.set({ problem: { kind: "empty" } });
    this.speak = speak;
    this.lengths = this.list.map((piece) => piece.text.length * PACE + piece.pause);
    this.set({ ...IDLE, what, label: this.list[0].label, total: this.begins(this.list.length), waiting: true });
    void this.playFrom(0, 0);
  }

  private begins(index: number) {
    let sum = 0;
    for (let i = 0; i < index; i++) sum += this.lengths[i];
    return sum;
  }

  private nextMissing(): number | null {
    let ahead = 0;
    for (let i = this.current; i < this.list.length && (i <= this.current + 1 || ahead < AHEAD); i++) {
      if (!this.sounds.has(i)) return i;
      if (i > this.current) ahead += this.lengths[i];
    }
    return null;
  }

  /** Has the pieces around the current one spoken, one after another. */
  private async fill() {
    const run = this.run;
    if (this.filling === run) return;
    this.filling = run;
    for (let i = this.nextMissing(); i !== null; i = this.nextMissing()) {
      let answer: ArrayBuffer;
      try {
        answer = await this.speak(this.list[i].text);
      } catch (error) {
        if (run !== this.run) return;
        this.filling = 0;
        // One further ahead is tried again when its turn comes.
        if (!this.sounds.has(this.current)) {
          if (i === this.current) this.fail({ kind: "source", message: String(error) });
          else void this.fill();
        }
        return;
      }
      if (run !== this.run) return;
      this.keep(i, answer);
    }
    this.filling = 0;
  }

  private keep(index: number, answer: ArrayBuffer) {
    const shaped = shapeWav(answer, this.list[index].pause);
    this.sounds.set(index, shaped?.wav ?? answer);
    if (shaped) this.lengths[index] = shaped.seconds;
    this.known.add(index);
    // The guesses for the rest follow the voice's pace.
    let seconds = 0;
    let chars = 0;
    for (const i of this.known) {
      seconds += this.lengths[i] - this.list[i].pause;
      chars += this.list[i].text.length;
    }
    this.list.forEach((piece, i) => {
      if (!this.known.has(i)) this.lengths[i] = piece.text.length * (seconds / chars) + piece.pause;
    });
    this.set({ total: this.begins(this.list.length), exact: this.known.size === this.list.length });
    if (index === this.current) this.wake?.();
  }

  /** Plays from piece `from` on, beginning at `share` of its length. */
  private async playFrom(from: number, share: number) {
    const playing = ++this.playing;
    this.halt();
    for (let i = from; i < this.list.length; i++) {
      this.current = i;
      for (const kept of [...this.sounds.keys()]) {
        if (kept < i - BEHIND || (kept > i + 1 && this.begins(kept) - this.begins(i) > 2 * AHEAD)) this.sounds.delete(kept);
      }
      this.set({ label: this.list[i].label, place: this.list[i].place });
      void this.fill();
      if (!this.sounds.has(i)) {
        this.set({ waiting: true });
        await new Promise<void>((wake) => { this.wake = wake; });
        if (playing !== this.playing) return;
      }
      this.set({ waiting: false });
      const played = await this.play(i, i === from ? share : 0);
      if (playing !== this.playing) return;
      if (!played) return this.fail({ kind: "playback" });
    }
    this.stop();
  }

  /** Whether the piece could be played; also ends when it is halted. */
  private play(index: number, share: number): Promise<boolean> {
    return new Promise((done) => {
      const url = URL.createObjectURL(new Blob([this.sounds.get(index)!], { type: "audio/wav" }));
      const audio = new Audio(url);
      const end = (played: boolean) => {
        if (this.sound?.audio !== audio) return;
        this.sound = null;
        audio.onended = audio.onerror = audio.ontimeupdate = null;
        audio.pause();
        URL.revokeObjectURL(url);
        done(played);
      };
      this.sound = { audio, end };
      if (share > 0) {
        audio.addEventListener("loadedmetadata", () => { audio.currentTime = share * this.lengths[index]; }, { once: true });
      }
      audio.ontimeupdate = () => this.set({ at: this.begins(index) + audio.currentTime });
      audio.onended = () => end(true);
      audio.onerror = () => end(false);
      this.set({ at: this.begins(index) + share * this.lengths[index], paused: false });
      audio.play().catch(() => { if (!this.state.paused) end(false); });
    });
  }

  private halt() {
    this.sound?.end(true);
    this.wake?.();
    this.wake = null;
  }

  /** Goes on reading `seconds` after the beginning. */
  seek(seconds: number) {
    if (!this.state.what) return;
    const to = Math.min(Math.max(0, seconds), this.begins(this.list.length) - 0.05);
    let i = 0;
    while (i < this.list.length - 1 && this.begins(i + 1) <= to) i++;
    this.set({ at: to });
    void this.playFrom(i, (to - this.begins(i)) / this.lengths[i]);
  }

  pause() {
    if (!this.sound || this.state.paused) return;
    this.set({ paused: true });
    this.sound.audio.pause();
  }

  resume() {
    if (!this.sound || !this.state.paused) return;
    const { audio, end } = this.sound;
    this.set({ paused: false });
    audio.play().catch(() => { if (!this.state.paused) end(false); });
  }

  private fail(problem: Problem) {
    this.stop();
    this.set({ problem });
  }

  /** Ends the reading, or clears the message about why it ended. */
  stop() {
    this.run++;
    this.playing++;
    this.halt();
    this.list = [];
    this.lengths = [];
    this.known.clear();
    this.sounds.clear();
    if (this.state !== IDLE) {
      this.state = IDLE;
      this.listeners.forEach((listener) => listener());
    }
  }
}
