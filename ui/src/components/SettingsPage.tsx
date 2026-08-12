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
} from "lucide-react";
import type { Settings } from "../types";
import Dropdown from "./Dropdown";

const EMPTY: Settings = {
  last_story_path: null,
  image_pool_path: null,
  default_story_folder: null,
  auto_copy_images: false,
  theme: "dark",
  api_key: null,
  api_base_url: null,
  chat_session_warning_threshold: null,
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
      <div className="p-6 text-zinc-500 text-sm">Lade Einstellungen…</div>
    );
  }

  return (
    <div className="p-6 flex flex-col h-full overflow-auto">
      <div className="flex items-center gap-3 mb-6">
        <h1 className="text-xl font-bold tracking-tight">Einstellungen</h1>
        <div className="flex-1" />
        <button
          onClick={save}
          className="text-xs border border-zinc-700 hover:border-zinc-500 px-3 py-1.5 rounded inline-flex items-center gap-1.5 text-zinc-300 hover:text-zinc-100"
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
          <h2 className="text-xs font-medium text-zinc-400 uppercase tracking-wide mb-3 flex items-center gap-2">
            <FolderOpen size={13} /> Story
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-zinc-500 text-xs">Standard-Ordner (Startpunkt des Story-Dialogs)</span>
              <div className="flex gap-2 mt-1">
                <input
                  value={draft.default_story_folder ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, default_story_folder: e.target.value || null }))}
                  placeholder="Kein Standard-Ordner"
                  className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
                />
                <button
                  onClick={() => pickFolder("default_story_folder")}
                  className="text-xs border border-zinc-700 hover:border-zinc-500 px-2 py-1.5 rounded inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200 shrink-0"
                >
                  <FolderSearch size={12} /> Durchsuchen…
                </button>
              </div>
            </label>

            <div className="text-sm">
              <span className="text-zinc-500 text-xs">Zuletzt geöffnete Story (Auto-Open)</span>
              <div className="mt-1 text-zinc-400 text-xs truncate">
                {draft.last_story_path || "—"}
              </div>
            </div>
          </div>
        </section>

        {/* ── Bilder ── */}
        <section>
          <h2 className="text-xs font-medium text-zinc-400 uppercase tracking-wide mb-3 flex items-center gap-2">
            <Image size={13} /> Bilder
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-zinc-500 text-xs">Bild-Pool-Ordner</span>
              <div className="flex gap-2 mt-1">
                <input
                  value={draft.image_pool_path ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, image_pool_path: e.target.value || null }))}
                  placeholder="Kein Bild-Pool"
                  className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
                />
                <button
                  onClick={() => pickFolder("image_pool_path")}
                  className="text-xs border border-zinc-700 hover:border-zinc-500 px-2 py-1.5 rounded inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200 shrink-0"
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
                className="accent-zinc-400"
              />
              <span className="text-zinc-300">
                Bilder beim Import automatisch in den Story-Ordner kopieren
              </span>
            </label>
          </div>
        </section>

        {/* ── Darstellung ── */}
        <section>
          <h2 className="text-xs font-medium text-zinc-400 uppercase tracking-wide mb-3 flex items-center gap-2">
            <Palette size={13} /> Darstellung
          </h2>
          <label className="block text-sm">
            <span className="text-zinc-500 text-xs">Theme</span>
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
            <span className="text-zinc-600 text-xs">
              Bisher nur die Kopfzeile + Seitenleiste folgen dem Theme — der Rest der App wird noch umgestellt.
            </span>
          </label>
        </section>

        {/* ── Hermes-Chat ── */}
        <section>
          <h2 className="text-xs font-medium text-zinc-400 uppercase tracking-wide mb-3 flex items-center gap-2">
            <Bot size={13} /> Hermes-Chat
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-zinc-500 text-xs">API-Server-URL</span>
              <input
                value={draft.api_base_url ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, api_base_url: e.target.value || null }))}
                placeholder="http://127.0.0.1:8643"
                className="mt-1 w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
              />
            </label>
            <label className="block text-sm">
              <span className="text-zinc-500 text-xs">API-Key (wird nur lokal in der Settings-Datei gespeichert)</span>
              <input
                type="password"
                value={draft.api_key ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, api_key: e.target.value || null }))}
                placeholder="API_SERVER_KEY aus der Hermes-.env"
                className="mt-1 w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
              />
            </label>
            <label className="block text-sm">
              <span className="text-zinc-500 text-xs">Session-Warnung ab (Nachrichten)</span>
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
                className="mt-1 w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
              />
              <span className="text-zinc-600 text-xs">
                Ab dieser Nachrichtenanzahl zeigt das Chat-Panel eine „Neue Session empfohlen"-Warnung.
              </span>
            </label>
            <p className="text-xs text-zinc-600">
              Verbindet das Chat-Sidepanel mit dem Hermes-API-Server (Port 8643), um gemeinsam an der Story zu arbeiten.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
