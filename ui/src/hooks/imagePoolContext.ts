/** ImagePoolContext — the image pool settings for parts of the app that sit
 *  outside the pages that get them as props (the Kontext panel, which shows
 *  and attaches images too). Provided once in App.tsx. */

import { createContext, useContext } from "react";

export interface ImagePoolValue {
  imagePoolPath: string;
  onPickPool: () => Promise<void>;
  onLoading: (msg: string | null) => void;
}

export const ImagePoolContext = createContext<ImagePoolValue>({
  imagePoolPath: "",
  onPickPool: async () => {},
  onLoading: () => {},
});

export const OpenImageInBilderContext = createContext<((hash: string) => void) | null>(null);

export function useImagePoolSettings(): ImagePoolValue {
  return useContext(ImagePoolContext);
}
