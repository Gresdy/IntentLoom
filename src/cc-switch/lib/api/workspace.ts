import { invoke } from "@tauri-apps/api/core";

export interface DailyMemoryFileInfo {
  filename: string;
  date: string;
  sizeBytes: number;
  modifiedAt: number;
  preview: string;
}

export interface DailyMemorySearchResult {
  filename: string;
  date: string;
  sizeBytes: number;
  modifiedAt: number;
  snippet: string;
  matchCount: number;
}

export const workspaceApi = {
  async readFile(filename: string): Promise<string | null> {
    return invoke<string | null>("cc_switch_read_workspace_file", { filename });
  },

  async writeFile(filename: string, content: string): Promise<void> {
    return invoke<void>("cc_switch_write_workspace_file", { filename, content });
  },

  async listDailyMemoryFiles(): Promise<DailyMemoryFileInfo[]> {
    return invoke<DailyMemoryFileInfo[]>("cc_switch_list_daily_memory_files");
  },

  async readDailyMemoryFile(filename: string): Promise<string | null> {
    return invoke<string | null>("cc_switch_read_daily_memory_file", { filename });
  },

  async writeDailyMemoryFile(filename: string, content: string): Promise<void> {
    return invoke<void>("cc_switch_write_daily_memory_file", { filename, content });
  },

  async deleteDailyMemoryFile(filename: string): Promise<void> {
    return invoke<void>("cc_switch_delete_daily_memory_file", { filename });
  },

  async searchDailyMemoryFiles(
    query: string,
  ): Promise<DailyMemorySearchResult[]> {
    return invoke<DailyMemorySearchResult[]>("cc_switch_search_daily_memory_files", {
      query,
    });
  },

  async openDirectory(subdir: "workspace" | "memory"): Promise<void> {
    await invoke("cc_switch_open_workspace_directory", { subdir });
  },
};
