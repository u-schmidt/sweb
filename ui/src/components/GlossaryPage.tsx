/** GlossaryPage — eigene Sicht für das Glossar-Dokument (type: document,
 *  role: glossary). Anders als World-Lore/Guidelines (einmal geschrieben,
 *  selten angefasst) ist das Glossar ein "lebendes" Dokument — ständig neue
 *  Mini-Charaktere/Konzepte, die eine eigene Entität nicht lohnen (siehe
 *  docs/ux-workflow-notes.md). Diese Sicht liest/schreibt weiterhin
 *  ausschließlich denselben Markdown-Body (keine neue Datenstruktur, kein
 *  neuer Tauri-Command) — sie parst nur die vorhandene `## Kategorie`-
 *  Gliederung (lib/glossary.ts), um Suche, Schnell-hinzufügen UND jetzt auch
 *  Bearbeiten/Löschen einzelner Einträge anzubieten, ohne dem vorhandenen
 *  Rohtext-Editor (MarkdownEditor) etwas wegzunehmen — der bleibt hier als
 *  "Rohtext bearbeiten" für alles, was über einzelne Einträge hinausgeht
 *  (Umbenennen von Kategorien, neue Kategorien, Umsortieren). */

import { useMemo, useState } from "react";
import { invoke } from "../runtime/tauri";
import { Check, Globe, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { Entity } from "../types";
import DocumentModal from "./DocumentModal";
import MarkdownEditor from "./MarkdownEditor";
import ConfirmDeleteInline from "./shared/ConfirmDeleteInline";
import { parseGlossary, serializeGlossary, type GlossarySection } from "../lib/glossary";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  storyPath: string;
  storySlug: string;
  onReload: () => Promise<void>;
}

