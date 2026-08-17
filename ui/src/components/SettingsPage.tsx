/** SettingsPage — Einstellungen für Sweb.
 *  Einfache Formular-Seite (kein Master-Detail): Sektionen für Story, Bilder
 *  und Darstellung. Lädt die Settings beim Mount, speichert sie explizit über
 *  den "Speichern"-Button. Pfad-Felder haben einen "Durchsuchen…"-Button, der
 *  den nativen Ordner-Dialog öffnet. */

import { useEffect, useState } from "react";
import { invoke } from "../runtime/tauri";
import { applyTheme } from "../lib/theme";
import {
  FolderOpen,
  Image,
  Palette,
  Save,
  Check,
  AlertCircle,
  FolderSearch,
  Bot,
  History,
  X,
  Plus,
} from "lucide-react";
import type { Settings } from "../types";
import Dropdown from "./Dropdown";

// Spiegelt resolve_agent_story_path (src-tauri/src/lib.rs) exakt: nur ein
// Mapping, dessen host-Präfix exakt (case-sensitiv) auf den Pfad passt, wird
// vom Agenten je angewendet. Dient hier nur der Live-Warnung im Formular —
// die eigentliche Umrechnung bleibt in Rust.
function pathMappingMatches(path: string, host: string): boolean {
  if (!host) return false;
  return path === host || path.startsWith(`${host.replace(/\/+$/, "")}/`);
}

const EMPTY: Settings = {
  last_story_path: null,
  image_pool_path: null,
  default_story_folder: null,
  auto_copy_images: false,
  theme: "dark",
  api_key: null,
  api_base_url: null,
  model: null,
  chat_session_warning_threshold: null,
  chat_history_window: null,
  agent_path_mappings: null,
  agent_instructions_extra: null,
  git_versioning_enabled: true,
};

