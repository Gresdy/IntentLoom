import { invoke } from "@tauri-apps/api/core";
import type { SessionMessage, SessionMeta } from "@cc-switch/types";

export function sessionSourceKey(session: SessionMeta): string | undefined {
  if (!session.sourcePath) return undefined;
  return JSON.stringify([session.providerId, session.sessionId, session.sourcePath]);
}

export interface DeleteSessionOptions {
  providerId: string;
  sessionId: string;
  sourcePath: string;
}

export interface DeleteSessionResult extends DeleteSessionOptions {
  success: boolean;
  error?: string;
}

export const sessionsApi = {
  async list(): Promise<SessionMeta[]> {
    return await invoke("cc_switch_list_sessions");
  },

  async getMessages(
    providerId: string,
    sourcePath: string,
  ): Promise<SessionMessage[]> {
    return await invoke("cc_switch_get_session_messages", { providerId, sourcePath });
  },

  async delete(options: DeleteSessionOptions): Promise<boolean> {
    const { providerId, sessionId, sourcePath } = options;
    return await invoke("cc_switch_delete_session", {
      providerId,
      sessionId,
      sourcePath,
    });
  },

  async deleteMany(
    items: DeleteSessionOptions[],
  ): Promise<DeleteSessionResult[]> {
    return await invoke("cc_switch_delete_sessions", { items });
  },

  async launchTerminal(options: {
    command: string;
    cwd?: string | null;
    customConfig?: string | null;
  }): Promise<boolean> {
    const { command, cwd, customConfig } = options;
    return await invoke("cc_switch_launch_session_terminal", {
      command,
      cwd,
      customConfig,
    });
  },
};
