/** ChatPanel — Rechtes Sidepanel, das über den Hermes-API-Server (Port 8643)
 *  mit dem Agenten spricht. Nutzt die Settings (api_base_url + api_key), die
 *  in der SettingsPage hinterlegt werden. Global in allen Sichten sichtbar.
 *
 *  Stufe A: Session-Reset + Verlauf wird in App.tsx gehalten (überlebt Close/Open).
 *  Stufe B: Asynchrones Streaming über /v1/runs — Live-Chunks (chat-delta-Event),
 *           Stoppuhr, Abbrechen (stop_chat), Abbruch beim Schließen. */

import { useEffect, useRef, useState } from "react";
import { invoke, listen } from "../runtime/tauri";
import { Bot, Send, Loader2, Plus, X, Square, ChevronLeft, ChevronRight } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";

export type Message = {
  role: "user" | "assistant";
  content: string;
};

// Breite + Eingeklappt-Zustand überleben Panel-Close/Open (localStorage) —
// reines Layout-Detail, braucht keinen Roundtrip über die Rust-Settings.
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 280;
const MAX_WIDTH = 640;
const COLLAPSED_WIDTH = 44;
const WIDTH_STORAGE_KEY = "sweb.chatPanelWidth";
const COLLAPSED_STORAGE_KEY = "sweb.chatPanelCollapsed";

function loadStoredWidth(): number {
  const raw = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
  return raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
}

// Wie viele vorherige Nachrichten als `conversation_history` an den Hermes-
// Server mitgeschickt werden — ein Sliding Window statt der kompletten
// Session. Ohne das wächst die pro Anfrage gesendete (und vom Modell
// verarbeitete) Textmenge mit jeder Nachricht weiter, selbst wenn der Agent
// den Kontext bereits über `session_id` behält. Der Wert liegt bewusst unter
// dem Standard-Schwellwert für die "Neue Session empfohlen"-Warnung (20) —
// bis dahin bekommt der Agent ohnehin die volle bisherige Session.
const MAX_HISTORY_MESSAGES = 20;

