import { useTranslation } from "react-i18next";
/** ChatPanel — Chat-Tab-Inhalt im globalen SidePanel (siehe dort), der über
 *  den Hermes-API-Server (Port 8643) mit dem Agenten spricht. Nutzt die
 *  Settings (api_base_url + api_key), die in der SettingsPage hinterlegt
 *  werden. Immer als "Chat"-Tab verfügbar, in allen Sichten.
 *
 *  Sessions werden PRO STORY gespeichert (list_chat_sessions/save_chat_session/
 *  delete_chat_session, siehe chat_sessions_path in src-tauri/src/lib.rs) —
 *  echte, wechselbare Unterhaltungen statt einem einzigen globalen Slot, der
 *  bei "Neu" überschrieben wurde. Deshalb lebt der gesamte Session-Zustand
 *  jetzt HIER (nicht mehr in App.tsx) — die Persistenz-Quelle ist die Datei,
 *  ein Remount beim Panel-Öffnen lädt exakt denselben Stand erneut.
 *
 *  Streaming über /v1/runs — Live-Chunks (chat-delta-Event), Stoppuhr,
 *  Abbrechen (stop_chat), Abbruch beim Schließen. */

import { CommandError, commandErrorMessage, type CommandFailure } from "../lib/commandError";
import { useEffect, useRef, useState } from "react";
import { invoke, listen } from "../runtime/tauri";
import { Bot, Send, Loader2, Plus, Square, ChevronDown, Trash2, RotateCcw } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import ConfirmDeleteInline from "./shared/ConfirmDeleteInline";
import EntityDiffView, { type EntityDiff } from "./chat/EntityDiffView";
import CullHandoffCard, { type CullChoices } from "./chat/CullHandoffCard";
import { SETTINGS_SAVED_EVENT } from "../lib/settingsEvents";

export type Message = {
  role: "user" | "assistant";
  content: string;
  // Volle Commit-ID des Checkpoints unmittelbar VOR diesem Turn (siehe
  // checkpoint() weiter unten). Nur auf User-Nachrichten gesetzt, und nur,
  // sobald der zugehörige git_checkpoint-Aufruf zurückkam — steuert, ob der
  // Wiederherstellen-Button neben dieser Nachricht erscheint.
  checkpoint_before?: string;
  // Volle Commit-ID des Checkpoints unmittelbar NACH diesem Turn — zusammen
  // mit checkpoint_before die Grenzen für den "Was hat sich geändert"-Diff.
  checkpoint_after?: string;
  // Cached Ergebnis von git_diff_turn, sobald beide Checkpoint-IDs feststehen.
  entity_changes?: EntityDiff[];
};

interface CommitSummary {
  id: string;
  short_id: string;
  timestamp: number;
}

interface ChatSession {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  messages: Message[];
}

interface ChatStore {
  active_session_id: string;
  sessions: ChatSession[];
}

type HistoryFailure = string | CommandFailure;

function historyFailure(error: unknown): HistoryFailure {
  return error instanceof CommandError ? error.failure : String(error);
}

// Eine frisch geöffnete Chat-Ansicht wartet auch auf Schreibvorgänge der
// vorherigen Ansicht, bevor sie den Verlauf derselben Story erneut lädt.
const historyWrites = new Map<string, Promise<void>>();
function queueHistoryWrite(path: string, write: () => Promise<void>) {
  const pending = Promise.resolve(historyWrites.get(path)).then(write);
  historyWrites.set(path, pending);
  const forget = () => {
    if (historyWrites.get(path) === pending) historyWrites.delete(path);
  };
  void pending.then(forget, forget);
}

let nextRun = 0;

function freshSessionId(): string {
  return `chat-${Date.now()}`;
}

