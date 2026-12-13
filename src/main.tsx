import { useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

const container = document.getElementById("root");
const startupRecovery = document.getElementById("startup-recovery");

function Startup() {
  useLayoutEffect(() => {
    if (startupRecovery) startupRecovery.hidden = true;
  }, []);
  return <App />;
}

if (container) {
  const root = createRoot(container, {
    onUncaughtError(error, info) {
      console.error("IntentLoom renderer failed", error, info.componentStack);
      if (startupRecovery) {
        startupRecovery.hidden = false;
        startupRecovery.dataset.failed = "";
      }
    },
  });
  root.render(<Startup />);
}
