/** sceneSplit — Trennlinien im Szenentext als mögliche Szenengrenzen.
 *  Dieselbe Regel wie writer::split_scene: eine Zeile nur aus Bindestrichen
 *  (mindestens drei), im ganzen Text. */

import { parseBeat } from "./inlineBeats";
import { isSplitMarker, wordCount } from "./sceneText";

export interface SplitMarker {
  // Nummer der Trennlinie (0-basiert), so wie split_scene sie erwartet.
  index: number;
  // Zeile der Trennlinie im Text (0-basiert).
  line: number;
  // Wörter im Abschnitt direkt nach der Linie, bis zur nächsten Linie.
  wordsAfter: number;
}

export { isSplitMarker };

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
    if (isSplitMarker(text)) {
      close();
      markers.push({ index: markers.length, line, wordsAfter: 0 });
    } else if (!parseBeat(text)) {
      section.push(text);
    }
  }
  close();
  return markers;
}
