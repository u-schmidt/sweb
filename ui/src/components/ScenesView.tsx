/** ScenesView — Master-Detail für Szenen (einheitliches Editier-Konzept).
 *
 *  Editing-Regeln:
 *  - Szene-Metadaten: Lesend bis "Bearbeiten" gedrückt wird, dann Speichern/Abbrechen.
 *  - Versions-Body: Lesend bis "Version bearbeiten" gedrückt wird, dann Markdown-Editor.
 *  - Kein permanenter Inline-Beat-Editor mehr; Beats sind Teil des Markdown-Bodys.
 *  - Szene anlegen/löschen in der linken Liste.
 *  - Events koppeln über `event:` und `timeline_after:` in den Metadaten.
 */

import { useEffect, useState } from "react";
import { invoke } from "../runtime/tauri";
import {
  BookOpen,
  MapPin,
  Users,
  GitBranch,
  Star,
  Plus,
  Trash2,
  X,
  Edit3,
  Check,
  ChevronDown,
} from "lucide-react";
import type { Entity } from "../types";
import ImagesSection from "./ImagesSection";
import MarkdownEditor from "./MarkdownEditor";
import EntityListColumn from "./shared/EntityListColumn";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  storyPath: string;
  storySlug: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
  onFocusChange?: (id: string | null) => void;
  // Cross-View-Deep-Link: von einer anderen Sicht verlinkte Szene, die beim
  // Wechsel hierher sofort ausgewählt werden soll (z.B. von der Orte-Detailseite).
  focusRequestId?: string | null;
  onConsumeFocusRequest?: () => void;
  // Zuletzt gewählte Szene dieser Sicht (von App.tsx über onFocusChange
  // gemerkt), greift beim Mount nur, wenn kein focusRequestId ansteht.
  initialSelectedId?: string | null;
}

