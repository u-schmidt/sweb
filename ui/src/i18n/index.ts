import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import de from "./de.json";
import en from "./en.json";

const languages = {
  de: { label: "Deutsch", translation: de },
  en: { label: "English", translation: en },
} as const;

type Language = keyof typeof languages;
export type LanguagePreference = "auto" | Language;

export const languageOptions = Object.entries(languages).map(([value, { label }]) => ({
  value,
  label,
  lang: value,
}));

function isLanguage(value: string): value is Language {
  return Object.prototype.hasOwnProperty.call(languages, value);
}

export function normalizeLanguage(value: string | null | undefined): LanguagePreference {
  return value && (value === "auto" || isLanguage(value)) ? value : "de";
}

function resolveLanguage(preference: LanguagePreference): Language {
  if (preference !== "auto") return preference;

  for (const locale of navigator.languages) {
    const language = locale.toLowerCase().split("-")[0];
    if (isLanguage(language)) return language;
  }
  return "en";
}

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language;
});

export const i18nReady = i18n.use(initReactI18next).init({
  resources: languages,
  lng: "de",
  fallbackLng: "en",
  supportedLngs: Object.keys(languages),
  interpolation: { escapeValue: false }, // React escapes rendered text.
  returnNull: false,
});

export async function applyLanguage(preference: string | null | undefined) {
  const language = resolveLanguage(normalizeLanguage(preference));
  if (i18n.language !== language) await i18n.changeLanguage(language);
}
