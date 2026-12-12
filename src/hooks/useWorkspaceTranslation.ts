import { useTranslation } from "react-i18next";
import i18n from "@cc-switch/i18n";

export function useWorkspaceTranslation() {
  return useTranslation("translation", { i18n, keyPrefix: "workspace" });
}
