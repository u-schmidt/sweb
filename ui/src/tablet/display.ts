/** How the text looks on this tablet: font and size. Kept in its browser. */

export const SIZES = [16, 18, 20, 22, 25, 28, 32];

export const FONTS = {
  literata: '"Literata", Georgia, serif',
  sans: '"Source Sans 3", Roboto, sans-serif',
  system: 'Georgia, "Noto Serif", serif',
} as const;
export type Font = keyof typeof FONTS;

const SIZE_KEY = "sweb.tablet.size";
const FONT_KEY = "sweb.tablet.font";
const PIN_KEY = "sweb.tablet.pinned";

export function storedSize(): number {
  const index = SIZES.indexOf(Number(localStorage.getItem(SIZE_KEY)));
  return index < 0 ? 2 : index;
}
export const storeSize = (index: number) => localStorage.setItem(SIZE_KEY, String(SIZES[index]));

export function storedFont(): Font {
  const font = localStorage.getItem(FONT_KEY);
  return font && font in FONTS ? (font as Font) : "literata";
}
export const storeFont = (font: Font) => localStorage.setItem(FONT_KEY, font);

export const storedPin = () => localStorage.getItem(PIN_KEY) === "1";
export const storePin = (pinned: boolean) => localStorage.setItem(PIN_KEY, pinned ? "1" : "0");
