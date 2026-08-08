/** ScenesView — Master-Detail für Szenen.
 *  Links: Szenen-Liste (Titel, Fokus-Charakter, Cover-Thumbnail).
 *  Rechts: Detail der gewählten Szene mit Versions-Tabs (A), Beats + Ausformulierung
 *  der gewählten Version (lesend), und den Knoten-Metadaten (inline editierbar).
 *
 *  Versions-Zuordnung: scene-version-Entitäten mit `scene: <scene-id>`.
 *  Bodies: über zusammengesetzten Key "<scene-id>::<version-id>" in `bodies`.
 */

import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BookOpen, MapPin, Users, GitBranch, Star } from "lucide-react";
import type { Entity } from "../types";
import ImagesSection from "./ImagesSection";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  storyPath: string;
  imagePoolPath: string;
  onPickImagePool: () => Promise<void>;
  onImagePoolLoading: (msg: string | null) => void;
  onReload: () => Promise<void>;
}

export default function ScenesView({
  entities,
  bodies,
  storyPath,
  imagePoolPath,
  onPickImagePool,
  onImagePoolLoading,
  onReload,
}: Props) {
  const scenes = entities.filter((e) => e.type === "scene");
  const versions = entities.filter((e) => e.type === "scene-version");
  const characters = entities.filter((e) => e.type === "character");
  const locations = entities.filter((e) => e.type === "location");

  const [selectedId, setSelectedId] = useState<string | null>(scenes[0]?.id ?? null);
  const [activeVersion, setActiveVersion] = useState<string | null>(null);

  const selected = scenes.find((s) => s.id === selectedId) ?? null;

  // Versionen der gewählten Szene (scene-version mit scene == selected.id).
  const sceneVersions = selected
    ? versions.filter((v) => v.scene === selected.id)
    : [];

  // Aktive Version: Standard auf die erste; wenn keine existiert, null.
  const effectiveVersion =
    sceneVersions.find((v) => v.id === activeVersion) ?? sceneVersions[0] ?? null;

  // Body der aktiven Version über den zusammengesetzten Key holen.
  const versionBody = selected && effectiveVersion
    ? bodies[`${selected.id}::${effectiveVersion.id}`] ?? ""
    : "";

  // Namen auflösen (für die Anzeige der Referenzen).
  const charName = (id: string) => characters.find((c) => c.id === id)?.title ?? id;
  const locName = (id: string) => locations.find((l) => l.id === id)?.title ?? id;

  // Beats aus dem Versions-Body extrahieren (nummerierte Liste unter "## Beats").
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

  const beats = extractBeats(versionBody);

  // Ausformulierung = Text nach "## Ausformulierung".
  function extractProse(body: string): string {
    const idx = body.indexOf("## Ausformulierung");
    if (idx === -1) return "";
    return body.slice(idx + "## Ausformulierung".length).trim();
  }
  const prose = extractProse(versionBody);

  function selectScene(id: string) {
    setSelectedId(id);
    setActiveVersion(null); // beim Szene-Wechsel zur ersten Version zurückspringen
  }

  return (
    <div className="flex flex-1 min-h-0">
      {/* Szenen-Liste */}
      <div className="w-64 border-r border-zinc-800 flex flex-col min-h-0">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
          <BookOpen size={14} className="text-zinc-500" />
          <span className="text-sm font-semibold text-zinc-200">Szenen ({scenes.length})</span>
        </div>
        <div className="flex-1 overflow-auto">
          {scenes.length === 0 ? (
            <p className="p-4 text-sm text-zinc-600">Keine Szenen.</p>
          ) : (
            scenes.map((s) => {
              const vCount = versions.filter((v) => v.scene === s.id).length;
              const active = s.id === selectedId;
              return (
                <button
                  key={s.id}
                  onClick={() => selectScene(s.id)}
                  className={`w-full text-left px-4 py-2.5 border-b border-zinc-800/60 hover:bg-zinc-900 transition-colors ${
                    active ? "bg-zinc-900 border-l-2 border-l-zinc-400" : ""
                  }`}
                >
                  <div className="text-sm font-medium text-zinc-200 truncate">{s.title}</div>
                  <div className="text-xs text-zinc-500 flex items-center gap-2 mt-0.5">
                    {s.focus && <span className="inline-flex items-center gap-1"><Star size={10} className="text-amber-400" /> {charName(s.focus)}</span>}
                    <span>{vCount} Version{vCount === 1 ? "" : "en"}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Detail */}
      <div className="flex-1 overflow-auto p-6">
        {!selected ? (
          <p className="text-zinc-500">Wähle eine Szene.</p>
        ) : (
          <div className="max-w-3xl">
            <h1 className="text-2xl font-bold tracking-tight">{selected.title}</h1>

            {/* Versions-Tabs (Option A) */}
            <div className="mt-4 flex items-center gap-2 flex-wrap">
              {sceneVersions.length === 0 ? (
                <span className="text-xs text-zinc-600">Keine Versionen</span>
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
            </div>

            {/* Knoten-Metadaten (lesend für Stufe 1) */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
              {selected.focus && (
                <div className="flex items-center gap-2">
                  <Star size={13} className="text-amber-400" />
                  <span className="text-zinc-500">Fokus:</span>
                  <span className="text-zinc-200">{charName(selected.focus)}</span>
                </div>
              )}
              {selected.location && (
                <div className="flex items-center gap-2">
                  <MapPin size={13} className="text-zinc-500" />
                  <span className="text-zinc-500">Ort:</span>
                  <span className="text-zinc-200">{locName(selected.location)}</span>
                </div>
              )}
              {selected.characters?.length ? (
                <div className="flex items-center gap-2 col-span-2">
                  <Users size={13} className="text-zinc-500" />
                  <span className="text-zinc-500">Anwesend:</span>
                  <span className="text-zinc-200">{selected.characters.map(charName).join(", ")}</span>
                </div>
              ) : null}
              {selected.storylines?.length ? (
                <div className="flex items-center gap-2 col-span-2">
                  <GitBranch size={13} className="text-zinc-500" />
                  <span className="text-zinc-500">Storylines:</span>
                  <span className="text-zinc-200">{selected.storylines.join(", ")}</span>
                </div>
              ) : null}
            </div>

            {/* Beats der aktiven Version */}
            {effectiveVersion && (
              <div className="mt-6">
                <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-2">
                  Beats ({beats.length})
                </h2>
                {beats.length === 0 ? (
                  <p className="text-sm text-zinc-600">Keine Beats.</p>
                ) : (
                  <ol className="space-y-1.5">
                    {beats.map((beat, i) => (
                      <li key={i} className="text-sm text-zinc-300 flex gap-3">
                        <span className="text-zinc-600 font-mono text-xs pt-0.5">{i + 1}.</span>
                        <span>{beat}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}

            {/* Ausformulierung */}
            {effectiveVersion && prose && (
              <div className="mt-6">
                <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide mb-2">
                  Ausformulierung
                </h2>
                <div className="text-sm text-zinc-300 whitespace-pre-wrap leading-relaxed">
                  {prose}
                </div>
              </div>
            )}

            {/* Bilder */}
            <ImagesSection
              images={selected.images ?? []}
              imagePoolPath={imagePoolPath}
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
    </div>
  );
}
