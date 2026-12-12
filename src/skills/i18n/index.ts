import { createInstance } from "i18next";
import { safeStorageGet, safeStorageSet } from "@/lib/safeLocalStorage";
import { getSettings } from "../lib/tauri";
import zh from "./zh.json";
import zhTW from "./zh-TW.json";
import en from "./en.json";

const i18n = createInstance();
const LANGUAGE_STORAGE_KEY = "intentloom.skills.language";
const SUPPORTED_LANGUAGES = ["zh", "zh-TW", "en"] as const;
type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

function isSupportedLanguage(lang: string | null): lang is SupportedLanguage {
  return SUPPORTED_LANGUAGES.includes(lang as SupportedLanguage);
}

function getStoredLanguage(): SupportedLanguage | null {
  const stored = safeStorageGet(LANGUAGE_STORAGE_KEY) ?? safeStorageGet("language");
  return isSupportedLanguage(stored) ? stored : null;
}

export const i18nReady = (async () => {
  const storedLanguage = getStoredLanguage();
  const savedLanguage = await getSettings("language").catch(() => null);
  const lng = isSupportedLanguage(savedLanguage)
    ? savedLanguage
    : storedLanguage || "zh";

  safeStorageSet(LANGUAGE_STORAGE_KEY, lng);

  await i18n.init({
    resources: {
      zh: { translation: zh },
      "zh-TW": { translation: zhTW },
      en: { translation: en },
    },
    lng,
    fallbackLng: "zh",
    interpolation: { escapeValue: false },
  });
})();

export default i18n;
