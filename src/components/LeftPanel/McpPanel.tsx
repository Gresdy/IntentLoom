import { useRef } from "react";
import { Upload, Plus } from "lucide-react";
import { QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { Toaster } from "sonner";
import { createPortal } from "react-dom";
import ccSwitchI18n from "@cc-switch/i18n";
import { queryClient } from "@cc-switch/lib/query/queryClient";
import UnifiedMcpPanel, { type UnifiedMcpPanelHandle } from "@cc-switch/components/mcp/UnifiedMcpPanel";
import { SettingsPanelBoundary } from "../layout/SettingsPanelBoundary";

export function McpPanel() {
  const panel = useRef<UnifiedMcpPanelHandle>(null);

  return (
    <SettingsPanelBoundary title="MCP">
      <I18nextProvider i18n={ccSwitchI18n}>
        <QueryClientProvider client={queryClient}>
          <section className="session-manager" aria-label="MCP 服务器">
            <header className="session-manager__heading">
              <h2>MCP 服务器</h2>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="chip" onClick={() => panel.current?.openImport()}><Upload size={14} /> 导入现有配置</button>
                <button type="button" className="chip chip--on" onClick={() => panel.current?.openAdd()}><Plus size={14} /> 添加服务器</button>
              </div>
            </header>
            <UnifiedMcpPanel ref={panel} />
          </section>
          {createPortal(<Toaster position="bottom-right" />, document.body)}
        </QueryClientProvider>
      </I18nextProvider>
    </SettingsPanelBoundary>
  );
}
