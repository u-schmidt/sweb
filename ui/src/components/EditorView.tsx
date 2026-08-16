/** EditorView — eingebettete Editor-Sicht (ersetzt den Hauptbereich), damit das
 *  globale Chat-Panel rechts sichtbar bleibt. Bearbeitet generisch den Body
 *  einer Entität (Character/Location/Concept/Chapter-Notizen/world-lore).
 *
 *  Autosave, Obsidian-Stil (wie MarkdownEditor): Änderungen werden nach einer
 *  kurzen Schreibpause automatisch gespeichert; Schließen/Zurück speichert
 *  ausstehende Änderungen sofort statt sie zu verwerfen.
 *
 *  Navigation: Zurück (pop) + "Zurück zur Übersicht" (zum Stack-Boden). Die
 *  Herkunfts-View stellt ihre Auswahl über lastSelectedByView selbst wieder her.
 */

import { useEffect, useRef, useState } from "react";
import { invoke } from "../runtime/tauri";
import { AlertCircle, ArrowLeft, Check, Eye, Home, Loader2, Pencil } from "lucide-react";
import { renderMarkdown } from "../lib/markdown";
import type { Entity } from "../types";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  storyPath: string;
  entityId: string;
  onReload: () => Promise<void>;
  onBack: () => void;
  onToRoot: () => void;
}

const AUTOSAVE_DELAY_MS = 800;

type SaveStatus = "saved" | "saving" | "error";

