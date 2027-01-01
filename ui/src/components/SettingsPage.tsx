/** SettingsPage — Einstellungen für Sweb.
 *  Einfache Formular-Seite (kein Master-Detail): Sektionen für Story, Bilder
 *  und Darstellung. Lädt die Settings beim Mount, speichert sie explizit über
 *  den "Speichern"-Button. Pfad-Felder haben einen "Durchsuchen…"-Button, der
 *  den nativen Ordner-Dialog öffnet. */

import { useEffect, useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SAVED_EVENT } from "../lib/settingsEvents";
import { applyEditorFont, EDITOR_FONTS, normalizeEditorFont, type EditorFont } from "../lib/editorFont";
import { applyLanguage, languageOptions, normalizeLanguage } from "../i18n";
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
import SpeechSettingsSection from "./SpeechSettingsSection";
import TabletSettingsSection from "./TabletSettingsSection";
import { DEFAULT_SPEECH } from "../lib/readAloud";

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
  cull_enabled: false,
  cull_db_path: null,
  cull_url: null,
  theme: "dark",
  editor_font: null,
  language: null,
  api_key: null,
  api_base_url: null,
  model: null,
  chat_session_warning_threshold: null,
  agent_path_mappings: null,
  agent_instructions_extra: null,
  speech: DEFAULT_SPEECH,
  git_versioning_enabled: true,
};

