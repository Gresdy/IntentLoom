import { MessageSquare, X } from "lucide-react";
import { SessionsPanel } from "../LeftPanel/SessionsPanel";

interface HistoryDrawerProps {
  onResume: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onClose: () => void;
  running?: boolean;
}

export function HistoryDrawer({ onResume, onDelete, onRename, onClose, running }: HistoryDrawerProps) {
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer drawer--history" role="dialog" aria-label="会话历史" onClick={(event) => event.stopPropagation()}>
        <header className="drawer__head">
          <div className="drawer__title"><MessageSquare size={16} /> 会话历史</div>
          <button type="button" className="chip chip--icon" onClick={onClose} aria-label="关闭会话历史"><X size={14} /></button>
        </header>
        <div className="drawer__body--single">
          <SessionsPanel onResume={onResume} onDelete={onDelete} onRename={onRename} running={running} />
        </div>
      </aside>
    </div>
  );
}
