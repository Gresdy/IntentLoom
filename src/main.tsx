import { useEffect, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { App } from "./App";
import { flushWorkspace, initializeWorkspace, useWorkspaceStorage } from "./lib/workspaceStorage";

const container = document.getElementById("root");
const startupRecovery = document.getElementById("startup-recovery");

function Startup() {
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const error = useWorkspaceStorage((state) => state.error);
  useLayoutEffect(() => {
    if (startupRecovery) startupRecovery.hidden = true;
  }, []);
  useEffect(() => {
    void initializeWorkspace().then(() => setReady(true), (reason) => setFailure(String(reason)));
  }, [attempt]);
  useEffect(() => {
    if (!isTauri()) return;
    const current = getCurrentWindow();
    const listener = current.onCloseRequested(async (event) => {
      const state = useWorkspaceStorage.getState();
      if (!state.error && !state.saving) return;
      event.preventDefault();
      try {
        await flushWorkspace();
        await current.close();
      } catch {
        // The window stays open so the user can retry the failed write.
      }
    });
    return () => { void listener.then((unlisten) => unlisten()); };
  }, []);
  if (!ready) return <main style={{ margin: "15vh auto", maxWidth: 540, padding: 20 }}>
    {failure ? <><p role="alert">无法读取工作区数据。{failure}</p>
      <button className="chip" onClick={() => { setFailure(""); setAttempt(attempt + 1); }}>重试读取</button></>
      : <p role="status">正在打开本地工作区…</p>}
  </main>;
  return <>
    {error && <div role="alert" className="banner banner--error"
      style={{ position: "fixed", top: 8, left: "15%", right: "15%", zIndex: 100000 }}>
      工作区有未保存的更改，请在退出前重试。{error}
      <button className="chip" onClick={() => void flushWorkspace().catch(() => {})}>重试保存</button>
    </div>}
    <App />
  </>;
}

if (container) {
  const root = createRoot(container, {
    onUncaughtError(error, info) {
      console.error("IntentLoom renderer failed", error, info.componentStack);
      if (startupRecovery) startupRecovery.hidden = false;
    },
  });
  root.render(<Startup />);
}