export default function SettingsPage() {
  const [draft, setDraft] = useState<Settings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Beim Mount die gespeicherten Settings laden.
  useEffect(() => {
    (async () => {
      try {
        const s = await invoke<Settings>("load_settings");
        setDraft({ ...EMPTY, ...s });
      } catch (e) {
        setError(String(e));
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  // Öffnet den nativen Ordner-Dialog und setzt das gewählte Pfad-Feld.
  async function pickFolder(field: "default_story_folder" | "image_pool_path") {
    try {
      setError(null);
      const path = await invoke<string | null>("pick_folder");
      if (path) setDraft((d) => ({ ...d, [field]: path }));
    } catch (e) {
      setError(String(e));
    }
  }

  async function save() {
    setError(null);
    setSaved(false);
    try {
      await invoke("save_settings", { settings: draft });
      setSaved(true);
    } catch (e) {
      setError(String(e));
    }
  }

  if (!loaded) {
    return (
      <div className="p-6 text-ink-muted text-sm">Lade Einstellungen…</div>
    );
  }

  return (
    <div className="p-6 flex flex-col h-full overflow-auto">
      <div className="flex items-center gap-3 mb-6">
        <h1 className="text-xl font-bold tracking-tight">Einstellungen</h1>
        <div className="flex-1" />
        <button
          onClick={save}
          className="text-xs border border-line-strong hover:border-ink-muted px-3 py-1.5 rounded inline-flex items-center gap-1.5 text-ink-secondary hover:text-ink"
        >
          <Save size={12} />
          Speichern
        </button>
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 text-red-400 text-sm bg-red-950/30 border border-red-900/50 rounded px-3 py-2">
          <AlertCircle size={14} />
          {error}
        </div>
      )}
      {saved && (
        <div className="mb-4 flex items-center gap-2 text-emerald-400 text-sm bg-emerald-950/30 border border-emerald-900/50 rounded px-3 py-2">
          <Check size={14} />
          Einstellungen gespeichert.
        </div>
      )}

      <div className="max-w-2xl space-y-6">
        {/* ── Story ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <FolderOpen size={13} /> Story
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">Standard-Ordner (Startpunkt des Story-Dialogs)</span>
              <div className="flex gap-2 mt-1">
                <input
                  value={draft.default_story_folder ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, default_story_folder: e.target.value || null }))}
                  placeholder="Kein Standard-Ordner"
                  className="flex-1 bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
                />
                <button
                  onClick={() => pickFolder("default_story_folder")}
                  className="text-xs border border-line-strong hover:border-ink-muted px-2 py-1.5 rounded inline-flex items-center gap-1 text-ink-secondary hover:text-ink shrink-0"
                >
                  <FolderSearch size={12} /> Durchsuchen…
                </button>
              </div>
            </label>

            <div className="text-sm">
              <span className="text-ink-muted text-xs">Zuletzt geöffnete Story (Auto-Open)</span>
              <div className="mt-1 text-ink-secondary text-xs truncate">
                {draft.last_story_path || "—"}
              </div>
            </div>
          </div>
        </section>

        {/* ── Bilder ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <Image size={13} /> Bilder
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">Bild-Pool-Ordner</span>
              <div className="flex gap-2 mt-1">
                <input
                  value={draft.image_pool_path ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, image_pool_path: e.target.value || null }))}
                  placeholder="Kein Bild-Pool"
                  className="flex-1 bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
                />
                <button
                  onClick={() => pickFolder("image_pool_path")}
                  className="text-xs border border-line-strong hover:border-ink-muted px-2 py-1.5 rounded inline-flex items-center gap-1 text-ink-secondary hover:text-ink shrink-0"
                >
                  <FolderSearch size={12} /> Durchsuchen…
                </button>
              </div>
            </label>

            <label className="flex items-center gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={draft.auto_copy_images}
                onChange={(e) => setDraft((d) => ({ ...d, auto_copy_images: e.target.checked }))}
                className="accent-ink-secondary"
              />
              <span className="text-ink-secondary">
                Bilder beim Import automatisch in den Story-Ordner kopieren
              </span>
            </label>
          </div>
        </section>

        {/* ── Darstellung ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <Palette size={13} /> Darstellung
          </h2>
          <label className="block text-sm">
            <span className="text-ink-muted text-xs">Theme</span>
            <div className="mt-1">
              <Dropdown
                value={draft.theme}
                options={[
                  { value: "dark", label: "Dunkel" },
                  { value: "light", label: "Hell" },
                ]}
                onChange={(v) => {
                  setDraft((d) => ({ ...d, theme: v }));
                  applyTheme(v); // Live-Vorschau, unabhängig vom "Speichern"-Klick
                }}
                placeholder="Theme wählen…"
                className="w-full"
              />
            </div>
          </label>
        </section>

        {/* ── Hermes-Chat ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <Bot size={13} /> Hermes-Chat
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">API-Server-URL</span>
              <input
                value={draft.api_base_url ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, api_base_url: e.target.value || null }))}
                placeholder="http://127.0.0.1:8643"
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">API-Key (wird nur lokal in der Settings-Datei gespeichert)</span>
              <input
                type="password"
                value={draft.api_key ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, api_key: e.target.value || null }))}
                placeholder="API_SERVER_KEY aus der Hermes-.env"
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">Modell (leer = Server-Standard)</span>
              <input
                value={draft.model ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value || null }))}
                placeholder="z.B. deepseek-v4-flash:0731-cloud"
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
              <span className="text-ink-faint text-xs">
                Leer lassen, damit der Hermes-API-Server sein Standardmodell (config.yaml → model.default) nutzt.
              </span>
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">Session-Warnung ab (Nachrichten)</span>
              <input
                type="number"
                min={1}
                value={draft.chat_session_warning_threshold ?? 20}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    chat_session_warning_threshold: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
              <span className="text-ink-faint text-xs">
                Ab dieser Nachrichtenanzahl zeigt das Chat-Panel eine „Neue Session empfohlen"-Warnung.
              </span>
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">Verlauf an Agenten (Nachrichten)</span>
              <input
                type="number"
                min={1}
                value={draft.chat_history_window ?? 20}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    chat_history_window: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
              <span className="text-ink-faint text-xs">
                Wie viele vorherige Nachrichten als Kontext an den Agenten geschickt werden (Sliding-Window).
              </span>
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">Zusätzliche Agenten-Anweisungen</span>
              <textarea
                value={draft.agent_instructions_extra ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, agent_instructions_extra: e.target.value || null }))}
                placeholder="z.B. Lade zuerst den Skill `sweb-story-authoring`."
                rows={2}
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted resize-none"
              />
              <span className="text-ink-faint text-xs">
                Wird an den System-Prompt des Chat-Agenten angehängt (z.B. ein Skill-Hinweis).
              </span>
            </label>
            <div className="text-sm">
              <span className="text-ink-muted text-xs">Pfad-Mappings (host → container)</span>
              <div className="mt-1 space-y-1.5">
                {(draft.agent_path_mappings ?? []).map((m, i) => (
                  <div key={i} className="flex gap-1.5 items-center">
                    <input
                      value={m.host}
                      onChange={(e) => {
                        const arr = [...(draft.agent_path_mappings ?? [])];
                        arr[i] = { ...arr[i], host: e.target.value };
                        setDraft((d) => ({ ...d, agent_path_mappings: arr }));
                      }}
                      placeholder="/Users/me/Documents/Obsidian"
                      className="flex-1 bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-xs text-ink focus:outline-none focus:border-ink-muted"
                    />
                    <span className="text-ink-faint text-xs">→</span>
                    <input
                      value={m.container}
                      onChange={(e) => {
                        const arr = [...(draft.agent_path_mappings ?? [])];
                        arr[i] = { ...arr[i], container: e.target.value };
                        setDraft((d) => ({ ...d, agent_path_mappings: arr }));
                      }}
                      placeholder="/workspace/obsidian"
                      className="flex-1 bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-xs text-ink focus:outline-none focus:border-ink-muted"
                    />
                    <button
                      onClick={() => {
                        const arr = [...(draft.agent_path_mappings ?? [])];
                        arr.splice(i, 1);
                        setDraft((d) => ({ ...d, agent_path_mappings: arr }));
                      }}
                      title="Mapping entfernen"
                      className="text-ink-faint hover:text-red-400 p-1 rounded shrink-0"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      agent_path_mappings: [...(d.agent_path_mappings ?? []), { host: "", container: "" }],
                    }))
                  }
                  className="text-xs text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
                >
                  <Plus size={11} /> Mapping hinzufügen
                </button>
              </div>
              <span className="text-ink-faint text-xs">
                Rechnet den Story-Pfad in den Container-Pfad um, den der Agent sieht (Docker-Mounts). Leer = kein Mapping.
              </span>
              {/* Live-Warnung: Mappings sind konfiguriert, aber keins passt auf
                  den aktuellen Story-Pfad — dann bekäme der Agent den rohen
                  Mac-Pfad, mit dem er im Container nichts anfangen kann (siehe
                  resolve_agent_story_path). Case-sensitiver Präfix-Vergleich,
                  wie in Rust — ein Tippfehler oder Groß/Kleinschreibungs-
                  Unterschied fällt so sofort auf, statt erst beim nächsten
                  Chat still zu verpuffen. */}
              {draft.last_story_path &&
                (draft.agent_path_mappings ?? []).length > 0 &&
                !(draft.agent_path_mappings ?? []).some((m) => pathMappingMatches(draft.last_story_path!, m.host)) && (
                  <p className="mt-1.5 text-xs text-amber-400 bg-amber-950/40 border border-amber-800 rounded px-2 py-1.5">
                    Kein Mapping passt auf den aktuellen Story-Pfad ({draft.last_story_path}). Der Agent bekäme diesen
                    Pfad unverändert — prüfe Groß-/Kleinschreibung und Präfix.
                  </p>
                )}
            </div>
            <p className="text-xs text-ink-faint">
              Verbindet das Chat-Sidepanel mit dem Hermes-API-Server (Port 8643), um gemeinsam an der Story zu arbeiten.
            </p>
          </div>
        </section>

        {/* ── Sicherheitsnetz ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <History size={13} /> Sicherheitsnetz
          </h2>
          <div className="space-y-3">
            <label className="flex items-center gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={draft.git_versioning_enabled}
                onChange={(e) => setDraft((d) => ({ ...d, git_versioning_enabled: e.target.checked }))}
                className="accent-ink-secondary"
              />
              <span className="text-ink-secondary">Git-Verlauf für Storys aktivieren</span>
            </label>
            <p className="text-xs text-ink-faint">
              Legt pro Story unsichtbar ein lokales Git-Repo an und macht vor/nach jeder Chat-Anfrage einen
              Checkpoint-Commit — ein Fallback, falls der Agent etwas Ungewolltes ändert. Wiederherstellen geht aktuell
              nur extern über die Git-CLI oder einen GUI-Client im Story-Ordner, es gibt noch keine Verlaufs-Ansicht in
              Sweb.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