export default function ChatPanel({
  onClose,
  context,
  messages,
  onMessagesChange,
  sessionId,
  onResetSession,
}: {
  onClose: () => void;
  context: string;
  messages: Message[];
  onMessagesChange: React.Dispatch<React.SetStateAction<Message[]>>;
  // Session-ID + ihr Reset leben in App.tsx (dort sitzt auch die Persistenz —
  // ein "Neu" muss einen App-Neustart überleben, siehe resetChatSession dort).
  sessionId: string;
  onResetSession: () => void;
}) {
  const [width, setWidth] = useState<number>(loadStoredWidth);
  const [collapsed, setCollapsed] = useState<boolean>(
    () => window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1"
  );
  const [resizing, setResizing] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<string | null>(null);
  // Ab wie vielen Nachrichten die "Neue Session empfohlen"-Warnung erscheint
  // (aus den Settings, Default 20).
  const [warningThreshold, setWarningThreshold] = useState<number>(20);
  // Bestätigungs-Schritt für den "Neu"-Button: erst "Wirklich?" zeigen, dann löschen.
  const [confirmReset, setConfirmReset] = useState(false);
  const [elapsed, setElapsed] = useState(0); // Stoppuhr in Sekunden
  const [streamText, setStreamText] = useState<string | null>(null); // laufender Stream
  const runIdRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Hält den aktuell akkumulierten Stream-Text, damit die Event-Callbacks
  // (chat-done) ihn als finale Antwort in den Verlauf schreiben können.
  const streamTextRef = useRef("");
  // Fallback-Timeout: falls kein chat-done/chat-cancelled ankommt (z.B. Event
  // verloren), wird busy nach 90s trotzdem beendet, damit die UI nicht ewig
  // auf "Agent denkt…" hängen bleibt.
  const sendTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
  }, [width]);

  useEffect(() => {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  // Drag-Resize über den linken Rand. `handleMove`/`handleUp` werden pro
  // Drag-Vorgang neu erzeugt (nicht als stabile Component-Level-Funktionen) —
  // sonst würde ein Re-Render zwischen mousedown und mouseup (setWidth/
  // setResizing lösen welche aus) dazu führen, dass removeEventListener eine
  // ANDERE Funktionsreferenz sieht als die, die addEventListener registriert
  // hat, und der Listener bliebe hängen (würde sich bei jedem weiteren Drag
  // vervielfachen).
  function onResizeMouseDown(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function handleMove(ev: MouseEvent) {
      const delta = startX - ev.clientX; // nach links ziehen = breiter
      const max = Math.min(MAX_WIDTH, window.innerWidth - 240);
      setWidth(Math.min(max, Math.max(MIN_WIDTH, startWidth + delta)));
    }
    function handleUp() {
      setResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  }

  // Bei neuen Nachrichten / Stream nach unten scrollen — aber NUR wenn der
  // Nutzer bereits unten ist (oder kurz davor). Sonst wird er beim Lesen einer
  // älteren Antwort durch jedes Stream-Delta nach unten gerissen.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (nearBottom) el.scrollTo({ top: el.scrollHeight });
  }, [messages, busy, streamText]);

  // Session-Warnungs-Schwelle aus den Settings laden (Default 20).
  useEffect(() => {
    invoke<{ chat_session_warning_threshold?: number | null }>("load_settings")
      .then((s) => {
        const t = s?.chat_session_warning_threshold;
        if (typeof t === "number" && t > 0) setWarningThreshold(t);
      })
      .catch(() => {});
  }, []);

  // Auf SSE-Events vom Backend lauschen.
  useEffect(() => {
    let unlistenDelta: (() => void) | null = null;
    let unlistenDone: (() => void) | null = null;
    let unlistenCancelled: (() => void) | null = null;

    let active = true;
    const setup = async () => {
      const [a, b, c] = await Promise.all([
        listen<string>("chat-delta", (e) => {
          streamTextRef.current += e.payload;
          setStreamText(streamTextRef.current);
        }),
        listen("chat-done", () => {
          const final = streamTextRef.current.trim();
          streamTextRef.current = "";
          setStreamText(null);
          setBusy(false);
          stopTimer();
          if (final) onMessagesChange((m) => [...m, { role: "assistant", content: final }]);
        }),
        listen("chat-cancelled", () => {
          streamTextRef.current = "";
          setStreamText(null);
          setBusy(false);
          stopTimer();
          setError("Antwort abgebrochen.");
          setErrorKind("cancelled");
        }),
      ]);
      if (!active) {
        // Komponente wurde unmountet, während setup() lief (React StrictMode
        // mountet in dev doppelt). Die gerade registrierten Listener sofort
        // entfernen, sonst bleiben sie aktiv und jedes Delta wird doppelt
        // verarbeitet (zerstückelter, wiederholter Text).
        a();
        b();
        c();
        return;
      }
      unlistenDelta = a;
      unlistenDone = b;
      unlistenCancelled = c;
    };
    setup();
    return () => {
      active = false;
      unlistenDelta?.();
      unlistenDone?.();
      unlistenCancelled?.();
    };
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

  // Abbruch: stop_chat aufrufen. Der chat-cancelled-Event beendet busy.
  async function cancel() {
    const runId = runIdRef.current;
    if (runId) {
      try {
        await invoke("stop_chat", { runId });
      } catch (e) {
        // Stop-Fehler ignorieren — der Stream endet eh.
        console.warn("Stop fehlgeschlagen:", e);
      }
    }
    // Fallback: UI direkt zurücksetzen.
    setStreamText(null);
    setBusy(false);
    stopTimer();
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
    if (!text || busy) return;

    setInput("");
    setError(null);
    setErrorKind(null);
    setConfirmReset(false);
    setStreamText(null);
    streamTextRef.current = "";
    onMessagesChange((m) => [...m, { role: "user", content: text }]);
    setBusy(true);
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
    // Fallback: falls kein chat-done/chat-cancelled ankommt, nach 90s beenden.
    sendTimeoutRef.current = setTimeout(() => {
      console.warn("[chat] Timeout nach 90s — busy wird zurückgesetzt");
      streamTextRef.current = "";
      setStreamText(null);
      setBusy(false);
      stopTimer();
      setError("Zeitüberschreitung — keine Antwort vom Agenten.");
    }, 90000);

    try {
      const runId = await invoke<string>("start_chat", {
        instructions: systemPrompt,
        history: messages.slice(-MAX_HISTORY_MESSAGES),
        userMessage: text,
        sessionId,
      });
      runIdRef.current = runId;
    } catch (e) {
      // Tauri liefert den ChatError als JSON-String: { kind, message }.
      let kind = "unknown";
      let message = String(e);
      try {
        const parsed = JSON.parse(String(e));
        if (parsed && typeof parsed === "object") {
          kind = parsed.kind ?? "unknown";
          message = parsed.message ?? message;
        }
      } catch {
        // kein JSON — roher Fehlertext verwenden
      }
      setErrorKind(kind);
      setError(message);
      setBusy(false);
      stopTimer();
    }
  }

  // Erneut versuchen: die letzte User-Nachricht erneut senden.
  function retry() {
    const last = [...messages].reverse().find((m) => m.role === "user");
    if (last) send(last.content);
  }

  // "Neu" klicken: erst den Bestätigungs-Modus aktivieren (nicht sofort löschen).
  function resetSession() {
    setConfirmReset(true);
  }

  // "Wirklich?" klicken: Session wirklich zurücksetzen.
  function doResetSession() {
    setConfirmReset(false);
    if (busy) cancel();
    onResetSession();
    setError(null);
  }

  // "Abbrechen" klicken: Bestätigungs-Modus verlassen, Verlauf behalten.
  function cancelReset() {
    setConfirmReset(false);
  }

  const systemPrompt = context
    ? `Du bist der Sweb-Begleiter und arbeitest gemeinsam mit dem Nutzer an seiner Story. Aktueller Kontext in Sweb:\n${context}\n\nNutze diesen Kontext, um zu verstehen, woran der Nutzer gerade arbeitet, und hilf ihm gezielt dabei.`
    : `Du bist der Sweb-Begleiter und arbeitest gemeinsam mit dem Nutzer an seiner Story.`;

  // Eingeklappt: schmale Leiste statt des vollen Panels. Session/Verlauf
  // bleiben unverändert (nur ein Layout-Zustand) — "Panel schließen" (X)
  // bleibt separat erreichbar, falls der Chat ganz weg soll.
  if (collapsed) {
    return (
      <aside
        className="shrink-0 border-l border-zinc-800 bg-zinc-950 flex flex-col items-center py-3 gap-3"
        style={{ width: COLLAPSED_WIDTH }}
      >
        <button
          onClick={() => setCollapsed(false)}
          title="Chat einblenden"
          className="text-zinc-500 hover:text-zinc-200 p-1.5 rounded hover:bg-zinc-900"
        >
          <ChevronLeft size={16} />
        </button>
        <Bot size={15} className="text-zinc-600" />
        <div className="flex-1" />
        <button
          onClick={onClose}
          title="Panel schließen"
          className="text-zinc-600 hover:text-zinc-300 p-1.5 rounded hover:bg-zinc-900"
        >
          <X size={14} />
        </button>
      </aside>
    );
  }

  return (
    <aside
      className="relative shrink-0 border-l border-zinc-800 flex flex-col min-h-0 bg-zinc-950"
      style={{ width }}
    >
      {/* Resize-Griff am linken Rand. Doppelklick setzt die Breite zurück. */}
      <div
        onMouseDown={onResizeMouseDown}
        onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
        title="Breite ziehen (Doppelklick: zurücksetzen)"
        className="absolute -left-1 top-0 bottom-0 w-2 cursor-col-resize z-10 group"
      >
        <div
          className={`w-px h-full mx-auto transition-colors ${
            resizing ? "bg-zinc-400" : "bg-transparent group-hover:bg-zinc-600"
          }`}
        />
      </div>

      {/* Kopf */}
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 shrink-0">
        <Bot size={15} className="text-zinc-400" />
        <span className="text-sm font-semibold">Hermes-Chat</span>
        <div className="flex-1" />
        <button
          onClick={() => setCollapsed(true)}
          title="Chat einklappen"
          className="text-zinc-500 hover:text-zinc-200"
        >
          <ChevronRight size={15} />
        </button>
        {confirmReset ? (
          <>
            <button
              onClick={doResetSession}
              className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300"
              title="Verlauf wirklich löschen und neue Session starten"
            >
              <X size={13} /> Wirklich?
            </button>
            <button
              onClick={cancelReset}
              className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-200"
              title="Abbrechen, Verlauf behalten"
            >
              Abbrechen
            </button>
          </>
        ) : (
          <button
            onClick={resetSession}
            className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-200"
            title="Neue Session starten (Kontext zurücksetzen)"
          >
            <Plus size={13} /> Neu
          </button>
        )}
        <button onClick={onClose} className="text-zinc-500 hover:text-zinc-200" title="Panel schließen">
          <X size={15} />
        </button>
      </div>

      {/* Kontext-Anzeige: was der Agent gerade "sieht" */}
      {context && (
        <div className="px-4 py-1.5 border-b border-zinc-800 bg-zinc-900/50 text-[11px] text-zinc-500 truncate" title={context}>
          <span className="text-zinc-600">Kontext: </span>
          {context}
        </div>
      )}

      {/* Nachrichten */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto px-4 py-3 space-y-3">
        {messages.length >= warningThreshold && (
          <div className="text-xs text-amber-400 bg-amber-950/40 border border-amber-800 rounded-lg px-3 py-2">
            Diese Session hat {messages.length} Nachrichten. Eine neue Session wird empfohlen
            (Token-Window). <button onClick={resetSession} className="underline underline-offset-2 hover:text-amber-200">Neu starten</button>
          </div>
        )}
        {messages.length === 0 && !busy && (
          <p className="text-xs text-zinc-600">
            Sprich mit dem Hermes-Agenten, um gemeinsam an der Story zu arbeiten.
          </p>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={`text-sm ${
              m.role === "user"
                ? "text-zinc-100 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 whitespace-pre-wrap"
                : "text-zinc-300"
            }`}
          >
            {m.role === "assistant" ? renderMarkdown(m.content) : m.content}
          </div>
        ))}

        {/* Live-Stream der aktuellen Antwort */}
        {busy && streamText && (
          <div className="text-sm text-zinc-300">
            {renderMarkdown(streamText)}
            <span className="inline-block w-1.5 h-4 bg-zinc-400 animate-pulse align-middle ml-0.5" />
          </div>
        )}

        {/* Warte-Indikator + Stoppuhr + Abbrechen */}
        {busy && (
          <div className="text-sm text-zinc-500 inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            Agent denkt… ({elapsed}s)
            <button onClick={cancel} className="text-zinc-500 hover:text-red-400 inline-flex items-center gap-1 text-xs" title="Antwort abbrechen">
              <Square size={11} /> Abbrechen
            </button>
          </div>
        )}
        {error && (
          <div className={`text-xs space-y-1 ${errorKind === "cancelled" ? "text-zinc-500" : "text-red-400"}`}>
            <p>{error}</p>
            {errorKind === "auth" && (
              <p className="text-zinc-500">
                Prüfe den API-Key in den Einstellungen (Settings → Hermes-Chat).
              </p>
            )}
            {errorKind === "network" && (
              <p className="text-zinc-500">
                Der Hermes-API-Server ist nicht erreichbar. Läuft er? (Port 8643)
              </p>
            )}
            {errorKind === "timeout" && (
              <p className="text-zinc-500">Der Server hat nicht rechtzeitig geantwortet.</p>
            )}
            {(errorKind === "network" || errorKind === "timeout" || errorKind === "http") && (
              <button
                onClick={retry}
                className="text-zinc-300 hover:text-white underline underline-offset-2"
              >
                Erneut versuchen
              </button>
            )}
          </div>
        )}
      </div>

      {/* Eingabe */}
      <div className="px-4 py-3 border-t border-zinc-800 shrink-0">
        <div className="flex gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Nachricht an den Agenten… (Enter = senden, Shift+Enter = Zeilenumbruch)"
            rows={2}
            className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500 resize-none"
          />
          <button
            onClick={() => send()}
            disabled={!input.trim() || busy}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-2.5 py-1.5 rounded font-medium disabled:opacity-50"
          >
            <Send size={13} />
          </button>
        </div>
      </div>
    </aside>
  );
}
