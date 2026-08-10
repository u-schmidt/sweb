/** MarkdownEditor — Vollbild-Modal zum Bearbeiten von langem Markdown-Inhalt. */

import { useEffect, useState } from "react";
import { X } from "lucide-react";

interface Props {
  title: string;          // z.B. Charaktername
  initialBody: string;
  onSave: (body: string) => Promise<void>;
  onClose: () => void;
}

export default function MarkdownEditor({ title, initialBody, onSave, onClose }: Props) {
  const [body, setBody] = useState(initialBody);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBody(initialBody);
  }, [initialBody]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave(body);
      onClose();
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }

  // Ungespeicherte Änderungen nicht kommentarlos verwerfen (X-Button, Abbrechen,
  // Klick auf den Backdrop).
  function requestClose() {
    if (body !== initialBody && !window.confirm("Ungespeicherte Änderungen verwerfen?")) {
      return;
    }
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className="w-[80vw] max-w-3xl h-[80vh] flex flex-col border border-zinc-700 bg-zinc-900 rounded-lg shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-zinc-100 truncate">{title}</h2>
            <p className="text-[11px] text-zinc-500">Markdown</p>
          </div>
          <button onClick={requestClose} className="text-zinc-500 hover:text-zinc-200 ml-4">
            <X size={16} />
          </button>
        </div>

        {/* Textarea */}
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          spellCheck={false}
          className="flex-1 w-full bg-zinc-950 border-0 border-b border-zinc-800 p-4 text-sm text-zinc-100 focus:outline-none resize-none font-mono leading-relaxed"
          placeholder="## Physical Appearance&#10;...&#10;&#10;## History&#10;..."
        />

        {error && <p className="text-red-400 text-xs px-4 py-2">{error}</p>}

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-zinc-800">
          <button
            onClick={requestClose}
            className="text-xs text-zinc-500 hover:text-zinc-300 px-3 py-1.5 rounded"
          >
            Abbrechen
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="text-xs bg-zinc-200 hover:bg-white text-zinc-900 px-3 py-1.5 rounded font-medium disabled:opacity-50"
          >
            {saving ? "Speichern…" : "Speichern"}
          </button>
        </div>
      </div>
    </div>
  );
}
