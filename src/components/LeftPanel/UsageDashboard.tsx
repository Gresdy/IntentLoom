import { QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { UsageDashboard as ProviderUsageDashboard } from "@cc-switch/components/usage/UsageDashboard";
import ccSwitchI18n from "@cc-switch/i18n";
import { queryClient } from "@cc-switch/lib/query/queryClient";
import { SettingsPanelBoundary } from "../layout/SettingsPanelBoundary";

export function UsageDashboard() {
  return (
    <SettingsPanelBoundary title="用量统计">
      <I18nextProvider i18n={ccSwitchI18n}>
        <QueryClientProvider client={queryClient}>
          <ProviderUsageDashboard />
        </QueryClientProvider>
      </I18nextProvider>
    </SettingsPanelBoundary>
  );
}