// Session-Titel aus der ersten User-Nachricht ableiten (gekürzt) — keine
// manuelle Benennung in v1, das Feld existiert aber schon für später.
function deriveTitle(messages: Message[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return "";
  const text = firstUser.content.trim().replace(/\s+/g, " ");
  if (!text) return "";
  return text.length > 48 ? text.slice(0, 48) + "…" : text;
}

// Ältere Versionen haben den deutschen Platzhalter als Titel gespeichert.
// Leer behandeln, damit die Anzeige übersetzt wird und der nächste Turn
// den Titel aus der ersten Nachricht ableiten kann.
const LEGACY_UNTITLED = "Neue Unterhaltung";
function withoutLegacyTitle(session: ChatSession): ChatSession {
  return session.title === LEGACY_UNTITLED ? { ...session, title: "" } : session;
}

// Inaktivitäts-Timeout (siehe armStallTimeout/handleStall) — wird bei jedem
// chat-delta neu gestartet, ist also KEINE feste Obergrenze pro Turn, sondern
// die maximal erlaubte Funkstille. Der Agent macht bei vielen Turns ausgiebig
// Tool-Calls (Datei-Suche/-Lese/-Patch-Runden), die legitim mehrere Minuten
// dauern können — ein flacher 90s-Gesamt-Timeout hat solche (durchgehend
// aktiven!) Turns regelmäßig mittendrin abgewürgt. Jetzt, wo der Timeout den
// Run bei Auslösung auch serverseitig stoppt (statt ihn nur clientseitig
// aufzugeben, siehe run_id-Filterung oben) und einen bereits gestreamten
// Teiltext nicht mehr verwirft, ist ein großzügigerer Wert unproblematisch —
// er dient nur noch als echtes "Agent antwortet gar nicht mehr"-Netz.
const SEND_TIMEOUT_MS = 5 * 60 * 1000;

export default function ChatPanel({
  context,
  contextSummary,
  contextDetails,
  storyPath,
  input,
  onInputChange: setInput,
  blocked,
}: {
  // Rendert als EIN Tab-Inhalt im gemeinsamen SidePanel — kein eigenes
  // Aside/eigene Breite/eigenes Sichtbarkeits-Prop mehr hier; Sichtbarkeit
  // ist einfach "ist der Chat-Tab gerade ausgewählt", von SidePanel über
  // die pro Sicht gemerkte Tab-Auswahl entschieden. Der Composer lebt im
  // SidePanel und überlebt einen Wechsel zu einem anderen Werkzeug.
  context: string;
  contextSummary: string[];
  contextDetails: string;
  input: string;
  onInputChange: (value: string) => void;
  // Why no message can be sent right now, or null.
  blocked: string | null;
  // Story, der die Sessions gehören (siehe Kommentar oben) — leer, wenn
  // (noch) keine Story geladen ist; Persistenz ist dann deaktiviert
  // (Sessions bleiben rein im Speicher dieses Panels).
  storyPath: string;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<
    { key: "chat.partial" | "chat.timeout" } | { failure: CommandFailure } | { detail: string } | null
  >(null);
  const errorCode = error && ("failure" in error ? error.failure.code : "key" in error ? "chat_request_timeout" : null);
  // Nachrichten-Index, für den gerade die Wiederherstellen-Bestätigung
  // eingeblendet ist bzw. ein git_restore läuft.
  const [confirmRestoreIndex, setConfirmRestoreIndex] = useState<number | null>(null);
  const [restoringIndex, setRestoringIndex] = useState<number | null>(null);
  // Ab wie vielen Nachrichten die "Neue Session empfohlen"-Warnung erscheint
  // (aus den Settings, Default 20).
  const [warningThreshold, setWarningThreshold] = useState<number>(20);
  const [elapsed, setElapsed] = useState(0); // Stoppuhr in Sekunden
  const [streamText, setStreamText] = useState<string | null>(null); // laufender Stream

  // ── Sessions ──
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [historyLoad, setHistoryLoad] = useState<{ path: string; error: HistoryFailure | null }>({ path: "", error: null });
  const historyLoading = !!storyPath && historyLoad.path !== storyPath;
  const readError = storyPath && !historyLoading ? historyLoad.error : null;
  const [saveErrors, setSaveErrors] = useState(() => new Map<string, HistoryFailure>());
  const saveError = storyPath && !historyLoading ? saveErrors.values().next().value : undefined;
  const [retryingHistory, setRetryingHistory] = useState(false);
  const [reloadingHistory, setReloadingHistory] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const switcherRef = useRef<HTMLDivElement>(null);
  // Session-Suche im Umschalter: nicht durchsuchte Liste wird auf die
  // zuletzt aktiven SESSION_LIST_CAP Sessions gekappt (mit Aufklapp-Option),
  // damit die Liste beim Wachsen nicht endlos scrollt — "+ Neue Unterhaltung"
  // sitzt ohnehin schon außerhalb des scrollbaren Bereichs (siehe unten).
  const [sessionSearch, setSessionSearch] = useState("");
  const [showAllSessions, setShowAllSessions] = useState(false);
  useEffect(() => {
    if (!switcherOpen) {
      setSessionSearch("");
      setShowAllSessions(false);
    }
  }, [switcherOpen]);
  // Der Chat-Done-Listener wird einmalig (Mount) registriert und würde sonst
  // eine veraltete activeSessionId aus seinem Erst-Render-Closure sehen —
  // die Ref hält immer den aktuellen Wert.
  const activeSessionIdRef = useRef(activeSessionId);
  // Dieselbe Story-über-Zeit-Problematik gilt für storyPath: die Chat-Done-
  // Listener-Closure entsteht einmalig beim Mount (siehe SSE-Effect unten) —
  // öffnet der Nutzer den Chat, BEVOR eine Story geladen ist, und lädt dann
  // eine, würde persistSession() sonst für immer den leeren storyPath vom
  // Mount-Zeitpunkt sehen und Antworten stillschweigend nicht speichern.
  const storyPathRef = useRef(storyPath);
  const runIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (storyPathRef.current !== storyPath && runIdRef.current) cancel();
    storyPathRef.current = storyPath;
  }, [storyPath]);
  // applyMessages() braucht den JEWEILS AKTUELLEN sessions-Stand synchron
  // (nicht erst nach dem nächsten Render) — siehe applyMessages weiter unten.
  const sessionsRef = useRef<ChatSession[]>(sessions);
  // Generation der SSE-Listener-Registrierung (siehe der Effect weiter unten,
  // der sie hochzählt) — schützt vor doppelt verarbeiteten Events, wenn der
  // Effect mehrfach läuft (React StrictMode im Dev-Modus), bevor die vorige
  // Registrierung fertig abgemeldet ist.
  const generationRef = useRef(0);
  // Index der User-Nachricht des aktuell laufenden Turns (siehe send()) —
  // gebraucht, damit die drei Turn-Ende-Pfade (chat-done/chat-failed/
  // handleStall) wissen, welche Nachricht sie mit checkpoint_after markieren
  // sollen.
  const turnMessageIndexRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Flag, die beim Senden / Session-Wechsel / initialen Laden gesetzt wird:
  // erzwingt beim nächsten Scroll-Effect einen Sprung ans Ende — auch wenn
  // der Nutzer gerade NICHT am unteren Rand ist. Der sanfte nearBottom-Scroll
  // fürs Streaming bleibt davon unberührt (nutzerfreundlich beim Lesen
  // älterer Antworten); explizite Aktionen sollen dagegen immer nach unten.
  const forceScrollRef = useRef(false);
  // scrollt die Nachrichtenliste immer ans Ende, egal wo der Nutzer steht.
  function scrollToBottom() {
    forceScrollRef.current = true;
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight });
  }
  // Ob der Nutzer NICHT am unteren Rand ist → dann den "Nach unten"-Button
  // einblenden. Wird über onScroll aktualisiert (manuelle Scrolls) und im
  // Scroll-Effekt (automatische Sprünge ans Ende setzen ihn zurück).
  const [showScrollDown, setShowScrollDown] = useState(false);
  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setShowScrollDown(!nearBottom);
  }
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Hält den aktuell akkumulierten Stream-Text, damit die Event-Callbacks
  // (chat-done) ihn als finale Antwort in den Verlauf schreiben können.
  const streamTextRef = useRef("");
  // Fallback-Timeout: falls kein chat-done/chat-failed ankommt (z.B. Event
  // verloren), wird busy nach 90s trotzdem beendet, damit die UI nicht ewig
  // auf "Agent denkt…" hängen bleibt.
  const sendTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const messages = activeSession?.messages ?? [];

  // Sessions laden, sobald (oder wann immer) eine Story-Story bekannt ist.
  // Ohne storyPath bleibt die Session rein lokal (kein Roundtrip möglich).
  useEffect(() => {
    let cancelled = false;
    sessionsRef.current = [];
    setSessions([]);
    activeSessionIdRef.current = "";
    setActiveSessionId("");
    setHistoryLoad({ path: "", error: null });
    setSaveErrors(new Map());
    setRetryingHistory(false);
    setReloadingHistory(false);
    if (!storyPath) return;

    async function loadHistory() {
      try {
        await historyWrites.get(storyPath);
        if (cancelled) return;
        const store = await invoke<ChatStore>("list_chat_sessions", { storyPath });
        if (cancelled) return;
        sessionsRef.current = (store.sessions ?? []).map(withoutLegacyTitle);
        setSessions(sessionsRef.current);
        activeSessionIdRef.current = store.active_session_id ?? "";
        setActiveSessionId(activeSessionIdRef.current);
        setHistoryLoad({ path: storyPath, error: null });
      } catch (error) {
        if (!cancelled) setHistoryLoad({ path: storyPath, error: historyFailure(error) });
      }
    }
    void loadHistory();
    return () => { cancelled = true; };
  }, [storyPath]);

  // Popover schließen bei Klick außerhalb (wie MultiEntityPickerField/FilterDropdown).
  useEffect(() => {
    if (!switcherOpen) return;
    function onDocClick(e: MouseEvent) {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
        setConfirmDeleteId(null);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [switcherOpen]);

  // Bei neuen Nachrichten / Stream nach unten scrollen — aber NUR wenn der
  // Nutzer bereits unten ist (oder kurz davor). Sonst wird er beim Lesen einer
  // älteren Antwort durch jedes Stream-Delta nach unten gerissen. Ein explizit
  // gesetztes forceScrollRef (Senden, Session-Wechsel, initiales Laden) überspringt
  // diese Bedingung und springt immer ans Ende.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (forceScrollRef.current) {
      forceScrollRef.current = false;
      el.scrollTo({ top: el.scrollHeight });
      setShowScrollDown(false);
      return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (nearBottom) el.scrollTo({ top: el.scrollHeight });
    setShowScrollDown(!nearBottom);
  }, [messages, busy, streamText]);

  // Beim Wechsel der aktiven Session (Initial-Load, Wechsel, Neue
  // Unterhaltung) immer ans Ende springen. Wenn die messages noch leer sind
  // (effect feuert bevor die Sessions geladen sind), ist der Sprung ein
  // No-op — der zweite Lauf nach dem Laden erledigt den Rest.
  useEffect(() => {
    if (!activeSessionId) return;
    scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId]);

  // Session-Warnungs-Schwelle + Extra-Instructions aus den Settings laden
  // (Defaults: 20 / leer).
  const [instructionsExtra, setInstructionsExtra] = useState<string>("");
  const [model, setModel] = useState<string | null>(null);
  // cull (optional): when it is switched on, the agent may answer with
  // ```cull blocks (prompts for cull's Generate form), shown as cards with a
  // send button. cull's preset names go into the context so the agent can
  // name one; null = not known (cull off or its database unreadable).
  const [cullEnabled, setCullEnabled] = useState(false);
  const [cullChoices, setCullChoices] = useState<CullChoices | null>(null);
  useEffect(() => {
    const load = () => invoke<{
      chat_session_warning_threshold?: number | null;
      agent_instructions_extra?: string | null;
      model?: string | null;
      cull_enabled?: boolean;
      cull_db_path?: string | null;
      image_pool_path?: string | null;
    }>("load_settings")
      .then(async (s) => {
        const t = s?.chat_session_warning_threshold;
        if (typeof t === "number" && t > 0) setWarningThreshold(t);
        setInstructionsExtra(s?.agent_instructions_extra ?? "");
        setModel(s?.model ?? null);
        setCullEnabled(Boolean(s?.cull_enabled));
        if (!s?.cull_enabled) {
          setCullChoices(null);
          return;
        }
        const dbPath = s.cull_db_path?.trim()
          || (s.image_pool_path ? await invoke<string | null>("suggest_cull_database", { poolPath: s.image_pool_path }) : null);
        setCullChoices(dbPath ? await invoke<CullChoices>("load_cull_choices", { dbPath }).catch(() => null) : null);
      })
      .catch(() => {});
    load();
    window.addEventListener(SETTINGS_SAVED_EVENT, load);
    return () => window.removeEventListener(SETTINGS_SAVED_EVENT, load);
  }, []);

  // Auf SSE-Events vom Backend lauschen.
  useEffect(() => {
    // Registrierungs-"Generation" statt nur eines active-Flags: listen() ist
    // async (Tauri-IPC-Roundtrip), und unter React StrictMode (Dev) läuft
    // dieser Effect mount→cleanup→mount hintereinander, BEVOR die erste
    // Registrierung überhaupt zurückkommt. Ein reines active-Flag verlässt
    // sich darauf, dass der spätere unlisten()-Aufruf rechtzeitig vor dem
    // ersten Event greift — tut er das nicht (Tauri-seitige Registrierung ist
    // bereits scharf, bevor die JS-Promise mit der unlisten-Funktion
    // zurückkommt), verarbeiten kurzzeitig ZWEI Listener-Sets dieselben
    // Events, und jedes Zeichen erscheint doppelt (genau das gemeldete
    // Symptom). Die Generation macht das zeitpunktunabhängig: der Handler
    // selbst prüft bei JEDEM Event, ob er noch die aktuelle (letzte)
    // Registrierung ist -- eine veraltete (erste) Registrierung wird so
    // wirkungslos, auch falls ihr unlisten() noch nicht durchgelaufen ist.
    generationRef.current += 1;
    const myGeneration = generationRef.current;
    let unlistenDelta: (() => void) | null = null;
    let unlistenDone: (() => void) | null = null;
    let unlistenFailed: (() => void) | null = null;

    const setup = async () => {
      const [a, b, c] = await Promise.all([
        // Jedes Event trägt die run_id, für die es bestimmt ist (siehe
        // start_chat in src-tauri/src/lib.rs). Ohne den Abgleich gegen
        // runIdRef würde ein verlassener Run (90s-Timeout abgelaufen, aber
        // Hermes rechnet serverseitig weiter) seine späten Events noch in die
        // AKTUELLE Unterhaltung schreiben — verwechselbar mit einer echten,
        // aber falsch zugeordneten Antwort.
        listen<{ runId: string; delta: string }>("chat-delta", (e) => {
          if (myGeneration !== generationRef.current) return;
          if (e.payload.runId !== runIdRef.current) return;
          streamTextRef.current += e.payload.delta;
          setStreamText(streamTextRef.current);
          // Jedes echte Lebenszeichen verschiebt den Inaktivitäts-Timer neu
          // nach hinten (siehe armStallTimeout) — sonst würde ein Turn, der
          // die ganze Zeit sichtbar Text streamt, trotzdem nach fester
          // Gesamtdauer abbrechen.
          armStallTimeout();
        }),
        listen<{ runId: string }>("chat-done", (e) => {
          if (myGeneration !== generationRef.current) return;
          if (e.payload.runId !== runIdRef.current) return;
          const sessionId = activeSessionIdRef.current;
          const turnIdx = turnMessageIndexRef.current;
          const final = streamTextRef.current.trim();
          streamTextRef.current = "";
          setStreamText(null);
          setBusy(false);
          runIdRef.current = null;
          stopTimer();
          if (final) applyMessages(sessionId, (m) => [...m, { role: "assistant", content: final }]);
          checkpoint("Nach Agent-Antwort").then((summary) => {
            if (summary && turnIdx !== null) {
              patchMessage(sessionId, turnIdx, { checkpoint_after: summary.id });
              maybeComputeDiff(sessionId, turnIdx);
            }
          });
        }),
        listen<{ runId: string; failure: CommandFailure }>("chat-failed", (e) => {
          if (myGeneration !== generationRef.current) return;
          if (e.payload.runId !== runIdRef.current) return;
          const sessionId = activeSessionIdRef.current;
          const turnIdx = turnMessageIndexRef.current;
          const partial = streamTextRef.current.trim();
          streamTextRef.current = "";
          setStreamText(null);
          setBusy(false);
          runIdRef.current = null;
          stopTimer();
          if (partial) {
            applyMessages(sessionId, (m) => [
              ...m,
              { role: "assistant", content: partial + `\n\n*(${i18n.t("chat.partialFailureNote")})*` },
            ]);
          }
          setError({ failure: e.payload.failure });
          checkpoint("Nach fehlgeschlagener Agent-Antwort").then((summary) => {
            if (summary && turnIdx !== null) {
              patchMessage(sessionId, turnIdx, { checkpoint_after: summary.id });
              maybeComputeDiff(sessionId, turnIdx);
            }
          });
        }),
      ]);
      if (myGeneration !== generationRef.current) {
        // Eine neuere Registrierung hat inzwischen übernommen (siehe oben) --
        // diese hier sofort wieder abmelden statt sie aktiv zu lassen.
        a();
        b();
        c();
        return;
      }
      unlistenDelta = a;
      unlistenDone = b;
      unlistenFailed = c;
    };
    setup();
    return () => {
      unlistenDelta?.();
      unlistenDone?.();
      unlistenFailed?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (sendTimeoutRef.current) {
      clearTimeout(sendTimeoutRef.current);
      sendTimeoutRef.current = null;
    }
  }

  // (Re)startet den Inaktivitäts-Timer. Läuft SEND_TIMEOUT_MS lang KEIN
  // einziges Delta mehr auf, gilt der Run als hängengeblieben. Wird bei jedem
  // chat-delta neu gestartet (siehe SSE-Effect oben) statt nur einmal beim
  // Senden gesetzt — sonst hätte jeder Turn eine feste Gesamtdauer-Obergrenze,
  // die ein aktiv (aber lange) streamender Agent trotz durchgehender
  // Lebenszeichen irgendwann reißt.
  function armStallTimeout() {
    if (sendTimeoutRef.current) clearTimeout(sendTimeoutRef.current);
    sendTimeoutRef.current = setTimeout(handleStall, SEND_TIMEOUT_MS);
  }

  // Der Run gilt als hängengeblieben (keine Aktivität mehr) — serverseitig
  // stoppen und die UI zurücksetzen. Ein bereits gestreamter Teiltext ist
  // real und wird NICHT verworfen (das war der eigentliche Bug: die alte
  // Variante leerte streamTextRef einfach und zeigte nur den Fehler) —
  // stattdessen landet er als Nachricht im Verlauf, markiert als abgebrochen.
  function handleStall() {
    console.warn(`[chat] Keine Aktivität seit ${SEND_TIMEOUT_MS / 1000}s — busy wird zurückgesetzt`);
    const sessionId = activeSessionIdRef.current;
    const turnIdx = turnMessageIndexRef.current;
    const staleRunId = runIdRef.current;
    runIdRef.current = null;
    if (staleRunId) stopRun(staleRunId);
    const partial = streamTextRef.current.trim();
    streamTextRef.current = "";
    setStreamText(null);
    setBusy(false);
    stopTimer();
    if (partial) {
      applyMessages(sessionId, (m) => [
        ...m,
        { role: "assistant", content: partial + `\n\n*(${i18n.t("chat.partialNote")})*` },
      ]);
      setError({ key: "chat.partial" });
    } else {
      setError({ key: "chat.timeout" });
    }
    checkpoint("Nach Timeout").then((summary) => {
      if (summary && turnIdx !== null) {
        patchMessage(sessionId, turnIdx, { checkpoint_after: summary.id });
        maybeComputeDiff(sessionId, turnIdx);
      }
    });
  }

  // Fügt einer Session (per id) Nachrichten hinzu und persistiert sie. Legt
  // die Session neu an, falls die id noch nicht existiert (erste Nachricht
  // nach "Neue Unterhaltung") — ein einziger Pfad für beide Fälle statt
  // getrennter "create" + "update"-Logik.
  //
  // Berechnet das Ergebnis synchron aus sessionsRef (nicht aus dem
  // setSessions-Updater-Rückgabewert!) — der Updater läuft zwar innerhalb
  // von setSessions, aber sein Rückgabewert steht dem Aufrufer erst nach dem
  // nächsten Render zur Verfügung. Ein Muster wie "toPersist in einer
  // äußeren Variable aus dem Updater heraus setzen und direkt danach lesen"
  // ist genau deshalb ein Antipattern — hier schlug es fehl: persistSession
  // wurde nie aufgerufen, weil toPersist beim Lesen noch null war.
  function applyMessages(id: string, updater: (prev: Message[]) => Message[]) {
    const prev = sessionsRef.current;
    const current = prev.find((s) => s.id === id);
    let result: ChatSession;
    let nextSessions: ChatSession[];
    const now = Math.floor(Date.now() / 1000);
    if (current) {
      const nextMessages = updater(current.messages);
      result = { ...current, messages: nextMessages, title: current.title || deriveTitle(nextMessages), updated_at: now };
      nextSessions = prev.map((s) => (s.id === id ? result : s));
    } else {
      const nextMessages = updater([]);
      result = { id, title: deriveTitle(nextMessages), created_at: now, updated_at: now, messages: nextMessages };
      nextSessions = [...prev, result];
    }
    sessionsRef.current = nextSessions;
    setSessions(nextSessions);
    persistSession(result);
  }

  // Git-Checkpoint auslösen (Sicherheitsnetz gegen ungewollte Agenten-
  // Änderungen, siehe App.tsx' git_init_story-Effect + src/versioning.rs).
  // Blockiert den Chat-Fluss nie — Aufrufer awaiten das nicht vor start_chat,
  // sondern hängen höchstens ein .then() dran (siehe send()). Gibt bei Erfolg
  // die CommitSummary zurück, sonst null (Fehler landen nur als console.warn).
  function checkpoint(message: string): Promise<CommitSummary | null> {
    const path = storyPathRef.current;
    if (!path) return Promise.resolve(null);
    return invoke<CommitSummary | null>("git_checkpoint", { path, message }).catch((e) => {
      console.warn("git_checkpoint fehlgeschlagen:", e);
      return null;
    });
  }

  // Trägt Felder auf einer bereits gesendeten Nachricht nach (per Index statt
  // einer eigenen Nachrichten-ID — die Nachrichtenliste ist in dieser Datei
  // append-only, ein Index ist deshalb stabil genug). Kommt typischerweise
  // etwas später an, da checkpoint() nicht awaited wird.
  function patchMessage(sessionId: string, index: number, patch: Partial<Message>) {
    const prev = sessionsRef.current;
    const current = prev.find((s) => s.id === sessionId);
    if (!current || !current.messages[index]) return;
    const nextMessages = current.messages.map((m, i) => (i === index ? { ...m, ...patch } : m));
    const result: ChatSession = { ...current, messages: nextMessages, updated_at: Math.floor(Date.now() / 1000) };
    const nextSessions = prev.map((s) => (s.id === sessionId ? result : s));
    sessionsRef.current = nextSessions;
    setSessions(nextSessions);
    persistSession(result);
  }

  // Ein bereits (vor der body_before/body_after-Erweiterung, siehe
  // BodyDiffModal) berechnetes und persistiertes entity_changes hat für
  // Einträge mit body_changed=true keine dieser beiden Felder — im
  // gespeicherten JSON fehlen sie dann ganz (undefined), statt explizit
  // null zu sein. Ohne diese Erkennung bliebe der Diff-Button für solche
  // (bereits vor dem Feature berechneten) Nachrichten für immer auf einem
  // leeren "Keine Änderungen" hängen, weil maybeComputeDiff ein einmal
  // gesetztes entity_changes sonst nie neu berechnet.
  function isStaleDiff(changes: EntityDiff[]): boolean {
    return changes.some(
      (c) => c.body_changed && typeof c.body_before !== "string" && typeof c.body_after !== "string"
    );
  }

  // Verhindert parallele/doppelte git_diff_turn-Aufrufe für dieselbe
  // Nachricht — v.a. für den stale-Recompute-Effect oben wichtig: der läuft
  // bei jeder Nachrichten-Änderung neu (z.B. während noch gestreamt wird)
  // und würde sonst dieselbe stale Nachricht wiederholt anstoßen, bevor die
  // erste Anfrage überhaupt zurück ist.
  const pendingDiffRef = useRef<Set<string>>(new Set());

  // Sobald eine Nachricht sowohl checkpoint_before als auch checkpoint_after
  // hat (Turn vollständig eingerahmt) und noch kein (aktuelles) entity_changes
  // trägt, wird der Diff einmalig berechnet und mit persistiert — ein
  // erneutes Öffnen der Session zeigt ihn dann ohne erneuten Aufruf.
  function maybeComputeDiff(sessionId: string, index: number) {
    const msg = sessionsRef.current.find((s) => s.id === sessionId)?.messages[index];
    if (!msg || !msg.checkpoint_before || !msg.checkpoint_after) return;
    if (msg.entity_changes && !isStaleDiff(msg.entity_changes)) return;
    const path = storyPathRef.current;
    if (!path) return;
    const key = `${sessionId}:${index}`;
    if (pendingDiffRef.current.has(key)) return;
    pendingDiffRef.current.add(key);
    invoke<EntityDiff[]>("git_diff_turn", { path, before: msg.checkpoint_before, after: msg.checkpoint_after })
      .then((changes) => patchMessage(sessionId, index, { entity_changes: changes }))
      .catch((e) => console.warn("git_diff_turn fehlgeschlagen:", e))
      .finally(() => pendingDiffRef.current.delete(key));
  }

  function persistSession(session: ChatSession) {
    const path = storyPathRef.current;
    if (!path) return;

    // Ältere Nachrichtenstände dürfen neuere weder auf der Platte noch in
    // der Anzeige ersetzen. Die lokale Session bleibt bei Schreibfehlern da.
    queueHistoryWrite(path, async () => {
      if (storyPathRef.current === path && !sessionsRef.current.some((s) => s.id === session.id)) return;
      try {
        await invoke("save_chat_session", { storyPath: path, session });
        if (storyPathRef.current === path && sessionsRef.current.includes(session)) {
          clearSaveError(session.id);
        }
      } catch (error) {
        if (storyPathRef.current === path) {
          setSaveErrors((previous) => new Map(previous).set(session.id, historyFailure(error)));
        }
      }
    });
  }

  function clearSaveError(sessionId: string) {
    setSaveErrors((previous) => {
      if (!previous.has(sessionId)) return previous;
      const next = new Map(previous);
      next.delete(sessionId);
      return next;
    });
  }

  // Lädt den Verlauf nach einem Lesefehler erneut. Unterhaltungen, die in der
  // Zwischenzeit lokal entstanden sind, bleiben stehen (sie sind neuer als
  // alles auf der Platte) und werden danach nachgespeichert.
  async function retryLoadingHistory() {
    const path = storyPathRef.current;
    if (!path || reloadingHistory) return;
    setReloadingHistory(true);
    try {
      await historyWrites.get(path);
      const store = await invoke<ChatStore>("list_chat_sessions", { storyPath: path });
      if (storyPathRef.current !== path) return;
      const local = sessionsRef.current;
      const localIds = new Set(local.map((session) => session.id));
      const loaded = (store.sessions ?? []).map(withoutLegacyTitle);
      const loadedIds = new Set(loaded.map((session) => session.id));
      sessionsRef.current = [...loaded.filter((session) => !localIds.has(session.id)), ...local];
      setSessions(sessionsRef.current);
      if (!activeSessionIdRef.current) {
        activeSessionIdRef.current = store.active_session_id ?? "";
        setActiveSessionId(activeSessionIdRef.current);
      }
      setHistoryLoad({ path, error: null });
      for (const session of local) {
        if (!loadedIds.has(session.id)) persistSession(session);
      }
    } catch (error) {
      if (storyPathRef.current === path) setHistoryLoad({ path, error: historyFailure(error) });
    } finally {
      if (storyPathRef.current === path) setReloadingHistory(false);
    }
  }

  async function retrySavingHistory() {
    if (retryingHistory) return;
    const path = storyPathRef.current;
    setRetryingHistory(true);
    for (const session of sessionsRef.current) {
      if (saveErrors.has(session.id)) persistSession(session);
    }
    await historyWrites.get(path);
    if (storyPathRef.current === path) setRetryingHistory(false);
  }

  function cancel() {
    const runId = runIdRef.current;
    runIdRef.current = null;
    setStreamText(null);
    setBusy(false);
    stopTimer();
    if (runId) stopRun(runId);
  }

  function stopRun(runId: string) {
    invoke("stop_chat", { runId }).catch((error) => console.warn("Stop fehlgeschlagen:", error));
  }

  // Abbruch beim Unmount (Panel schließen während laufender Antwort).
  useEffect(() => {
    return () => {
      if (runIdRef.current) cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send(textOverride?: string) {
    const text = (textOverride ?? input).trim();
    if (!text || busy || historyLoading || blocked) return;

    setInput("");
    setError(null);
    setStreamText(null);
    streamTextRef.current = "";

    // Zielsession bestimmen: die aktive, oder — falls "Neue Unterhaltung"
    // gewählt wurde und noch keine existiert — jetzt anlegen. Muss VOR dem
    // ersten invoke feststehen, da start_chat dieselbe id als Hermes-
    // Session-Schlüssel nutzt (Agent-seitige Kontinuität).
    let targetId = activeSessionIdRef.current;
    if (!targetId) {
      targetId = freshSessionId();
      activeSessionIdRef.current = targetId;
      setActiveSessionId(targetId);
    }

    // Index, den die neue User-Nachricht gleich bekommt — wird gebraucht, um
    // sie nachträglich mit der Checkpoint-ID zu markieren (siehe unten), und
    // von den Turn-Ende-Pfaden gebraucht, um checkpoint_after auf dieselbe
    // Nachricht zu schreiben.
    const messageIndex = messages.length;
    turnMessageIndexRef.current = messageIndex;
    applyMessages(targetId, (m) => [...m, { role: "user", content: text }]);
    // User-Nachricht sichtbar machen, auch wenn der Chat vorher weit oben war
    // — explizite Senden-Aktion soll immer ans Ende springen.
    scrollToBottom();
    setBusy(true);
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
    armStallTimeout();
    // Nicht awaited (blockiert start_chat nicht) — der Wiederherstellen-Button
    // erscheint einfach ein bisschen später neben der Nachricht, sobald der
    // Checkpoint zurückkommt.
    checkpoint(`Vor Agent-Anfrage: ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`).then((summary) => {
      if (summary) patchMessage(targetId, messageIndex, { checkpoint_before: summary.id });
    });

    // Ereignisse können eintreffen, bevor der Start-Aufruf zurückkehrt.
    const runId = `run-${Date.now()}-${nextRun++}`;
    runIdRef.current = runId;
    try {
      await invoke("start_chat", {
        instructions: systemPromptWithExtra,
        userMessage: text,
        sessionId: targetId,
        runId,
      });
      if (runId !== runIdRef.current) stopRun(runId);
    } catch (error) {
      if (runId !== runIdRef.current) return;
      runIdRef.current = null;
      setError(error instanceof CommandError ? { failure: error.failure } : { detail: String(error) });
      setBusy(false);
      stopTimer();
    }
  }

  // Setzt den GESAMTEN Story-Ordner auf den Checkpoint vor `index`s Turn
  // zurück — nicht nur diese Unterhaltung (Checkpoints sind eine einzige
  // lineare Historie pro Story, siehe git_restore in src-tauri/src/lib.rs).
  // Die restaurierten Dateien werden über den bestehenden Datei-Watcher
  // sichtbar, kein eigenes Reload hier nötig.
  async function restore(index: number, commitId: string) {
    const path = storyPathRef.current;
    if (!path) return;
    setRestoringIndex(index);
    try {
      await invoke("git_restore", { path, commitId });
      setConfirmRestoreIndex(null);
    } catch (e) {
      setError({ detail: String(e) });
    } finally {
      setRestoringIndex(null);
    }
  }

  // Erneut versuchen: die letzte User-Nachricht erneut senden.
  function retry() {
    const last = [...messages].reverse().find((m) => m.role === "user");
    if (last) send(last.content);
  }

  // Wechselt zu einer anderen Session ODER startet eine neue ("Neue
  // Unterhaltung" — id bleibt leer, bis die erste Nachricht sie anlegt).
  // Nicht-destruktiv: die vorige Unterhaltung bleibt in der Liste erhalten,
  // deshalb braucht es (anders als früher) keine Löschbestätigung mehr.
  function switchSession(id: string) {
    if (busy) return; // während einer laufenden Antwort nicht wechseln
    activeSessionIdRef.current = id;
    setActiveSessionId(id);
    setSwitcherOpen(false);
    setError(null);
  }

  function startNewSession() {
    switchSession("");
  }

  function requestDeleteSession(id: string) {
    setConfirmDeleteId(id);
  }

  function doDeleteSession(id: string) {
    setConfirmDeleteId(null);
    if (!storyPath) {
      sessionsRef.current = sessionsRef.current.filter((s) => s.id !== id);
      setSessions(sessionsRef.current);
      if (activeSessionId === id) switchSession("");
      return;
    }
    queueHistoryWrite(storyPath, async () => {
      try {
        const store = await invoke<ChatStore>("delete_chat_session", { storyPath, sessionId: id });
        if (storyPathRef.current !== storyPath) return;
        // Das Backend kennt nur gespeicherte Unterhaltungen. Andere lokale
        // Unterhaltungen bleiben auch nach dem Löschen einer Session sichtbar.
        sessionsRef.current = sessionsRef.current.filter((session) => session.id !== id);
        setSessions(sessionsRef.current);
        clearSaveError(id);
        if (activeSessionIdRef.current === id) {
          const next = sessionsRef.current.find((session) => session.id === store.active_session_id)
            ?? [...sessionsRef.current].sort((a, b) => b.updated_at - a.updated_at)[0];
          activeSessionIdRef.current = next?.id ?? "";
          setActiveSessionId(activeSessionIdRef.current);
        }
      } catch (error) {
        if (storyPathRef.current === storyPath) setError({ detail: String(error) });
      }
    });
  }

  const systemPrompt = context
    ? `Du bist der Sweb-Begleiter und arbeitest gemeinsam mit dem Nutzer an seiner Story. Aktueller Kontext in Sweb:\n${context}\n\nNutze diesen Kontext, um zu verstehen, woran der Nutzer gerade arbeitet, und hilf ihm gezielt dabei.`
    : `Du bist der Sweb-Begleiter und arbeitest gemeinsam mit dem Nutzer an seiner Story.`;
  // With cull switched on, tell the agent how to hand a prompt over (details
  // in the skill `sweb-cull-prompt`) and which presets exist.
  const cullNote = cullEnabled
    ? `cull (Bildgenerierung) ist verbunden. Einen Bild-Prompt für cull gibst du als Codeblock mit der Sprache \`cull\` aus (JSON mit prompt, optional neg_prompt, preset, origin, goal, collection; Details im Skill \`sweb-cull-prompt\`); Sweb zeigt ihn mit einem Button zum Senden an cull.`
      + (cullChoices?.presets.length ? ` Presets in cull: ${cullChoices.presets.join(", ")}.` : "")
      + (cullChoices?.collections.length ? ` Collections in cull: ${cullChoices.collections.slice(0, 80).join(", ")}.` : "")
    : "";
  // Zusätzliche, konfigurierbare Anweisungen (z.B. "Lade zuerst den Skill
  // `sweb-story-authoring`") an den System-Prompt anhängen.
  const systemPromptWithExtra = [systemPrompt, cullNote, instructionsExtra.trim()].filter(Boolean).join("\n\n");
  const markdownOptions = {
    codeBlock: (lang: string, code: string, key: number) =>
      lang === "cull" ? <CullHandoffCard key={key} code={code} choices={cullChoices} storyPath={storyPath} /> : null,
  };

  const sortedSessions = [...sessions].sort((a, b) => b.updated_at - a.updated_at);
  const SESSION_LIST_CAP = 15;
  const sessionSearchTrimmed = sessionSearch.trim().toLowerCase();
  const matchingSessions = sessionSearchTrimmed
    ? sortedSessions.filter((s) => (s.title || t("chat.new")).toLowerCase().includes(sessionSearchTrimmed))
    : sortedSessions;
  const visibleSessions =
    !sessionSearchTrimmed && !showAllSessions ? matchingSessions.slice(0, SESSION_LIST_CAP) : matchingSessions;
  const hiddenSessionCount = matchingSessions.length - visibleSessions.length;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Kopf — Session-Umschalter statt statischem Titel. */}
      <div className="px-4 py-3 border-b border-line flex items-center gap-2 shrink-0">
        <Bot size={15} className="text-ink-secondary shrink-0" />
        <div className="relative min-w-0 flex-1" ref={switcherRef}>
          <button
            onClick={() => setSwitcherOpen((o) => !o)}
            title={t("chat.sessions")}
            className="w-full text-left text-sm font-semibold truncate inline-flex items-center gap-1 hover:text-ink-secondary"
          >
            <span className="truncate">{activeSession?.title || t("chat.new")}</span>
            <ChevronDown size={12} className="shrink-0 text-ink-muted" />
          </button>

          {switcherOpen && (
            <div className="absolute z-30 mt-1 left-0 w-72 bg-surface-1 border border-line-strong rounded shadow-xl overflow-hidden">
              {sortedSessions.length > SESSION_LIST_CAP && (
                <div className="px-2 pt-1.5 pb-1 border-b border-line">
                  <input
                    type="text"
                    value={sessionSearch}
                    onChange={(e) => setSessionSearch(e.target.value)}
                    placeholder={t("chat.search")}
                    autoFocus
                    className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:outline-none focus:border-ink-muted"
                  />
                </div>
              )}
              <div className="max-h-64 overflow-auto py-1">
                {sortedSessions.length === 0 ? (
                  !historyLoading && !readError && <p className="px-3 py-2 text-xs text-ink-faint">{t("chat.empty")}</p>
                ) : matchingSessions.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-ink-faint">{t("search.empty")}</p>
                ) : (
                  visibleSessions.map((s) => (
                    <div
                      key={s.id}
                      className={`group flex items-center gap-1 px-2 py-1.5 ${
                        s.id === activeSessionId ? "bg-surface-2" : "hover:bg-surface-2/60"
                      }`}
                    >
                      {confirmDeleteId === s.id ? (
                        <div className="flex-1">
                          <ConfirmDeleteInline
                            variant="text"
                            onConfirm={() => doDeleteSession(s.id)}
                            onCancel={() => setConfirmDeleteId(null)}
                          />
                        </div>
                      ) : (
                        <>
                          <button onClick={() => switchSession(s.id)} className="flex-1 min-w-0 text-left" disabled={busy}>
                            <div className={`text-xs truncate ${s.id === activeSessionId ? "text-ink" : "text-ink-secondary"}`}>
                              {s.title || t("chat.new")}
                            </div>
                            <div className="text-[10px] text-ink-faint">{t("chat.messages", { count: s.messages.length })}</div>
                          </button>
                          <button
                            onClick={() => requestDeleteSession(s.id)}
                            title={t("chat.deleteSession")}
                            disabled={busy}
                            className="opacity-0 group-hover:opacity-100 text-ink-faint hover:text-red-400 p-1 rounded shrink-0 disabled:opacity-0"
                          >
                            <Trash2 size={11} />
                          </button>
                        </>
                      )}
                    </div>
                  ))
                )}
              </div>
              {hiddenSessionCount > 0 && (
                <button
                  onClick={() => setShowAllSessions(true)}
                  className="w-full text-left px-3 py-1.5 text-[11px] text-ink-faint hover:text-ink-secondary border-t border-line"
                >
                  {t("chat.showOlder", { count: hiddenSessionCount })}
                </button>
              )}
              <button
                onClick={startNewSession}
                disabled={busy}
                className="w-full text-left px-2 py-1.5 text-xs text-ink-secondary hover:bg-surface-2 hover:text-ink border-t border-line inline-flex items-center gap-1 disabled:opacity-40"
              >
                <Plus size={11} /> {t("chat.new")}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Kontext-Anzeige: was der Agent gerade "sieht" */}
      {context && (
        <div className="px-4 py-2 border-b border-line bg-surface-1/50 text-xs text-ink-muted">
          <p className="font-medium text-ink-secondary mb-1">{t("chat.context")}</p>
          {contextSummary.map((line, index) => <p key={index} className="break-words">{line}</p>)}
          <details className="mt-1">
            <summary className="cursor-pointer text-ink-faint hover:text-ink-secondary">{t("chat.technical")}</summary>
            <p className="mt-1 break-all whitespace-pre-wrap">{contextDetails}</p>
          </details>
        </div>
      )}

      {/* Nachrichten */}
      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 min-h-0 overflow-auto px-4 py-3 space-y-3">
        {messages.length >= warningThreshold && (
          <div className="text-xs text-amber-400 bg-amber-950/40 border border-amber-800 rounded-lg px-3 py-2">
            {t("chat.longSession", { count: messages.length })} <button onClick={startNewSession} className="underline underline-offset-2 hover:text-amber-200">{t("chat.restart")}</button>
          </div>
        )}
        {messages.length === 0 && !busy && !historyLoading && !readError && (
          <p className="text-xs text-ink-faint">
            {t("chat.emptyChat")}
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i}>
            <div
              className={`text-sm ${
                m.role === "user"
                  ? "text-ink bg-surface-1 border border-line rounded-lg px-3 py-2 whitespace-pre-wrap"
                  : "text-ink-secondary"
              }`}
            >
              {m.role === "assistant" ? renderMarkdown(m.content, markdownOptions) : m.content}
            </div>
            {m.role === "user" && m.checkpoint_before && (
              <div className="mt-1 flex justify-end">
                {confirmRestoreIndex === i ? (
                  <ConfirmDeleteInline
                    variant="text"
                    prompt={t("chat.restorePrompt")}
                    confirmLabel={t("chat.confirmRestore")}
                    saving={restoringIndex === i}
                    onConfirm={() => restore(i, m.checkpoint_before!)}
                    onCancel={() => setConfirmRestoreIndex(null)}
                  />
                ) : (
                  <button
                    onClick={() => setConfirmRestoreIndex(i)}
                    disabled={busy}
                    title={t("chat.restoreTip")}
                    aria-label={t("chat.restoreTip")}
                    className="inline-flex items-center gap-1 text-[10px] text-ink-muted hover:text-ink-secondary disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <RotateCcw size={13} />
                    {t("chat.restore")}
                  </button>
                )}
              </div>
            )}
            {m.role === "user" && m.entity_changes && (
              <EntityDiffView
                changes={m.entity_changes}
                onOpen={() => {
                  // Lazy statt eifrig: siehe isStaleDiff/maybeComputeDiff
                  // weiter unten. Ein eifriger Scan über ALLE Nachrichten
                  // beim Öffnen des Panels (frühere Version) feuerte in einer
                  // langen Session mit vielen alten, stale Diffs dutzende
                  // gleichzeitige git_diff_turn-Aufrufe ab (je ein voller
                  // Git-Tree-Diff) und ließ die UI für 20-30s einfrieren.
                  // Hier wird höchstens EIN Diff neu berechnet, und nur wenn
                  // der Nutzer die Zusammenfassung dieser einen Nachricht
                  // tatsächlich aufklappt.
                  if (isStaleDiff(m.entity_changes!)) maybeComputeDiff(activeSessionId, i);
                }}
              />
            )}
          </div>
        ))}

        {/* Live-Stream der aktuellen Antwort */}
        {busy && streamText && (
          <div className="text-sm text-ink-secondary">
            {renderMarkdown(streamText)}
            <span className="inline-block w-1.5 h-4 bg-ink-secondary animate-pulse align-middle ml-0.5" />
          </div>
        )}

        {/* Warte-Indikator + Stoppuhr. Der Abbrechen-Button ist in den
            Eingabe-Bereich gewandert (Senden↔Stop-Toggle) — von dort ist
            er auch bei Tool-Spam erreichbar, weil er außerhalb des
            scrollbaren Bereichs liegt. */}
        {busy && (
          <div className="text-sm text-ink-muted inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            {t("chat.thinking", { elapsed })}
          </div>
        )}
        {error && (
          <div className="text-xs space-y-1 text-red-400">
            <p>{"key" in error ? t(error.key) : "failure" in error ? commandErrorMessage(error.failure, t) : error.detail}</p>
            {errorCode === "chat_auth" && (
              <p className="text-ink-muted">
                {t("chat.authHelp")}
              </p>
            )}
            {errorCode === "chat_network" && (
              <p className="text-ink-muted">
                {t("chat.networkHelp")}
              </p>
            )}
            {(errorCode === "chat_network" || errorCode === "chat_request_timeout" || errorCode === "chat_http" || errorCode === "chat_stream_interrupted") && (
              <button
                onClick={retry}
                className="text-ink-secondary hover:text-ink underline underline-offset-2"
              >
                {t("draft.retry")}
              </button>
            )}
          </div>
        )}
      </div>

      {/* "Nach unten"-Button: nur sichtbar, wenn der Nutzer nicht am unteren
          Rand ist. Schwebend über dem Eingabe-Bereich, springt ans Ende. */}
      {showScrollDown && (
        <button
          onClick={scrollToBottom}
          title={t("chat.scrollDown")}
          aria-label={t("chat.scrollDown")}
          className="absolute bottom-[170px] left-1/2 -translate-x-1/2 z-20 p-2 rounded-full bg-surface-1 border border-line-strong text-ink-secondary hover:text-ink hover:border-ink-muted shadow-lg"
        >
          <ChevronDown size={16} />
        </button>
      )}

      {/* Eingabe: ein gemeinsamer umrandeter Wrapper für Textfeld + Fußzeile
          (Modellname + Senden/Stop-Button) statt getrennter Border pro
          Element — Textfeld selbst trägt keine eigene Border mehr. */}
      <div className="px-4 py-3 border-t border-line shrink-0">
        {(readError || saveError) && (
          <div role="alert" className="mb-2 space-y-1 text-xs text-red-400 break-words">
            {readError && (
              <>
                <p>{typeof readError === "string" ? readError : commandErrorMessage(readError, t)}</p>
                <button
                  type="button"
                  onClick={retryLoadingHistory}
                  disabled={reloadingHistory}
                  className="text-ink-secondary underline underline-offset-2 disabled:opacity-50"
                >
                  {t("chat.retryLoading")}
                </button>
              </>
            )}
            {saveError && (
              <>
                <p>{typeof saveError === "string" ? saveError : commandErrorMessage(saveError, t)}</p>
                <button
                  type="button"
                  onClick={retrySavingHistory}
                  disabled={retryingHistory}
                  className="text-ink-secondary underline underline-offset-2 disabled:opacity-50"
                >
                  {t("chat.retrySaving")}
                </button>
              </>
            )}
          </div>
        )}
        {blocked && <p className="mb-2 text-xs text-amber-400">{blocked}</p>}
        <div className="border border-line-strong rounded-lg bg-surface-1 focus-within:border-ink-muted">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={t("chat.input")}
            rows={4}
            className="font-editor w-full bg-transparent border-0 px-3 pt-2 pb-1 text-sm text-ink focus:outline-none resize-none"
          />
          <div className="flex items-center justify-between px-2 pb-1.5 pt-0.5">
            <span className="text-[10px] text-ink-faint truncate" title={model ?? undefined}>
              {model || t("chat.defaultModel")}
            </span>
            {/* Senden im Idle-Zustand, Stop während eines laufenden Streams.
                Stop sitzt IMMER an derselben Stelle wie Senden — Tool-Spam
                kann den Button nicht mehr aus dem Sichtbereich schieben,
                weil er unter dem Textfeld fixiert ist (sticky-by-position,
                nicht im scrollbaren Bereich). Während Stop ist der
                Text-Wert uninteressant, daher `disabled={false}` nur per
                busy. */}
            <button
              onClick={() => (busy ? cancel() : send())}
              disabled={!busy && (historyLoading || blocked !== null || !input.trim())}
              title={t(busy ? "chat.cancel" : "chat.send")}
              aria-label={t(busy ? "chat.cancel" : "chat.send")}
              className={
                busy
                  ? "text-xs text-red-300 hover:text-red-200 bg-red-500/10 hover:bg-red-500/20 px-2.5 py-1 rounded inline-flex items-center gap-1"
                  : "text-xs text-ink-secondary hover:text-ink hover:bg-surface-2 px-2.5 py-1 rounded disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-secondary inline-flex items-center gap-1"
              }
            >
              {busy ? <Square size={12} fill="currentColor" /> : <Send size={13} />}
              {busy ? t("chat.stop") : null}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
