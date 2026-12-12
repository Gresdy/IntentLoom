import React, { Suspense, lazy, useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import ccSwitchI18n from "@cc-switch/i18n";
import { I18nextProvider } from "react-i18next";
import { SettingsPanelBoundary } from "./SettingsPanelBoundary";
import { queryClient as ccSwitchQueryClient } from "@cc-switch/lib/query/queryClient";
import { ThemeProvider } from "@cc-switch/components/theme-provider";
import { Toaster } from "@cc-switch/components/ui/sonner";
import { UpdateProvider } from "@cc-switch/contexts/UpdateContext";

// Lazy-load the cc-switch root component (1643 lines). Loading it
// lazily keeps the Settings drawer's initial JS payload tiny, and
// still preserves the full app surface once the user opens the
// "模型" tab — the bundle chunk is fetched on demand and mounted
// inside the settings drawer body.
const CCSwitchApp = lazy(() =>
  import("@cc-switch/App").then((m) => ({ default: m.default })),
);

function CCSwitchBootstrap() {
  // cc-switch persists its last-active view in localStorage under
  // `cc-switch-last-view` (shared with the standalone cc-switch webapp).
  // If the user previously navigated to Settings inside this panel,
  // re-opening would inherit that and never show the providers list.
  // Force the home view ("providers") on every mount, and restore the
  // original value on unmount so the standalone window's preference is
  // untouched.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const key = "cc-switch-last-view";
    const previous = window.localStorage.getItem(key);
    window.localStorage.setItem(key, "providers");
    return () => {
      if (previous === null) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, previous);
      }
    };
  }, []);

  return (
    <I18nextProvider i18n={ccSwitchI18n}>
    <QueryClientProvider client={ccSwitchQueryClient}>
      <ThemeProvider defaultTheme="system" storageKey="intentloom-cc-switch-theme">
        <UpdateProvider>
          <Suspense fallback={<CCSplash />}>
            <CCSwitchApp embedded />
          </Suspense>
          <Toaster />
        </UpdateProvider>
      </ThemeProvider>
    </QueryClientProvider>
    </I18nextProvider>
  );
}

function CCSplash() {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: 320,
        flexDirection: "column",
        gap: 12,
        color: "var(--fg-faint, #888)",
        fontSize: 13,
      }}
    >
      <div
        style={{
          width: 24,
          height: 24,
          border: "2px solid var(--accent, currentColor)",
          borderTopColor: "transparent",
          borderRadius: "50%",
          animation: "ccswitch-spin 0.9s linear infinite",
        }}
      />
      正在加载供应商管理…
      <style>{`@keyframes ccswitch-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

/**
 * Bridge component: replaces the legacy placeholder model picker with
 * the entire cc-switch app. Mounted as the body of IntentLoom's
 * Settings drawer "模型" tab. The cc-switch app lives in a self-contained
 * React subtree so its providers (QueryClient, Theme, i18n, Toaster,
 * Update) do not collide with IntentLoom's own state.
 *
 * Tauri commands invoked by the cc-switch UI are all prefixed with
 * `cc_switch_` (see `src-tauri/src/cc_switch/mod.rs`) and registered in
 * IntentLoom's `invoke_handler!` list, so the IPC bridge works
 * transparently — every `invoke("cc_switch_get_providers")` from the
 * cc-switch frontend hits the Rust module of the same name.
 */
export function ModelPanel(): React.ReactElement {
  return <SettingsPanelBoundary title="供应商管理"><CCSwitchBootstrap /></SettingsPanelBoundary>;
}

export default ModelPanel;
