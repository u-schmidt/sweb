/** sceneSplit — Trennlinien in der Ausformulierung als mögliche Szenengrenzen.
 *  Dieselbe Regel wie writer::split_scene: eine Zeile nur aus Bindestrichen
 *  (mindestens drei), bis zur ersten "## "-Überschrift. Linien in einem
 *  Abschnitt wie "## Rejected Part" zählen nicht. */

import { wordCount } from "./sceneVersion";

export interface SplitMarker {
  // Nummer der Trennlinie (0-basiert), so wie split_scene sie erwartet.
  index: number;
  // Zeile der Trennlinie im Prosa-Text (0-basiert).
  line: number;
  // Wörter im Abschnitt direkt nach der Linie, bis zur nächsten Linie.
  wordsAfter: number;
}

export function isSplitMarker(line: string): boolean {
  return /^-{3,}$/.test(line.trim());
}

export function splitMarkers(prose: string): SplitMarker[] {
  const markers: SplitMarker[] = [];
  let section: string[] = [];
  const close = () => {
    if (markers.length) markers[markers.length - 1].wordsAfter = wordCount(section.join("\n"));
    section = [];
  };
  const lines = prose.split("\n");
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line];
    if (text.startsWith("## ")) break;
    if (isSplitMarker(text)) {
      close();
      markers.push({ index: markers.length, line, wordsAfter: 0 });
    } else {
      section.push(text);
    }
  }
  close();
  return markers;
}
