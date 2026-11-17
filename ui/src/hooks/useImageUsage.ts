/** Stellt den Rückwärts-Index Bild -> Entitäten (siehe lib/imageUsage.ts) app-weit
 *  bereit. App.tsx berechnet ihn einmal pro geladener Story; so kann auch der
 *  Bild-Picker an einer Entität zeigen, wo ein Bild schon verwendet wird, ohne
 *  dass jede Seite die Entitäten an ImagesSection durchreichen muss. */

import { createContext, useContext } from "react";
import type { ImageUse } from "../lib/imageUsage";

export const ImageUsageContext = createContext<Map<string, ImageUse[]>>(new Map());

export function useImageUsage(): Map<string, ImageUse[]> {
  return useContext(ImageUsageContext);
}