export default function GlossaryPage({ entities, bodies, storyPath, storySlug, onReload }: Props) {
  const [creating, setCreating] = useState(false);
  const [rawEditOpen, setRawEditOpen] = useState(false);
  const [query, setQuery] = useState("");

  const story = entities.find((e) => e.type === "story");
  const doc = story?.glossary
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .filter(Boolean)[0] as Entity | undefined;
  const body = doc ? bodies[doc.id] ?? "" : "";
  const parsed = useMemo(() => parseGlossary(body), [body]);

  async function persist(sections: GlossarySection[]) {
    if (!doc) return;
    await invoke("update_entity", {
      path: storyPath,
      entity: doc,
      body: serializeGlossary(parsed.preamble, sections),
    });
    await onReload();
  }

  function addEntry(sectionIndex: number, name: string, description: string) {
    const sections = parsed.sections.map((s, i) =>
      i === sectionIndex ? { ...s, items: [...s.items, { kind: "entry" as const, name, description }] } : s
    );
    return persist(sections);
  }

  function updateEntry(sectionIndex: number, itemIndex: number, name: string, description: string) {
    const sections = parsed.sections.map((s, i) =>
      i === sectionIndex
        ? { ...s, items: s.items.map((it, j) => (j === itemIndex ? { kind: "entry" as const, name, description } : it)) }
        : s
    );
    return persist(sections);
  }

  function deleteEntry(sectionIndex: number, itemIndex: number) {
    const sections = parsed.sections.map((s, i) =>
      i === sectionIndex ? { ...s, items: s.items.filter((_, j) => j !== itemIndex) } : s
    );
    return persist(sections);
  }

  if (!doc) {
    return (
      <div className="p-6 max-w-2xl">
        <h1 className="text-lg font-semibold text-ink mb-1">Glossar</h1>
        <p className="text-sm text-ink-muted mb-4">
          Ein Ort für kleine Namen und Begriffe, die keine eigene Charakter-/
          Konzept-Datei brauchen — nur damit sie später wiederfindbar bleiben.
        </p>
        <button
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 text-sm border border-line-strong bg-surface-1/50 hover:bg-surface-2/50 rounded-lg px-3 py-2"
        >
          <Plus size={14} />
          Glossar anlegen
        </button>
        {creating && story && (
          <DocumentModal
            title="Neues Glossar-Dokument"
            role="glossary"
            storySlug={storySlug}
            storyPath={storyPath}
            onSaved={async () => {
              setCreating(false);
              await onReload();
            }}
            onClose={() => setCreating(false)}
          />
        )}
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const visibleSections = parsed.sections
    .map((section, index) => ({
      section,
      index,
      entries: section.items
        .map((item, itemIndex) => ({ item, itemIndex }))
        .filter(({ item }) => item.kind === "text" || matchesQuery(item, q))
        .sort((a, b) => sortKey(a.item).localeCompare(sortKey(b.item))),
    }))
    .filter(({ entries }) => !q || entries.some(({ item }) => item.kind === "entry" && matchesQuery(item, q)));

  return (
    <div className="p-6 max-w-3xl">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-lg font-semibold text-ink inline-flex items-center gap-2">
          <Globe size={18} className="text-ink-muted" />
          Glossar
        </h1>
        <button
          onClick={() => setRawEditOpen(true)}
          className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
        >
          <Pencil size={11} />
          Rohtext bearbeiten
        </button>
      </div>

      <div className="relative mb-6">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Suchen…"
          className="w-full bg-surface-0 border border-line-strong rounded pl-8 pr-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
        />
      </div>

      {parsed.sections.length === 0 && (
        <p className="text-sm text-ink-faint">
          Keine Kategorien gefunden — über "Rohtext bearbeiten" eine{" "}
          <code className="bg-surface-2 rounded px-1">## Überschrift</code> anlegen.
        </p>
      )}

      <div className="space-y-6">
        {visibleSections.map(({ section, index, entries }) => (
          <GlossarySectionView
            key={`${section.heading}-${index}`}
            section={section}
            entries={entries}
            onAdd={(name, description) => addEntry(index, name, description)}
            onUpdate={(itemIndex, name, description) => updateEntry(index, itemIndex, name, description)}
            onDelete={(itemIndex) => deleteEntry(index, itemIndex)}
          />
        ))}
      </div>

      {rawEditOpen && (
        <MarkdownEditor
          title="Glossar — Dokument"
          initialBody={body}
          onSave={async (newBody) => {
            await invoke("update_entity", { path: storyPath, entity: doc, body: newBody });
            await onReload();
          }}
          onClose={() => setRawEditOpen(false)}
        />
      )}
    </div>
  );
}

function matchesQuery(item: { kind: "entry"; name: string; description: string }, q: string): boolean {
  if (!q) return true;
  return item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
}

function sortKey(item: { kind: "entry"; name: string; description: string } | { kind: "text"; raw: string }): string {
  return item.kind === "entry" ? item.name.toLowerCase() : item.raw.toLowerCase();
}

function GlossarySectionView({
  section,
  entries,
  onAdd,
  onUpdate,
  onDelete,
}: {
  section: GlossarySection;
  entries: { item: GlossarySection["items"][number]; itemIndex: number }[];
  onAdd: (name: string, description: string) => Promise<void>;
  onUpdate: (itemIndex: number, name: string, description: string) => Promise<void>;
  onDelete: (itemIndex: number) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  // Nur EIN Eintrag gleichzeitig editierbar/löschbar pro Sektion — reicht für
  // den Anwendungsfall und hält den Zustand hier simpel.
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [confirmDeleteIndex, setConfirmDeleteIndex] = useState<number | null>(null);
  const [busyIndex, setBusyIndex] = useState<number | null>(null);

  async function submit() {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onAdd(name.trim(), description.trim());
      setName("");
      setDescription("");
    } finally {
      setSaving(false);
    }
  }

  async function submitEdit(itemIndex: number, editName: string, editDescription: string) {
    if (!editName.trim()) return;
    setBusyIndex(itemIndex);
    try {
      await onUpdate(itemIndex, editName.trim(), editDescription.trim());
      setEditingIndex(null);
    } finally {
      setBusyIndex(null);
    }
  }

  async function confirmDelete(itemIndex: number) {
    setBusyIndex(itemIndex);
    try {
      await onDelete(itemIndex);
      setConfirmDeleteIndex(null);
    } finally {
      setBusyIndex(null);
    }
  }

  return (
    <section>
      <h2 className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">
        {section.heading}
      </h2>
      <div className="border border-line rounded-lg bg-surface-1/30 divide-y divide-line">
        {entries.length === 0 && (
          <p className="p-3 text-xs text-ink-faint">Noch keine Einträge.</p>
        )}
        {entries.map(({ item, itemIndex }) => {
          if (item.kind !== "entry") {
            return (
              <div key={itemIndex} className="p-3 text-sm text-ink-secondary whitespace-pre-wrap">
                {item.raw}
              </div>
            );
          }
          if (editingIndex === itemIndex) {
            return (
              <GlossaryEntryEditRow
                key={itemIndex}
                name={item.name}
                description={item.description}
                busy={busyIndex === itemIndex}
                onSave={(n, d) => submitEdit(itemIndex, n, d)}
                onCancel={() => setEditingIndex(null)}
              />
            );
          }
          if (confirmDeleteIndex === itemIndex) {
            return (
              <div key={itemIndex} className="p-3 flex items-center justify-between gap-2">
                <span className="text-sm text-ink-muted truncate">{item.name}</span>
                <ConfirmDeleteInline
                  variant="text"
                  prompt="Eintrag löschen?"
                  onConfirm={() => confirmDelete(itemIndex)}
                  onCancel={() => setConfirmDeleteIndex(null)}
                  saving={busyIndex === itemIndex}
                />
              </div>
            );
          }
          return (
            <div key={itemIndex} className="group p-3 flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">
                <span className="font-medium text-ink">{item.name}</span>
                {item.description && <span className="text-ink-muted"> - {item.description}</span>}
              </span>
              <span className="shrink-0 flex items-center gap-1 opacity-0 group-hover:opacity-100">
                <button
                  onClick={() => setEditingIndex(itemIndex)}
                  title="Eintrag bearbeiten"
                  aria-label="Eintrag bearbeiten"
                  className="text-ink-faint hover:text-ink-secondary p-1 rounded hover:bg-surface-2"
                >
                  <Pencil size={12} />
                </button>
                <button
                  onClick={() => setConfirmDeleteIndex(itemIndex)}
                  title="Eintrag löschen"
                  aria-label="Eintrag löschen"
                  className="text-ink-faint hover:text-red-400 p-1 rounded hover:bg-surface-2"
                >
                  <Trash2 size={12} />
                </button>
              </span>
            </div>
          );
        })}
        <div className="p-2 flex items-center gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder="Name…"
            className="w-32 shrink-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder="Beschreibung…"
            className="flex-1 min-w-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
          />
          <button
            onClick={submit}
            disabled={!name.trim() || saving}
            title="Eintrag hinzufügen"
            className="shrink-0 text-ink-muted hover:text-ink disabled:opacity-40 p-1 rounded hover:bg-surface-2"
          >
            <Plus size={14} />
          </button>
        </div>
      </div>
    </section>
  );
}

function GlossaryEntryEditRow({
  name: initialName,
  description: initialDescription,
  busy,
  onSave,
  onCancel,
}: {
  name: string;
  description: string;
  busy: boolean;
  onSave: (name: string, description: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);

  function submit() {
    if (!name.trim()) return;
    onSave(name, description);
  }

  return (
    <div className="p-2 flex items-center gap-2">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        autoFocus
        className="w-32 shrink-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
      />
      <input
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        className="flex-1 min-w-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
      />
      <button
        onClick={submit}
        disabled={!name.trim() || busy}
        title="Speichern"
        className="shrink-0 text-ink-muted hover:text-ink disabled:opacity-40 p-1 rounded hover:bg-surface-2"
      >
        <Check size={14} />
      </button>
      <button
        onClick={onCancel}
        disabled={busy}
        title="Abbrechen"
        className="shrink-0 text-ink-faint hover:text-ink-secondary disabled:opacity-40 p-1 rounded hover:bg-surface-2"
      >
        <X size={14} />
      </button>
    </div>
  );
}