export default function EditorView({ entities, bodies, storyPath, entityId, onReload, onBack, onToRoot }: Props) {
  // Scene-Versionen werden über den zusammengesetzten Key `${scene}::${id}`
  // identifiziert (die reine Versions-ID kollidiert über Szenen hinweg, z.B.
  // "V1" bei mehreren Szenen). Parse ihn in scene + id.
  const isSceneVersionKey = entityId.includes("::");
  const sceneVersionScene = isSceneVersionKey ? entityId.split("::")[0] : null;
  const sceneVersionId = isSceneVersionKey ? entityId.split("::")[1] : null;

  const entity = isSceneVersionKey
    ? entities.find((e) => e.type === "scene-version" && e.scene === sceneVersionScene && e.id === sceneVersionId) ?? null
    : entities.find((e) => e.id === entityId) ?? null;
  // Body-Key: Scene-Versionen liegen unter `${scene}::${id}` (nicht unter
  // entity.id), alle anderen Entitäten unter entity.id.
  const bodyKey = entity && entity.type === "scene-version" && entity.scene
    ? `${entity.scene}::${entity.id}`
    : entity
      ? entity.id
      : "";
  const initialBody = entity ? bodies[bodyKey] ?? "" : "";

  // Titel: Scene-Versionen haben kein eigenes `title` — baue ihn aus der
  // zugehörigen Scene + Label auf (z.B. "Treffen — Version V1").
  const displayTitle = entity
    ? entity.type === "scene-version"
      ? (() => {
          const scene = entity.scene ? entities.find((e) => e.id === entity.scene) : null;
          const base = scene?.title ?? entity.scene ?? entity.id;
          return `${base} — Version ${entity.label || entity.id}`;
        })()
      : entity.title
    : "";

  const [body, setBody] = useState(initialBody);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [error, setError] = useState<string | null>(null);

  const lastSavedRef = useRef(initialBody);
  const bodyRef = useRef(initialBody);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);

  // Bei Wechsel der offenen Entität (Stack-Push/Pop) den Editor neu seeden.
  // Hängt NUR von entityId ab, NICHT von initialBody: nach einem Autosave
  // ruft flushSave onReload() auf, das die Story neu lädt und bodies neu
  // aufbaut — initialBody ist dann ein neuer String (gleicher Inhalt, neue
  // Referenz). Würde der Effect darauf reagieren, setzte er body zurück und
  // die Textarea verlöre die Cursor-Position (Sprung ans Dateiende). Der
  // lokale Draft bleibt beim Reload unangetastet; nur ein echter
  // Entitätswechsel (neue entityId) reseedet.
  useEffect(() => {
    setBody(initialBody);
    lastSavedRef.current = initialBody;
    bodyRef.current = initialBody;
    setStatus("saved");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityId]);

  useEffect(() => {
    bodyRef.current = body;
  }, [body]);

  async function flushSave(currentBody: string) {
    if (!entity) return;
    if (currentBody === lastSavedRef.current) return;
    const generation = ++generationRef.current;
    setStatus("saving");
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity,
        body: currentBody,
      });
      await onReload();
      if (generation === generationRef.current) {
        lastSavedRef.current = currentBody;
        setStatus("saved");
      }
    } catch (e) {
      if (generation === generationRef.current) {
        setError(String(e));
        setStatus("error");
      }
    }
  }

  function handleChange(value: string) {
    setBody(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => flushSave(value), AUTOSAVE_DELAY_MS);
  }

  // Beim Unmount (Zurück/Übersicht): ausstehende Änderung sofort speichern.
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        flushSave(bodyRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function requestBack() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    flushSave(body).then(onBack);
  }

  function requestToRoot() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    flushSave(body).then(onToRoot);
  }

  if (!entity) {
    return (
      <div className="flex-1 min-h-0 p-6 text-ink-muted text-sm">
        Entität "{entityId}" nicht gefunden.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Header: Zurück + Titel + Modus + Zurück-zur-Übersicht */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-line shrink-0">
        <button
          onClick={requestBack}
          title="Zurück"
          aria-label="Zurück"
          className="text-ink-muted hover:text-ink p-1.5 rounded hover:bg-surface-1 shrink-0"
        >
          <ArrowLeft size={15} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-ink truncate">{displayTitle}</h2>
          <SaveStatusLine status={status} />
        </div>
        <div className="flex items-center border border-line-strong rounded overflow-hidden shrink-0">
          <button
            onClick={() => setMode("edit")}
            title="Bearbeiten"
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "edit" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Pencil size={11} /> Bearbeiten
          </button>
          <button
            onClick={() => setMode("preview")}
            title="Vorschau"
            className={`px-2 py-1 text-xs inline-flex items-center gap-1 ${
              mode === "preview" ? "bg-surface-2 text-ink" : "text-ink-muted hover:text-ink-secondary"
            }`}
          >
            <Eye size={11} /> Vorschau
          </button>
        </div>
        <button
          onClick={requestToRoot}
          title="Zurück zur Übersicht"
          aria-label="Zurück zur Übersicht"
          className="text-ink-muted hover:text-ink p-1.5 rounded hover:bg-surface-1 shrink-0"
        >
          <Home size={15} />
        </button>
      </div>

      {/* Inhalt: Textarea oder Vorschau */}
      {mode === "edit" ? (
        <textarea
          value={body}
          onChange={(e) => handleChange(e.target.value)}
          spellCheck={false}
          autoFocus
          className="flex-1 min-h-0 w-full bg-surface-0 border-0 p-4 text-sm text-ink focus:outline-none resize-none font-mono leading-relaxed"
          placeholder="## Physical Appearance&#10;...&#10;&#10;## History&#10;..."
        />
      ) : (
        <div className="flex-1 w-full overflow-auto bg-surface-0 p-4 text-sm text-ink-secondary">
          {body.trim() ? renderMarkdown(body) : <p className="text-ink-faint">Nichts zu zeigen.</p>}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 text-red-400 text-xs px-4 py-2 border-t border-line">
          <AlertCircle size={12} className="shrink-0" />
          <span className="flex-1">Speichern fehlgeschlagen: {error}</span>
          <button
            onClick={() => flushSave(body)}
            className="text-ink-secondary hover:text-ink underline underline-offset-2 shrink-0"
          >
            Erneut versuchen
          </button>
        </div>
      )}
    </div>
  );
}

function SaveStatusLine({ status }: { status: SaveStatus }) {
  if (status === "saving") {
    return (
      <p className="text-[11px] text-ink-muted inline-flex items-center gap-1">
        <Loader2 size={10} className="animate-spin" /> Speichert…
      </p>
    );
  }
  if (status === "error") {
    return (
      <p className="text-[11px] text-red-400 inline-flex items-center gap-1">
        <AlertCircle size={10} /> Nicht gespeichert
      </p>
    );
  }
  return (
    <p className="text-[11px] text-ink-faint inline-flex items-center gap-1">
      <Check size={10} /> Gespeichert
    </p>
  );
}