export default function ScenesView({
  entities,
  bodies,
  storyPath,
  storySlug,
  imagePoolPath,
  onPickImagePool,
  onImagePoolLoading,
  onReload,
  onFocusChange,
  focusRequestId,
  onConsumeFocusRequest,
  initialSelectedId,
}: Props) {
  const scenes = entities.filter((e) => e.type === "scene");
  const versions = entities.filter((e) => e.type === "scene-version");
  const characters = entities.filter((e) => e.type === "character");
  const locations = entities.filter((e) => e.type === "location");
  const events = entities.filter((e) => e.type === "event");
  const storylines = entities.filter((e) => e.type === "storyline");

  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (focusRequestId && scenes.some((s) => s.id === focusRequestId)) return focusRequestId;
    if (initialSelectedId && scenes.some((s) => s.id === initialSelectedId)) return initialSelectedId;
    return scenes[0]?.id ?? null;
  });
  const [activeVersion, setActiveVersion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Beim Mount die initiale Auswahl dem Chat-Kontext melden.
  useEffect(() => {
    if (selectedId) onFocusChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deckt den Fall ab, dass ScenesView schon gemountet ist und ein neuer
  // Deep-Link eintrifft (der useState-Initializer greift nur beim Mount).
  useEffect(() => {
    if (focusRequestId && scenes.some((s) => s.id === focusRequestId)) {
      setSelectedId(focusRequestId);
      onFocusChange?.(focusRequestId);
      onConsumeFocusRequest?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequestId]);

  // Modals / Edit-States
  const [createSceneOpen, setCreateSceneOpen] = useState(false);
  const [createVersionOpen, setCreateVersionOpen] = useState(false);
  const [editingScene, setEditingScene] = useState(false);
  const [sceneDrafts, setSceneDrafts] = useState<Partial<Entity>>({});
  const [editingVersion, setEditingVersion] = useState(false);
  const [confirmDeleteScene, setConfirmDeleteScene] = useState(false);
  const [confirmDeleteVersion, setConfirmDeleteVersion] = useState(false);

  const selected = scenes.find((s) => s.id === selectedId) ?? null;

  const sceneVersions = selected
    ? versions.filter((v) => v.scene === selected.id)
    : [];

  const effectiveVersion =
    sceneVersions.find((v) => v.id === activeVersion) ?? sceneVersions[0] ?? null;

  const versionBody = selected && effectiveVersion
    ? bodies[`${selected.id}::${effectiveVersion.id}`] ?? ""
    : "";

  const charName = (id: string) => characters.find((c) => c.id === id)?.title ?? id;
  const locName = (id: string) => locations.find((l) => l.id === id)?.title ?? id;
  const eventName = (id: string) => events.find((e) => e.id === id)?.title ?? id;

  const beats = extractBeats(versionBody);
  const prose = extractProse(versionBody);

  // ───────────────────────── Speichern

  async function saveSceneMeta() {
    if (!selected || Object.keys(sceneDrafts).length === 0) return;
    setError(null);
    try {
      const updated = { ...selected, ...sceneDrafts, type: "scene" };
      await invoke("update_entity", {
        path: storyPath,
        entity: updated,
        body: bodies[selected.id] ?? "",
      });
      setSceneDrafts({});
      setEditingScene(false);
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  async function saveVersionBody(newBody: string) {
    if (!selected || !effectiveVersion) return;
    setError(null);
    try {
      await invoke("update_entity", {
        path: storyPath,
        entity: { ...effectiveVersion, type: "scene-version" },
        body: newBody,
      });
      setEditingVersion(false);
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  // ───────────────────────── Navigation

  function selectScene(id: string) {
    setSelectedId(id);
    setActiveVersion(null);
    resetEditors();
    onFocusChange?.(id);
  }

  function resetEditors() {
    setEditingScene(false);
    setSceneDrafts({});
    setEditingVersion(false);
    setConfirmDeleteScene(false);
    setConfirmDeleteVersion(false);
    setCreateVersionOpen(false);
  }

  // ───────────────────────── Szene CRUD

  async function createScene(sceneId: string, title: string) {
    setError(null);
    try {
      await invoke("create_scene", {
        path: storyPath,
        sceneId,
        story: storySlug,
        title,
        focus: "",
        location: "",
        characters: [],
      });
      setCreateSceneOpen(false);
      setSelectedId(sceneId);
      resetEditors();
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  async function deleteScene() {
    if (!selected) return;
    setError(null);
    try {
      await invoke("delete_scene", {
        path: storyPath,
        sceneId: selected.id,
      });
      setSelectedId(null);
      resetEditors();
      await onReload();
    } catch (e) {
      setError(String(e));
      setConfirmDeleteScene(false);
    }
  }

  // ───────────────────────── Version CRUD

  async function createVersion(versionId: string, label: string) {
    if (!selected) return;
    setError(null);
    try {
      await invoke("create_scene_version", {
        path: storyPath,
        sceneId: selected.id,
        versionId,
        label,
        status: "draft",
      });
      setCreateVersionOpen(false);
      setActiveVersion(versionId);
      setConfirmDeleteVersion(false);
      await onReload();
    } catch (e) {
      setError(String(e));
    }
  }

  async function deleteVersion() {
    if (!selected || !effectiveVersion) return;
    setError(null);
    try {
      await invoke("delete_scene_version", {
        path: storyPath,
        sceneId: selected.id,
        versionId: effectiveVersion.id,
      });
      setActiveVersion(null);
      setConfirmDeleteVersion(false);
      await onReload();
    } catch (e) {
      setError(String(e));
      setConfirmDeleteVersion(false);
    }
  }

  // ───────────────────────── Render

  return (
    <div className="flex flex-1 min-h-0">
      {/* Szenen-Liste */}
      <EntityListColumn
        icon={<BookOpen size={14} className="text-zinc-500" />}
        label="Szenen"
        items={scenes}
        selectedId={selectedId}
        onSelect={selectScene}
        onCreate={() => setCreateSceneOpen(true)}
        createTitle="Szene anlegen"
        emptyText="Keine Szenen."
        renderSubtitle={(s) => {
          const vCount = versions.filter((v) => v.scene === s.id).length;
          return (
            <div className="text-xs text-zinc-500 flex items-center gap-2 mt-0.5">
              {s.focus && <span className="inline-flex items-center gap-1"><Star size={10} className="text-amber-400" /> {charName(s.focus)}</span>}
              <span>{vCount} Version{vCount === 1 ? "" : "en"}</span>
            </div>
          );
        }}
      />

      {/* Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500">Wähle oder lege eine Szene an.</p>
        ) : (
          <div className="max-w-3xl">
            <div className="flex items-start justify-between gap-4">
              <h1 className="text-2xl font-bold tracking-tight">{selected.title}</h1>
              <div className="flex items-center gap-2 shrink-0">
                {confirmDeleteScene ? (
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <span className="text-zinc-400">Löschen?</span>
                    <button onClick={deleteScene} className="text-red-400 hover:text-red-300 font-medium">Ja</button>
                    <button onClick={() => setConfirmDeleteScene(false)} className="text-zinc-500 hover:text-zinc-300">Nein</button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmDeleteScene(true)}
                    title="Szene löschen"
                    className="text-zinc-600 hover:text-red-400 transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </div>

            {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

            {/* Knoten-Metadaten (editierbar) */}
            <MetaCard
              title="Szene"
              editing={editingScene}
              onEdit={() => {
                setSceneDrafts({});
                setEditingScene(true);
              }}
              onSave={saveSceneMeta}
              onCancel={() => {
                setSceneDrafts({});
                setEditingScene(false);
              }}
            >
              {editingScene ? (
                <SceneMetaEditor
                  draft={sceneDrafts}
                  entity={selected}
                  characters={characters}
                  locations={locations}
                  events={events}
                  storylines={storylines}
                  onChange={setSceneDrafts}
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                  <Field icon={<Star size={13} className="text-amber-400" />} label="Titel" value={selected.title} />
                  <Field icon={<Star size={13} className="text-amber-400" />} label="Fokus" value={selected.focus ? charName(selected.focus) : "—"} />
                  <Field icon={<MapPin size={13} />} label="Ort" value={selected.location ? locName(selected.location) : "—"} />
                  <Field icon={<GitBranch size={13} />} label="Event" value={selected.event ? eventName(selected.event) : "—"} />
                  <Field icon={<GitBranch size={13} />} label="Nach" value={selected.timeline_after ? eventName(selected.timeline_after) : "—"} />
                  {selected.characters?.length ? (
                    <Field
                      icon={<Users size={13} />}
                      label="Anwesend"
                      value={selected.characters.map(charName).join(", ")}
                      wide
                    />
                  ) : null}
                  {selected.storylines?.length ? (
                    <Field
                      icon={<GitBranch size={13} />}
                      label="Storylines"
                      value={selected.storylines.join(", ")}
                      wide
                    />
                  ) : null}
                </div>
              )}
            </MetaCard>

            {/* Versions-Tabs */}
            <div className="mt-6 flex items-center gap-2 flex-wrap">
              <span className="text-xs text-zinc-500 uppercase tracking-wide mr-1">Versionen</span>
              {sceneVersions.length === 0 ? (
                <span className="text-xs text-zinc-600">Keine</span>
              ) : (
                sceneVersions.map((v) => {
                  const isActive = effectiveVersion?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      onClick={() => setActiveVersion(v.id)}
                      className={`px-3 py-1.5 rounded text-xs font-medium border transition-colors ${
                        isActive
                          ? "bg-zinc-100 text-zinc-900 border-zinc-100"
                          : "bg-transparent text-zinc-400 border-zinc-700 hover:border-zinc-500"
                      }`}
                    >
                      {v.label || v.id}
                      {v.status === "final" && <span className="ml-1 text-emerald-400">✓</span>}
                    </button>
                  );
                })
              )}

              <button
                onClick={() => setCreateVersionOpen(true)}
                className="px-2.5 py-1.5 rounded text-xs font-medium border border-dashed border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 inline-flex items-center gap-1"
              >
                <Plus size={12} /> Version
              </button>

              {effectiveVersion && (
                confirmDeleteVersion ? (
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <span className="text-zinc-400">Löschen?</span>
                    <button onClick={deleteVersion} className="text-red-400 hover:text-red-300 font-medium">Ja</button>
                    <button onClick={() => setConfirmDeleteVersion(false)} className="text-zinc-500 hover:text-zinc-300">Nein</button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmDeleteVersion(true)}
                    title="Version löschen"
                    className="text-zinc-600 hover:text-red-400 transition-colors"
                  >
                    <Trash2 size={14} />
                  </button>
                )
              )}
            </div>

            {/* Versions-Body (lesend) */}
            {effectiveVersion && (
              <div className="mt-6">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide">
                    Version {effectiveVersion.label || effectiveVersion.id}
                  </h2>
                  <button
                    onClick={() => setEditingVersion(true)}
                    className="text-xs inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200"
                  >
                    <Edit3 size={12} />
                    Bearbeiten
                  </button>
                </div>

                {/* Beats */}
                <div className="mb-4">
                  <h3 className="text-xs text-zinc-500 uppercase tracking-wide mb-2">Beats</h3>
                  {beats.length === 0 ? (
                    <p className="text-sm text-zinc-600">Keine Beats.</p>
                  ) : (
                    <ol className="space-y-1">
                      {beats.map((beat, i) => (
                        <li key={i} className="text-sm text-zinc-300 flex gap-3">
                          <span className="text-zinc-600 font-mono text-xs pt-0.5">{i + 1}.</span>
                          <span>{beat}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                {/* Ausformulierung */}
                {prose && (
                  <div>
                    <h3 className="text-xs text-zinc-500 uppercase tracking-wide mb-2">Ausformulierung</h3>
                    <div className="text-sm text-zinc-300 whitespace-pre-wrap leading-relaxed">{prose}</div>
                  </div>
                )}
              </div>
            )}

            {/* Bilder */}
            <ImagesSection
              images={selected.images ?? []}
              imagePoolPath={imagePoolPath}
              storyPath={storyPath}
              onChange={async (newImages) => {
                try {
                  await invoke("update_entity", {
                    path: storyPath,
                    entity: { ...selected, images: newImages },
                    body: bodies[selected.id] ?? "",
                  });
                  await onReload();
                } catch (e) {
                  console.error(e);
                }
              }}
              onPickPool={onPickImagePool}
              onLoading={onImagePoolLoading}
            />
          </div>
        )}
      </div>

      {createSceneOpen && (
        <CreateSceneModal
          onCancel={() => setCreateSceneOpen(false)}
          onCreate={createScene}
          existingIds={scenes.map((s) => s.id)}
        />
      )}

      {createVersionOpen && selected && (
        <CreateVersionModal
          sceneTitle={selected.title}
          onCancel={() => setCreateVersionOpen(false)}
          onCreate={createVersion}
        />
      )}

      {editingVersion && effectiveVersion && selected && (
        <MarkdownEditor
          title={`${selected.title} — Version ${effectiveVersion.label || effectiveVersion.id}`}
          initialBody={versionBody}
          onSave={async (body) => {
            await saveVersionBody(body);
          }}
          onClose={() => setEditingVersion(false)}
        />
      )}
    </div>
  );
}

// ───────────────────────── Hilfskomponenten

function MetaCard({
  title,
  editing,
  onEdit,
  onSave,
  onCancel,
  children,
}: {
  title: string;
  editing: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border border-zinc-800 rounded-lg p-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">{title}</span>
        {editing ? (
          <span className="inline-flex items-center gap-2 text-xs">
            <button onClick={onSave} className="text-zinc-100 hover:text-white font-medium inline-flex items-center gap-1">
              <Check size={12} /> Speichern
            </button>
            <button onClick={onCancel} className="text-zinc-500 hover:text-zinc-300">Abbrechen</button>
          </span>
        ) : (
          <button onClick={onEdit} className="text-xs text-zinc-500 hover:text-zinc-200 inline-flex items-center gap-1">
            <Edit3 size={12} /> Bearbeiten
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

function Field({
  icon,
  label,
  value,
  wide = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  wide?: boolean;
}) {
  return (
    <div className={`flex items-center gap-2 ${wide ? "col-span-2" : ""}`}>
      {icon}
      <span className="text-zinc-500">{label}:</span>
      <span className="text-zinc-200">{value}</span>
    </div>
  );
}

function SceneMetaEditor({
  draft,
  entity,
  characters,
  locations,
  events,
  storylines,
  onChange,
}: {
  draft: Partial<Entity>;
  entity: Entity;
  characters: Entity[];
  locations: Entity[];
  events: Entity[];
  storylines: Entity[];
  onChange: (d: Partial<Entity>) => void;
}) {
  const title = draft.title ?? entity.title ?? "";
  // WICHTIG: `draft.focus ?? entity.focus` würde bei undefined auf den alten
  // entity-Wert zurückfallen — dann ließe sich ein Feld nicht auf "kein Wert"
  // zurücksetzen (Dropdown bliebe auf dem alten Eintrag). Stattdessen prüfen,
  // ob der Key im Draft überhaupt gesetzt ist (auch auf undefined).
  const draftHas = (k: keyof Entity) => Object.prototype.hasOwnProperty.call(draft, k);
  const focusId = draftHas("focus") ? (draft.focus ?? "") : (entity.focus ?? "");
  const locationId = draftHas("location") ? (draft.location ?? "") : (entity.location ?? "");
  const eventId = draftHas("event") ? (draft.event ?? "") : (entity.event ?? "");
  // "Timeline nach" ist nur relevant, wenn kein Event gekoppelt ist.
  const afterId = eventId
    ? ""
    : draftHas("timeline_after")
      ? (draft.timeline_after ?? "")
      : (entity.timeline_after ?? "");
  const present = draft.characters ?? entity.characters ?? [];
  const selectedStorylines = draft.storylines ?? entity.storylines ?? [];

  // Wenn ein Event gewählt wird, darf es kein eigenes timeline_after geben.
  function setEvent(id: string) {
    if (id) {
      onChange({ ...draft, event: id, timeline_after: undefined });
    } else {
      onChange({ ...draft, event: undefined });
    }
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
      <div className="col-span-2">
        <label className="block text-xs text-zinc-500 mb-1">Titel</label>
        <input
          value={title}
          onChange={(e) => onChange({ ...draft, title: e.target.value })}
          className="w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
        />
      </div>

      <div>
        <label className="block text-xs text-zinc-500 mb-1">Fokus-Charakter</label>
        <EntityDropdown
          value={focusId}
          options={characters}
          placeholder="— Charakter —"
          onChange={(id) => onChange({ ...draft, focus: id || undefined })}
        />
      </div>

      <div>
        <label className="block text-xs text-zinc-500 mb-1">Ort</label>
        <EntityDropdown
          value={locationId}
          options={locations}
          placeholder="— Ort —"
          onChange={(id) => onChange({ ...draft, location: id || undefined })}
        />
      </div>

      <div>
        <label className="block text-xs text-zinc-500 mb-1">Event</label>
        <EntityDropdown
          value={eventId}
          options={events}
          placeholder="— Event —"
          onChange={setEvent}
        />
      </div>

      <div className={`${eventId ? "opacity-50 pointer-events-none" : ""}`}>
        <label className="block text-xs text-zinc-500 mb-1">Timeline nach</label>
        <EntityDropdown
          value={afterId}
          options={events}
          placeholder="— Vorgänger —"
          onChange={(id) => onChange({ ...draft, timeline_after: id || undefined })}
        />
      </div>
      {eventId && <p className="col-span-2 text-xs text-zinc-500 -mt-1"><GitBranch size={10} className="inline mr-1" />Timeline-Position kommt vom gekoppelten Event.</p>}

      <div className="col-span-2">
        <label className="block text-xs text-zinc-500 mb-1">Anwesende Charaktere</label>
        <div className="flex flex-wrap gap-1.5">
          {characters.map((c) => {
            const active = present.includes(c.id);
            return (
              <button
                key={c.id}
                onClick={() => {
                  const next = active
                    ? present.filter((id) => id !== c.id)
                    : [...present, c.id];
                  onChange({ ...draft, characters: next });
                }}
                className={`text-xs px-2 py-1 rounded border transition-colors ${
                  active
                    ? "bg-zinc-200 text-zinc-900 border-zinc-200"
                    : "bg-zinc-900 text-zinc-400 border-zinc-700 hover:border-zinc-500"
                }`}
              >
                {c.title}
              </button>
            );
          })}
        </div>
      </div>

      <div className="col-span-2">
        <label className="block text-xs text-zinc-500 mb-1">Storylines</label>
        {storylines.length === 0 ? (
          <p className="text-xs text-zinc-600">Noch keine Storylines angelegt.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {storylines.map((sl) => {
              const active = selectedStorylines.includes(sl.id);
              return (
                <button
                  key={sl.id}
                  onClick={() => {
                    const next = active
                      ? selectedStorylines.filter((id) => id !== sl.id)
                      : [...selectedStorylines, sl.id];
                    onChange({ ...draft, storylines: next });
                  }}
                  className={`text-xs px-2 py-1 rounded border transition-colors ${
                    active
                      ? "bg-cyan-200 text-zinc-900 border-cyan-200"
                      : "bg-zinc-900 text-zinc-400 border-zinc-700 hover:border-zinc-500"
                  }`}
                >
                  {sl.title}
                </button>
              );
            })}
            {/* Verwaiste Storyline-Referenzen (ID zeigt auf keine existierende Storyline) */}
            {selectedStorylines
              .filter((id) => !storylines.some((sl) => sl.id === id))
              .map((orphanId) => (
                <button
                  key={orphanId}
                  onClick={() =>
                    onChange({
                      ...draft,
                      storylines: selectedStorylines.filter((id) => id !== orphanId),
                    })
                  }
                  title="Storyline existiert nicht mehr — Klick zum Entfernen"
                  className="text-xs px-2 py-1 rounded border border-red-500/40 bg-red-950/30 text-red-400 inline-flex items-center gap-1 hover:bg-red-900/30"
                >
                  {orphanId} <X size={11} />
                </button>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

function EntityDropdown({
  value,
  options,
  placeholder,
  onChange,
}: {
  value: string;
  options: Entity[];
  placeholder: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.id === value);

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="w-full text-left bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-sm focus:outline-none focus:border-zinc-500 flex items-center justify-between"
      >
        <span className={selected ? "text-zinc-100" : "text-zinc-500"}>
          {selected?.title ?? placeholder}
        </span>
        <ChevronDown size={12} className="text-zinc-500" />
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-full border border-zinc-700 bg-zinc-900 rounded shadow-lg max-h-48 overflow-auto">
          <button
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
            className="w-full text-left px-2 py-1.5 text-xs text-zinc-500 hover:bg-zinc-800"
          >
            {placeholder}
          </button>
          {options.map((o) => (
            <button
              key={o.id}
              onClick={() => {
                onChange(o.id);
                setOpen(false);
              }}
              className={`w-full text-left px-2 py-1.5 text-xs hover:bg-zinc-800 ${
                o.id === value ? "text-zinc-100 bg-zinc-800" : "text-zinc-400"
              }`}
            >
              {o.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CreateSceneModal({
  onCancel,
  onCreate,
  existingIds,
}: {
  onCancel: () => void;
  onCreate: (sceneId: string, title: string) => Promise<void>;
  existingIds: string[];
}) {
  const [sceneId, setSceneId] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const fullId = sceneId.trim();
  const finalId = fullId.startsWith("scene-") ? fullId : fullId ? `scene-${fullId}` : "";
  const duplicate = existingIds.includes(finalId);

  async function submit() {
    if (!finalId || !title.trim() || duplicate) return;
    setBusy(true);
    try {
      await onCreate(finalId, title.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className="w-[26rem] max-w-[90vw] border border-zinc-700 bg-zinc-900 rounded-lg shadow-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-zinc-100">Neue Szene</h3>
          <button onClick={onCancel} className="text-zinc-500 hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>

        <label className="block text-xs text-zinc-400 mb-1">ID (z.B. 105)</label>
        <input
          value={sceneId}
          onChange={(e) => setSceneId(e.target.value)}
          placeholder="105"
          className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-1.5 text-sm text-zinc-100 mb-3 focus:outline-none focus:border-zinc-500"
        />
        {finalId && <p className="text-xs text-zinc-500 mb-2">Wird zu: {finalId}</p>}
        {duplicate && <p className="text-xs text-red-400 mb-2">ID existiert bereits.</p>}

        <label className="block text-xs text-zinc-400 mb-1">Titel</label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Titel der Szene"
          className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-1.5 text-sm text-zinc-100 mb-4 focus:outline-none focus:border-zinc-500"
        />

        <div className="flex items-center justify-end gap-2">
          <button onClick={onCancel} className="text-xs text-zinc-400 hover:text-zinc-200 px-3 py-1.5 rounded">
            Abbrechen
          </button>
          <button
            onClick={submit}
            disabled={busy || !finalId || !title.trim() || duplicate}
            className="text-xs bg-zinc-100 text-zinc-900 hover:bg-zinc-200 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {busy ? "Anlegen…" : "Anlegen"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreateVersionModal({
  sceneTitle,
  onCancel,
  onCreate,
}: {
  sceneTitle: string;
  onCancel: () => void;
  onCreate: (versionId: string, label: string) => Promise<void>;
}) {
  const [versionId, setVersionId] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!versionId.trim()) return;
    setBusy(true);
    try {
      await onCreate(versionId.trim(), label.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className="w-[26rem] max-w-[90vw] border border-zinc-700 bg-zinc-900 rounded-lg shadow-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-zinc-100">Neue Version</h3>
          <button onClick={onCancel} className="text-zinc-500 hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>
        <p className="text-xs text-zinc-500 mb-3">Szene: {sceneTitle}</p>

        <label className="block text-xs text-zinc-400 mb-1">Versions-ID</label>
        <input
          value={versionId}
          onChange={(e) => setVersionId(e.target.value)}
          placeholder="z.B. v2"
          className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-1.5 text-sm text-zinc-100 mb-3 focus:outline-none focus:border-zinc-500"
        />

        <label className="block text-xs text-zinc-400 mb-1">Label (optional)</label>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="z.B. Zweiter Entwurf"
          className="w-full bg-zinc-800 border border-zinc-700 rounded px-3 py-1.5 text-sm text-zinc-100 mb-4 focus:outline-none focus:border-zinc-500"
        />

        <div className="flex items-center justify-end gap-2">
          <button onClick={onCancel} className="text-xs text-zinc-400 hover:text-zinc-200 px-3 py-1.5 rounded">
            Abbrechen
          </button>
          <button
            onClick={submit}
            disabled={busy || !versionId.trim()}
            className="text-xs bg-zinc-100 text-zinc-900 hover:bg-zinc-200 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {busy ? "Anlegen…" : "Anlegen"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── Body-Parsing

function extractBeats(body: string): string[] {
  const beats: string[] = [];
  const inBeats = /##\s*Beats/i;
  const inForm = /##\s*Ausformulierung/i;
  let capturing = false;
  for (const line of body.split("\n")) {
    if (inForm.test(line)) break;
    if (inBeats.test(line)) { capturing = true; continue; }
    if (!capturing) continue;
    const m = line.match(/^\s*(?:\d+\.|[-*])\s*(.*)/);
    if (m) beats.push(m[1].trim());
  }
  return beats;
}

function extractProse(body: string): string {
  const idx = body.indexOf("## Ausformulierung");
  if (idx === -1) return "";
  return body.slice(idx + "## Ausformulierung".length).trim();
}