export default function SettingsPage() {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Settings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // The settings as last loaded or saved: the page has no autosave, so it
  // shows when the form differs from them.
  const [savedJson, setSavedJson] = useState<string | null>(null);
  const dirty = savedJson !== null && JSON.stringify(draft) !== savedJson;
  useEffect(() => {
    if (dirty) setSaved(false);
  }, [dirty]);
  // cull's database as found next to the image pool (shown as the default).
  const [cullSuggestion, setCullSuggestion] = useState<string | null>(null);
  useEffect(() => {
    const pool = draft.image_pool_path?.trim();
    if (!pool) {
      setCullSuggestion(null);
      return;
    }
    let current = true;
    invoke<string | null>("suggest_cull_database", { poolPath: pool })
      .then((found) => { if (current) setCullSuggestion(found); })
      .catch(() => { if (current) setCullSuggestion(null); });
    return () => { current = false; };
  }, [draft.image_pool_path]);

  // Beim Mount die gespeicherten Settings laden.
  useEffect(() => {
    (async () => {
      try {
        const s = await invoke<Settings>("load_settings");
        const loadedSettings = { ...EMPTY, ...s };
        setDraft(loadedSettings);
        setSavedJson(JSON.stringify(loadedSettings));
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

  // ⌘S saves, as the button's tooltip says.
  const saveRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function save() {
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      await invoke("save_settings", { settings: draft });
      setSavedJson(JSON.stringify(draft));
      // Open panels that read settings once (the chat) pick the change up.
      window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT));
      await applyLanguage(draft.language);
      setSaved(true);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  saveRef.current = save;

  if (!loaded) {
    return (
      <div className="p-6 text-ink-muted text-sm">{t("settings.loading")}</div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Heading, save button and messages stay in view while the settings
          scroll: this is the one page without autosave. */}
      <div className="shrink-0 px-6 py-3 border-b border-line">
        <div className="max-w-2xl flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight">{t("nav.settings")}</h1>
          <div className="flex-1" />
          {dirty && <span className="text-xs text-amber-500">{t("settings.unsaved")}</span>}
          <button
            onClick={save}
            disabled={saving}
            title={t("settings.saveShortcut")}
            className={`text-xs border px-3 py-1.5 rounded inline-flex items-center gap-1.5 disabled:opacity-50 ${
              dirty
                ? "border-amber-600 text-amber-400 hover:text-amber-300 hover:border-amber-500"
                : "border-line-strong hover:border-ink-muted text-ink-secondary hover:text-ink"
            }`}
          >
            <Save size={12} />
            {t("settings.save")}
          </button>
        </div>
        {error && (
          <div className="max-w-2xl mt-3 flex items-center gap-2 text-negative-text text-sm bg-negative-bg border border-negative-border rounded px-3 py-2">
            <AlertCircle size={14} />
            {error}
          </div>
        )}
        {saved && (
          <div className="max-w-2xl mt-3 flex items-center gap-2 text-positive-text text-sm bg-positive-bg border border-positive-border rounded px-3 py-2">
            <Check size={14} />
            {t("settings.saved")}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-auto px-6 py-6">
      <div className="max-w-2xl space-y-6">
        {/* ── Story ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <FolderOpen size={13} /> {t("nav.story")}
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("settings.storyFolder")}</span>
              <div className="flex gap-2 mt-1">
                <input
                  value={draft.default_story_folder ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, default_story_folder: e.target.value || null }))}
                  placeholder={t("settings.noStoryFolder")}
                  className="flex-1 bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
                />
                <button
                  onClick={() => pickFolder("default_story_folder")}
                  className="text-xs border border-line-strong hover:border-ink-muted px-2 py-1.5 rounded inline-flex items-center gap-1 text-ink-secondary hover:text-ink shrink-0"
                >
                  <FolderSearch size={12} /> {t("settings.browse")}
                </button>
              </div>
            </label>

            <div className="text-sm">
              <span className="text-ink-muted text-xs">{t("settings.lastStory")}</span>
              <div className="mt-1 text-ink-secondary text-xs truncate">
                {draft.last_story_path || "—"}
              </div>
            </div>
          </div>
        </section>

        {/* ── Bilder ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <Image size={13} /> {t("nav.images")}
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("settings.imagePool")}</span>
              <div className="flex gap-2 mt-1">
                <input
                  value={draft.image_pool_path ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, image_pool_path: e.target.value || null }))}
                  placeholder={t("settings.noImagePool")}
                  className="flex-1 bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
                />
                <button
                  onClick={() => pickFolder("image_pool_path")}
                  className="text-xs border border-line-strong hover:border-ink-muted px-2 py-1.5 rounded inline-flex items-center gap-1 text-ink-secondary hover:text-ink shrink-0"
                >
                  <FolderSearch size={12} /> {t("settings.browse")}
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
                {t("settings.autoCopyImages")}
              </span>
            </label>

            <div className="pt-2 space-y-2">
              <label className="flex items-start gap-3 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.cull_enabled}
                  onChange={(e) => setDraft((d) => ({ ...d, cull_enabled: e.target.checked }))}
                  className="accent-ink-secondary mt-1"
                />
                <span>
                  <span className="text-ink-secondary">{t("settings.cullEnabled")}</span>
                  <span className="block text-xs text-ink-muted">{t("settings.cullHint")}</span>
                </span>
              </label>
              {draft.cull_enabled && (
                <label className="block text-sm pl-7">
                  <span className="text-ink-muted text-xs">{t("settings.cullDatabase")}</span>
                  <input
                    value={draft.cull_db_path ?? ""}
                    onChange={(e) => setDraft((d) => ({ ...d, cull_db_path: e.target.value || null }))}
                    placeholder={cullSuggestion ?? t("settings.cullDatabasePlaceholder")}
                    className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
                  />
                  <span className="block mt-1 text-xs text-ink-muted">
                    {draft.cull_db_path?.trim()
                      ? t("settings.cullDatabaseCustom")
                      : cullSuggestion
                        ? t("settings.cullDatabaseFound")
                        : t("settings.cullDatabaseMissing")}
                  </span>
                </label>
              )}
              {draft.cull_enabled && (
                <label className="block text-sm pl-7">
                  <span className="text-ink-muted text-xs">{t("settings.cullUrl")}</span>
                  <input
                    value={draft.cull_url ?? ""}
                    onChange={(e) => setDraft((d) => ({ ...d, cull_url: e.target.value || null }))}
                    placeholder="http://127.0.0.1:8280"
                    className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
                  />
                  <span className="block mt-1 text-xs text-ink-muted">{t("settings.cullUrlHint")}</span>
                </label>
              )}
            </div>
          </div>
        </section>

        <SpeechSettingsSection value={draft.speech} onChange={(speech) => setDraft((d) => ({ ...d, speech }))} />

        <TabletSettingsSection />

        {/* ── Darstellung ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <Palette size={13} /> {t("settings.appearance")}
          </h2>
          <label className="block text-sm">
            <span className="text-ink-muted text-xs">{t("settings.theme")}</span>
            <div className="mt-1">
              <Dropdown
                value={draft.theme}
                options={[
                  { value: "dark", label: t("settings.dark") },
                  { value: "light", label: t("settings.light") },
                ]}
                onChange={(v) => {
                  setDraft((d) => ({ ...d, theme: v }));
                  applyTheme(v); // Live-Vorschau, unabhängig vom "Speichern"-Klick
                }}
                placeholder={t("settings.chooseTheme")}
                className="w-full"
              />
            </div>
          </label>
          <div className="mt-3">
            <label htmlFor="editor-font" className="text-ink-muted text-xs">{t("settings.editorFont")}</label>
            <div className="mt-1">
              <Dropdown
                id="editor-font"
                value={normalizeEditorFont(draft.editor_font)}
                options={(Object.keys(EDITOR_FONTS) as EditorFont[]).map((font) => ({ value: font, label: t(`settings.editorFonts.${font}`) }))}
                showEmptyOption={false}
                onChange={(v) => {
                  setDraft((d) => ({ ...d, editor_font: v }));
                  applyEditorFont(v); // Live-Vorschau wie beim Farbschema
                }}
                className="w-full"
              />
            </div>
            <p
              className="mt-2 rounded border border-line bg-surface-1 px-3 py-2 text-sm text-ink leading-relaxed"
              style={{ fontFamily: "var(--editor-font)" }}
            >
              {t("settings.editorFontSample")}
            </p>
          </div>
          <div className="mt-3">
            <label htmlFor="ui-language" className="text-ink-muted text-xs">{t("settings.language")}</label>
            <div className="mt-1">
              <Dropdown
                id="ui-language"
                value={normalizeLanguage(draft.language)}
                options={[
                  { value: "auto", label: t("settings.automaticLanguage") },
                  ...languageOptions,
                ]}
                disabled={saving}
                showEmptyOption={false}
                onChange={(value) => {
                  setDraft((current) => ({ ...current, language: normalizeLanguage(value) }));
                  setSaved(false);
                }}
                className="w-full"
              />
            </div>
          </div>
        </section>

        {/* ── Hermes-Chat ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <Bot size={13} /> {t("settings.chat")}
          </h2>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("settings.serverUrl")}</span>
              <input
                value={draft.api_base_url ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, api_base_url: e.target.value || null }))}
                placeholder="http://127.0.0.1:8643"
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("settings.apiKey")}</span>
              <input
                type="password"
                value={draft.api_key ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, api_key: e.target.value || null }))}
                placeholder={t("settings.apiKeyPlaceholder")}
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("settings.model")}</span>
              <input
                value={draft.model ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value || null }))}
                placeholder={t("settings.modelPlaceholder")}
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted"
              />
              <span className="text-ink-faint text-xs">
                {t("settings.modelHelp")}
              </span>
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("settings.warningThreshold")}</span>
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
                {t("settings.warningHelp")}
              </span>
            </label>
            <label className="block text-sm">
              <span className="text-ink-muted text-xs">{t("settings.agentInstructions")}</span>
              <textarea
                value={draft.agent_instructions_extra ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, agent_instructions_extra: e.target.value || null }))}
                placeholder={t("settings.instructionsPlaceholder")}
                rows={2}
                className="mt-1 w-full bg-surface-1 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:outline-none focus:border-ink-muted resize-none"
              />
              <span className="text-ink-faint text-xs">
                {t("settings.instructionsHelp")}
              </span>
            </label>
            <div className="text-sm">
              <span className="text-ink-muted text-xs">{t("settings.pathMappings")}</span>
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
                      placeholder="/Users/name/Documents/Obsidian"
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
                      title={t("settings.removeMapping")}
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
                  <Plus size={11} /> {t("settings.addMapping")}
                </button>
              </div>
              <span className="text-ink-faint text-xs">
                {t("settings.mappingHelp")}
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
                    {t("settings.mappingWarning", { path: draft.last_story_path })}
                  </p>
                )}
            </div>
            <p className="text-xs text-ink-faint">
              {t("settings.chatHelp")}
            </p>
          </div>
        </section>

        {/* ── Sicherheitsnetz ── */}
        <section>
          <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
            <History size={13} /> {t("settings.versioning")}
          </h2>
          <div className="space-y-3">
            <label className="flex items-center gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={draft.git_versioning_enabled}
                onChange={(e) => setDraft((d) => ({ ...d, git_versioning_enabled: e.target.checked }))}
                className="accent-ink-secondary"
              />
              <span className="text-ink-secondary">{t("settings.enableGit")}</span>
            </label>
            <p className="text-xs text-ink-faint">
              {t("settings.gitHelp")}
            </p>
          </div>
        </section>
      </div>
      </div>
    </div>
  );
}
