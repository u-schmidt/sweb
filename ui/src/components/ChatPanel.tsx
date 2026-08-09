/** ChatPanel — Rechtes Sidepanel, das über den Hermes-API-Server (Port 8643)
 *  mit dem Agenten spricht. Nutzt die Settings (api_base_url + api_key), die
 *  in der SettingsPage hinterlegt werden. Global in allen Sichten sichtbar.
 *
 *  Stufe A: Session-Reset (neue Session-ID) + Verlauf wird in App.tsx gehalten
 *  (überlebt Panel-Close/Open). Der Verlauf ist kontrolliert (Props), damit er
 *  nicht beim Unmounten verloren geht. */

import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Bot, Send, Loader2, Plus, X } from "lucide-react";

export type Message = {
  role: "user" | "assistant";
  content: string;
};

// Startwert der Session-ID. Wird beim App-Start verwendet; ein "Neue Session"
// setzt eine frische ID (timestamp-basiert), um das Token-Window zurückzusetzen.
const INITIAL_SESSION_ID = "sweb-story-chat";

// Erzeugt eine neue, eindeutige Session-ID.
function freshSessionId(): string {
  return `sweb-story-${Date.now()}`;
}

export default function ChatPanel({
  onClose,
  context,
  messages,
  onMessagesChange,
}: {
  onClose: () => void;
  context: string;
  messages: Message[];
  onMessagesChange: React.Dispatch<React.SetStateAction<Message[]>>;
}) {
  const [sessionId, setSessionId] = useState<string>(INITIAL_SESSION_ID);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Bei neuen Nachrichten nach unten scrollen.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, busy]);

  // Neue Session: frische ID + Verlauf leeren. Setzt das Token-Window zurück.
  function resetSession() {
    setSessionId(freshSessionId());
    onMessagesChange([]);
    setError(null);
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;

    setInput("");
    setError(null);
    onMessagesChange((m) => [...m, { role: "user", content: text }]);
    setBusy(true);

    try {
      const history = [
        { role: "system", content: systemPrompt },
        ...messages,
        { role: "user", content: text },
      ];
      const reply = await invoke<string>("chat_completion", {
        messages: history,
        sessionId,
      });
      onMessagesChange((m) => [...m, { role: "assistant", content: reply }]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  // Der Kontext wird dem Agenten als System-Prompt mitgegeben, damit er weiß,
  // was gerade in Sweb angezeigt wird.
  const systemPrompt = context
    ? `Du bist der Sweb-Begleiter und arbeitest gemeinsam mit dem Nutzer an seiner Story. Aktueller Kontext in Sweb:\n${context}\n\nNutze diesen Kontext, um zu verstehen, woran der Nutzer gerade arbeitet, und hilf ihm gezielt dabei.`
    : `Du bist der Sweb-Begleiter und arbeitest gemeinsam mit dem Nutzer an seiner Story.`;

  return (
    <aside className="w-80 shrink-0 border-l border-zinc-800 flex flex-col min-h-0 bg-zinc-950">
      {/* Kopf */}
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 shrink-0">
        <Bot size={15} className="text-zinc-400" />
        <span className="text-sm font-semibold">Hermes-Chat</span>
        <div className="flex-1" />
        <button
          onClick={resetSession}
          className="text-zinc-500 hover:text-zinc-200 inline-flex items-center gap-1 text-xs"
          title="Neue Session starten (Kontext zurücksetzen)"
        >
          <Plus size={13} /> Neu
        </button>
        <button onClick={onClose} className="text-zinc-500 hover:text-zinc-200" title="Panel schließen">
          <X size={15} />
        </button>
      </div>

      {/* Nachrichten */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto px-4 py-3 space-y-3">
        {messages.length === 0 && !busy && (
          <p className="text-xs text-zinc-600">
            Sprich mit dem Hermes-Agenten, um gemeinsam an der Story zu arbeiten.
          </p>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={`text-sm whitespace-pre-wrap ${
              m.role === "user"
                ? "text-zinc-100 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2"
                : "text-zinc-300"
            }`}
          >
            {m.content}
          </div>
        ))}
        {busy && (
          <div className="text-sm text-zinc-500 inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            Agent denkt…
          </div>
        )}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>

      {/* Eingabe */}
      <div className="px-4 py-3 border-t border-zinc-800 shrink-0">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder="Nachricht an den Agenten…"
            className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
          />
          <button
            onClick={send}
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
