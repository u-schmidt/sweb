/** ImagesSection — zeigt verknüpfte Bilder einer Entität (über Content-Hashes in
 *  `images: []`), erlaubt das Hinzufügen aus dem Bild-Pool und das Entfernen.
 *  Wiederverwendbar für Character + Location (+ später Szenen).
 *
 *  Bild-Anzeige: Der Pool-Pfad kommt aus den Settings. Ein lokaler Dateipfad
 *  wird per `convertFileSrc` in eine Tauri-Asset-URL gewandelt, damit die
 *  Webview das Bild laden kann. Hash -> Pfad wird über `list_images` aufgelöst.
 */

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Image as ImageIcon, Plus, X, FolderOpen } from "lucide-react";
import type { PoolImage } from "../types";

interface Props {
  images: string[];            // Content-Hashes (aus images:[])
  imagePoolPath: string;       // Pool-Ordner (aus Settings; "" wenn nicht gesetzt)
  onChange: (hashes: string[]) => void; // wird beim Hinzufügen/Entfernen aufgerufen
  onPickPool: () => Promise<void>;      // öffnet den Pool-Datei-Dialog
}

export default function ImagesSection({ images, imagePoolPath, onChange, onPickPool }: Props) {
  const [pool, setPool] = useState<PoolImage[]>([]);       // verfügbare Bilder im Pool
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  // Beim Öffnen (oder wenn sich der Pool-Pfad ändert) die Bilder aus dem Pool laden.
  useEffect(() => {
    if (!imagePoolPath) {
      setPool([]);
      setLoaded(true);
      return;
    }
    (async () => {
      try {
        const items = await invoke<PoolImage[]>("list_images", { poolPath: imagePoolPath });
        setPool(items);
      } catch (e) {
        setError(String(e));
      } finally {
        setLoaded(true);
      }
    })();
  }, [imagePoolPath]);

  // Hash -> PoolImage auflösen (für die Anzeige).
  function resolve(hash: string): PoolImage | undefined {
    return pool.find((p) => p.hash === hash);
  }

  function toggle(hash: string) {
    if (images.includes(hash)) {
      onChange(images.filter((h) => h !== hash));
    } else {
      onChange([...images, hash]);
    }
  }

  return (
    <div className="mt-6">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-sm font-semibold text-zinc-400 uppercase tracking-wide">
          Bilder ({images.length})
        </h2>
        {!imagePoolPath ? (
          <button
            onClick={onPickPool}
            className="text-[11px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1"
          >
            <FolderOpen size={11} />
            Bild-Pool wählen
          </button>
        ) : (
          <button
            onClick={() => setPickerOpen(true)}
            className="text-[11px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1"
          >
            <Plus size={11} />
            Hinzufügen
          </button>
        )}
      </div>

      {error && <p className="text-red-400 text-xs mb-2">{error}</p>}

      {/* Verknüpfte Bilder anzeigen */}
      {images.length === 0 ? (
        <p className="text-sm text-zinc-600">Keine Bilder verknüpft.</p>
      ) : (
        <div className="flex flex-wrap gap-3">
          {images.map((hash) => {
            const img = resolve(hash);
            return (
              <div key={hash} className="relative group">
                {img ? (
                  <img
                    src={convertFileSrc(img.path)}
                    alt={img.filename}
                    className="h-24 w-24 object-cover rounded-lg border border-zinc-800 group-hover:border-zinc-600 transition-colors"
                  />
                ) : (
                  <div className="h-24 w-24 flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-600">
                    <ImageIcon size={16} />
                  </div>
                )}
                <button
                  onClick={() => toggle(hash)}
                  title="Bild entfernen"
                  className="absolute -top-2 -right-2 bg-red-600 hover:bg-red-500 text-white rounded-full p-1 shadow opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Pool-Auswahl-Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
          <div className="w-[40rem] max-w-[90vw] border border-zinc-700 bg-zinc-900 rounded-lg shadow-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-zinc-100">Bild aus Pool wählen</h3>
              <button onClick={() => setPickerOpen(false)} className="text-zinc-500 hover:text-zinc-200">
                <X size={16} />
              </button>
            </div>

            {!loaded ? (
              <p className="text-sm text-zinc-500">Lade Pool…</p>
            ) : pool.length === 0 ? (
              <p className="text-sm text-zinc-500">
                Keine Bilder im Pool. Lege Bilder in den gewählten Ordner und öffne das Modal neu.
              </p>
            ) : (
              <div className="grid grid-cols-4 gap-3 max-h-[60vh] overflow-auto">
                {pool.map((img) => {
                  const selected = images.includes(img.hash);
                  return (
                    <button
                      key={img.hash}
                      onClick={() => toggle(img.hash)}
                      className={`relative rounded-lg overflow-hidden border-2 transition-colors ${
                        selected ? "border-zinc-200" : "border-zinc-800 hover:border-zinc-500"
                      }`}
                      title={img.filename}
                    >
                      <img
                        src={convertFileSrc(img.path)}
                        alt={img.filename}
                        className="h-24 w-full object-cover"
                      />
                      {selected && (
                        <span className="absolute inset-0 bg-zinc-900/40 flex items-center justify-center">
                          <span className="text-[10px] uppercase bg-zinc-100 text-zinc-900 px-1.5 py-0.5 rounded font-medium">
                            Ausgewählt
                          </span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 mt-4">
              <button
                onClick={() => setPickerOpen(false)}
                className="text-xs text-zinc-400 hover:text-zinc-200 px-3 py-1.5 rounded"
              >
                Fertig
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
