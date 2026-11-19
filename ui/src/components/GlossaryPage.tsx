import { Trans, useTranslation } from "react-i18next";
/** GlossaryPage — eigene Sicht für das Glossar-Dokument (type: document,
 *  role: glossary). Anders als World-Lore/Guidelines (einmal geschrieben,
 *  selten angefasst) ist das Glossar ein "lebendes" Dokument — ständig neue
 *  Mini-Charaktere/Konzepte, die eine eigene Entität nicht lohnen (siehe
 *  docs/devlog.md). Diese Sicht liest/schreibt weiterhin
 *  ausschließlich denselben Markdown-Body (keine neue Datenstruktur, kein
 *  neuer Tauri-Command) — sie parst nur die vorhandene `## Kategorie`-
 *  Gliederung (lib/glossary.ts), um Suche, Schnell-hinzufügen UND jetzt auch
 *  Bearbeiten/Löschen einzelner Einträge anzubieten, ohne dem vorhandenen
 *  Rohtext-Editor (MarkdownEditor) etwas wegzunehmen — der bleibt hier als
 *  "Rohtext bearbeiten" für alles, was über einzelne Einträge hinausgeht
 *  (Umbenennen von Kategorien, neue Kategorien, Umsortieren). */

import { useMemo, useState } from "react";
import { invoke } from "../runtime/tauri";
import { ArrowUpRight, Check, Globe, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { Entity } from "../types";
import DocumentModal from "./DocumentModal";
import MarkdownEditor from "./MarkdownEditor";
import ConfirmDeleteInline from "./shared/ConfirmDeleteInline";
import EntityPickerField from "./shared/EntityPickerField";
import { parseGlossary, serializeGlossary, type GlossarySection } from "../lib/glossary";
import { slugify } from "../lib/slugify";
import { draftErrorMessage } from "../lib/commandError";

import { useEntityDraft } from "../hooks/useEntityDraft";
import DraftFeedback from "./shared/DraftFeedback";

interface Props {
  entities: Entity[];
  bodies: Record<string, string>;
  revisions: Record<string, string>;
  storyPath: string;
  storySlug: string;
  onReload: () => Promise<void>;
  onNavigateToEntity?: (view: string, id: string) => void;
}

// Promote-Ziele: welcher Entitätstyp, welches ID-Präfix (spiegelt die
// prefix-Werte, die Characters-/Locations-/ConceptsPage schon an EntityModal
// übergeben), welche View zum Hinspringen nach dem Anlegen.
const PROMOTE_TARGETS = {
  character: { prefix: "char", view: "characters" },
  location: { prefix: "loc", view: "locations" },
  concept: { prefix: "concept", view: "concepts" },
} as const;
type PromoteType = keyof typeof PROMOTE_TARGETS;

// Nur eine Vorauswahl (die Kategorie-Überschrift ist Freitext, keine feste
// Aufzählung) — der Picker im Modal erlaubt jederzeit, sie zu überschreiben.
function defaultPromoteType(heading: string): PromoteType {
  const h = heading.toLowerCase();
  // Deutsche Komposita ("Nebenpersonen", "Handlungsorte") zählen, englische
  // Wörter, die die Buchstaben nur enthalten ("Sports", "Personal"), nicht.
  if (/personen|(^|[^\p{L}])(person|people|characters?)(?!\p{L})/u.test(h)) return "character";
  if (/orte(?!\p{L})|(^|[^\p{L}])(ort(e|s\p{L}*|schaft\p{L}*)?|places?|locations?)(?!\p{L})/u.test(h)) return "location";
  return "concept";
}

export default function GlossaryPage({ entities, bodies, revisions, storyPath, storySlug, onReload, onNavigateToEntity }: Props) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [rawEditOpen, setRawEditOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Welcher Eintrag gerade im Promote-Modal ist (Sektions-/Item-Index statt
  // der Daten selbst, damit sich frisch geladene entities/parsed nicht mit
  // einer separat gehaltenen Kopie auseinanderleben können).
  const [promoting, setPromoting] = useState<{ sectionIndex: number; itemIndex: number } | null>(null);

  const story = entities.find((e) => e.type === "story");
  const doc = story?.glossary
    ?.map((id) => entities.find((e) => e.type === "document" && e.id === id))
    .filter(Boolean)[0] as Entity | undefined;
  const body = doc ? bodies[doc.id] ?? "" : "";
  const { draft, snapshot } = useEntityDraft({ storyPath, entityKey: doc?.id ?? "", entity: doc ?? null, body, revision: doc ? revisions[doc.id] ?? null : null, onReload });
  const parsed = useMemo(() => parseGlossary(snapshot.body), [snapshot.body]);

  async function persist(sections: GlossarySection[]) {
    if (!doc) return false;
    draft.edit(serializeGlossary(parsed.preamble, sections));
    return draft.flush();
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

  // Hebt einen Eintrag zur echten Entität an: anlegen, Beschreibung als Body
  // setzen, aus dem Glossar entfernen, dann direkt zur neuen Entität
  // springen. Bewusst alles-oder-nichts in einem Zug statt eines separaten
  // "Eintrag jetzt löschen?"-Schritts danach -- ein Glossar-Eintrag, der auf
  // nichts mehr zeigt, wäre nur eine verwaiste Karteikarte.
  async function promoteEntry(
    sectionIndex: number,
    itemIndex: number,
    type: PromoteType,
    id: string,
    title: string,
    description: string
  ) {
    await invoke("create_entity", {
      path: storyPath,
      entityType: type,
      id,
      story: storySlug,
      title,
    });
    await invoke("update_entity", {
      path: storyPath,
      entity: { type, id, story: storySlug, title, images: [] },
      body: description ? `\n# ${title}\n\n${description}\n` : `\n# ${title}\n`,
    });
    const sections = parsed.sections.map((s, i) =>
      i === sectionIndex ? { ...s, items: s.items.filter((_, j) => j !== itemIndex) } : s
    );
    if (!await persist(sections)) {
      const error = draft.snapshot().error;
      throw new Error(error ? draftErrorMessage(error, t) : t("glossary.saveConflict"));
    }
    // The target view needs the refreshed entry on its first render.
    await onReload();
    setPromoting(null);
    onNavigateToEntity?.(PROMOTE_TARGETS[type].view, id);
  }

  if (!doc) {
    return (
      <div className="p-6 max-w-2xl">
        <h1 className="text-lg font-semibold text-ink mb-1">{t("nav.glossary")}</h1>
        <p className="text-sm text-ink-muted mb-4">
          {t("glossary.intro")}
        </p>
        <button
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 text-sm border border-line-strong bg-surface-1/50 hover:bg-surface-2/50 rounded-lg px-3 py-2"
        >
          <Plus size={14} />
          {t("glossary.create")}
        </button>
        {creating && story && (
          <DocumentModal
            title={t("glossary.newDocument")}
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
          {t("nav.glossary")}
        </h1>
        <button
          onClick={() => setRawEditOpen(true)}
          className="text-[11px] text-ink-muted hover:text-ink-secondary inline-flex items-center gap-1"
        >
          <Pencil size={11} />
          {t("glossary.editRaw")}
        </button>
      </div>

      <div className="relative mb-6">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("picker.search")}
          className="w-full bg-surface-0 border border-line-strong rounded pl-8 pr-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
        />
      </div>

      {parsed.sections.length === 0 && (
        <p className="text-sm text-ink-faint">
          <Trans i18nKey="glossary.noCategories" components={{ code: <code className="bg-surface-2 rounded px-1" /> }} />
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
            onPromote={(itemIndex) => setPromoting({ sectionIndex: index, itemIndex })}
          />
        ))}
      </div>

      <DraftFeedback draft={draft} snapshot={snapshot} />

      {rawEditOpen && (
        <MarkdownEditor
          title={t("story.documentTitle", { title: t("nav.glossary") })}
          initialBody={body}
          entity={doc ?? null}
          entityKey={doc?.id ?? ""}
          storyPath={storyPath}
          revision={doc ? revisions[doc.id] ?? null : null}
          onReload={onReload}
          onClose={() => setRawEditOpen(false)}
        />
      )}

      {promoting &&
        (() => {
          const section = parsed.sections[promoting.sectionIndex];
          const item = section?.items[promoting.itemIndex];
          if (!item || item.kind !== "entry") return null;
          return (
            <PromoteEntryModal
              name={item.name}
              description={item.description}
              defaultType={defaultPromoteType(section.heading)}
              entities={entities}
              onCancel={() => setPromoting(null)}
              onPromote={(type, id, title, description) =>
                promoteEntry(promoting.sectionIndex, promoting.itemIndex, type, id, title, description)
              }
            />
          );
        })()}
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
  onPromote,
}: {
  section: GlossarySection;
  entries: { item: GlossarySection["items"][number]; itemIndex: number }[];
  onAdd: (name: string, description: string) => Promise<boolean>;
  onUpdate: (itemIndex: number, name: string, description: string) => Promise<boolean>;
  onDelete: (itemIndex: number) => Promise<boolean>;
  onPromote: (itemIndex: number) => void;
}) {
  const { t } = useTranslation();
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
      if (await onAdd(name.trim(), description.trim())) {
        setName("");
        setDescription("");
      }
    } finally {
      setSaving(false);
    }
  }

  async function submitEdit(itemIndex: number, editName: string, editDescription: string) {
    if (!editName.trim()) return;
    setBusyIndex(itemIndex);
    try {
      if (await onUpdate(itemIndex, editName.trim(), editDescription.trim())) setEditingIndex(null);
    } finally {
      setBusyIndex(null);
    }
  }

  async function confirmDelete(itemIndex: number) {
    setBusyIndex(itemIndex);
    try {
      if (await onDelete(itemIndex)) setConfirmDeleteIndex(null);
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
          <p className="p-3 text-xs text-ink-faint">{t("glossary.noEntries")}</p>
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
                  prompt={t("glossary.deletePrompt")}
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
                  onClick={() => onPromote(itemIndex)}
                  title={t("glossary.promoteEntry")}
                  aria-label={t("glossary.promoteEntry")}
                  className="text-ink-faint hover:text-ink-secondary p-1 rounded hover:bg-surface-2"
                >
                  <ArrowUpRight size={12} />
                </button>
                <button
                  onClick={() => setEditingIndex(itemIndex)}
                  title={t("glossary.editEntry")}
                  aria-label={t("glossary.editEntry")}
                  className="text-ink-faint hover:text-ink-secondary p-1 rounded hover:bg-surface-2"
                >
                  <Pencil size={12} />
                </button>
                <button
                  onClick={() => setConfirmDeleteIndex(itemIndex)}
                  title={t("glossary.deleteEntry")}
                  aria-label={t("glossary.deleteEntry")}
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
            aria-label={t("glossary.name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder={t("glossary.namePlaceholder")}
            className="w-32 shrink-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
          />
          <input
            aria-label={t("story.description")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder={t("glossary.descriptionPlaceholder")}
            className="flex-1 min-w-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
          />
          <button
            onClick={submit}
            disabled={!name.trim() || saving}
            title={t("glossary.addEntry")}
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
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);

  function submit() {
    if (!name.trim()) return;
    onSave(name, description);
  }

  return (
    <div className="p-2 flex items-center gap-2">
      <input
        aria-label={t("glossary.name")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        autoFocus
        className="w-32 shrink-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
      />
      <input
        aria-label={t("story.description")}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        className="flex-1 min-w-0 bg-surface-0 border border-line-strong rounded px-2 py-1 text-xs text-ink focus:border-ink-muted outline-none"
      />
      <button
        onClick={submit}
        disabled={!name.trim() || busy}
        title={t("settings.save")}
        className="shrink-0 text-ink-muted hover:text-ink disabled:opacity-40 p-1 rounded hover:bg-surface-2"
      >
        <Check size={14} />
      </button>
      <button
        onClick={onCancel}
        disabled={busy}
        title={t("app.cancel")}
        className="shrink-0 text-ink-faint hover:text-ink-secondary disabled:opacity-40 p-1 rounded hover:bg-surface-2"
      >
        <X size={14} />
      </button>
    </div>
  );
}

// Hebt einen Glossar-Eintrag zu einer echten Charakter-/Orts-/Konzept-Datei
// an. Kein EntityModal-Wiederverwendung, weil das Ziel dort pro Aufrufer
// fest ist (type/prefix als Props) -- hier muss der Nutzer selbst wählen.
// ID folgt dem Titel wie überall sonst (CreateSceneModal, EntityModal): eine
// unpräfigierte rawId, die bei jeder Titel-Änderung neu aus dem Titel
// abgeleitet wird, aber danach frei editierbar bleibt, bis der Titel sich
// wieder ändert. Das Präfix kommt separat aus dem gewählten Typ, nie aus
// rawId selbst -- so kann der Typ-Picker jederzeit wechseln, ohne dass sich
// ein altes Präfix in der ID festsetzt.
function PromoteEntryModal({
  name,
  description,
  defaultType,
  entities,
  onCancel,
  onPromote,
}: {
  name: string;
  description: string;
  defaultType: PromoteType;
  entities: Entity[];
  onCancel: () => void;
  onPromote: (type: PromoteType, id: string, title: string, description: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [type, setType] = useState<PromoteType>(defaultType);
  const [title, setTitle] = useState(name);
  const [rawId, setRawId] = useState(() => slugify(name));
  const [desc, setDesc] = useState(description);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onTitleChange(v: string) {
    setTitle(v);
    setRawId(slugify(v));
  }

  const finalId = rawId ? `${PROMOTE_TARGETS[type].prefix}-${rawId}` : "";
  const duplicate = !!finalId && entities.some((e) => e.id === finalId);

  async function submit() {
    if (!title.trim() || !finalId || duplicate) return;
    setSaving(true);
    setError(null);
    try {
      await onPromote(type, finalId, title.trim(), desc.trim());
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onCancel}>
      <div
        className="w-[30rem] max-w-[90vw] border border-line-strong bg-surface-1 rounded-lg shadow-xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-ink">{t("glossary.promoteTitle")}</h2>
          <button onClick={onCancel} aria-label={t("app.close")} className="text-ink-muted hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("concepts.type")}</label>
            <EntityPickerField
              value={type}
              options={Object.keys(PROMOTE_TARGETS).map((id) => ({ id, title: t(`entity.${id}`) }))}
              editing
              showClearOption={false}
              onChange={(id) => setType(id as PromoteType)}
            />
          </div>
          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("app.title")}</label>
            <input
              aria-label={t("app.title")}
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              autoFocus
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("entryForm.slug")}</label>
            <input
              aria-label={t("entryForm.slug")}
              value={rawId}
              onChange={(e) => setRawId(slugify(e.target.value))}
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none"
            />
            {finalId && <p className="text-xs text-ink-muted mt-1">{t("entryForm.resolvedId", { id: finalId })}</p>}
            {duplicate && <p className="text-xs text-red-400 mt-1">{t("entryForm.duplicateId")}</p>}
          </div>
          <div>
            <label className="block text-xs text-ink-muted mb-1">{t("glossary.promoteDescription")}</label>
            <textarea
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              rows={3}
              className="w-full bg-surface-0 border border-line-strong rounded px-2 py-1.5 text-sm text-ink focus:border-ink-muted outline-none resize-none"
            />
          </div>
        </div>

        {error && <p className="text-red-400 text-xs mt-2">{error}</p>}

        <div className="flex items-center justify-end gap-2 mt-5">
          <button
            onClick={onCancel}
            className="text-xs text-ink-muted hover:text-ink-secondary px-3 py-1.5 rounded"
          >
            {t("app.cancel")}
          </button>
          <button
            onClick={submit}
            disabled={saving || !title.trim() || !finalId || duplicate}
            className="text-xs bg-zinc-100 text-zinc-900 hover:bg-zinc-200 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {t(saving ? "app.creating" : "glossary.promote")}
          </button>
        </div>
      </div>
    </div>
  );
}
