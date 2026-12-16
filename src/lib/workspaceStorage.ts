import { create } from "zustand";
import { isTauri } from "@tauri-apps/api/core";
import { invoke } from "./tauri";
import { useModelStore } from "@/stores/useModelStore";
import { useConversationStore } from "@/stores/conversationStore";
import { useProjectStore } from "@/stores/useProjectStore";
import type { Conversation } from "@/types/message";
import type { ProjectConfig } from "@/stores/skillTypes";
import type { MemoryCategory, MemorySource } from "@/components/LeftPanel/AgentMemorySources";

export type Memory = { references?: number; lastReferencedAt?: number; correctedAt?: number; projectPath?:string; expiresAt?: number; id: string; title: string; body: string; category?: MemoryCategory; source?: MemorySource };
export type Workspace = {
  conversations: Conversation[];
  currentConversationId: string | null;
  projects: ProjectConfig[];
  selectedProjectId: string | null;
  memories: Memory[];
};

type Loaded = { revision: number; data: Workspace };
export const useWorkspaceStorage = create<{
  memories: Memory[];
  error: string | null;
  saving: boolean;
}>(() => ({ memories: [], error: null, saving: false }));

function legacyData(): Workspace {
  const read = (key: string, fallback: string) => {
    let raw: string | null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      throw new Error("无法读取旧工作区，已暂停迁移。请允许本地存储后重试。");
    }
    return JSON.parse(raw ?? fallback);
  };
  const chats = read("intentloom-conversations", '{"state":{"conversations":[]}}');
  const projects = read("intentloom-projects", '{"state":{"projects":[]}}').state;
  const memories = read("intentloom.memories", "[]");
  if (!Array.isArray(chats?.state?.conversations) || !Array.isArray(projects?.projects) || !Array.isArray(memories)) {
    throw new Error("旧数据格式异常，已保留原始数据。");
  }
  return {
    conversations: chats.state.conversations.map((chat: Conversation) => ({
      ...chat, metadata: { agentId: "claude", ...chat.metadata },
    })),
    currentConversationId: chats.state.currentConversationId ?? null,
    projects: projects.projects.map((project: ProjectConfig) => ({
      ...project, ideTargets: project.ideTargets ?? [], detectedIdeDirs: project.detectedIdeDirs ?? [],
    })),
    selectedProjectId: projects.selectedProjectId ?? null,
    memories,
  };
}

function snapshot(): Workspace {
  const { conversations, currentConversationId } = useConversationStore.getState();
  const { projects, selectedProjectId } = useProjectStore.getState();
  return { conversations, currentConversationId, projects, selectedProjectId, memories: useWorkspaceStorage.getState().memories };
}

function changed<T extends { id: string }>(current: T[], previous: T[]) {
  const saved = new Map(previous.map((item) => [item.id, item]));
  return current.filter((item) => saved.get(item.id) !== item);
}

let saved: Loaded | undefined;
let writing: Promise<void> | undefined;
let pending = false;

async function drain() {
  useWorkspaceStorage.setState({ saving: true, error: null });
  try {
    while (pending && saved) {
      pending = false;
      const data = snapshot();
      if (!isTauri()) {
        localStorage.setItem("intentloom-conversations", JSON.stringify({ version: 1, state: {
          conversations: data.conversations, currentConversationId: data.currentConversationId,
        } }));
        localStorage.setItem("intentloom-projects", JSON.stringify({ version: 0, state: {
          projects: data.projects, selectedProjectId: data.selectedProjectId,
        } }));
        localStorage.setItem("intentloom.memories", JSON.stringify(data.memories));
        saved = { revision: saved.revision + 1, data };
        continue;
      }
      const revision = await invoke<number>("save_workspace", { changes: {
        revision: saved.revision,
        conversations: changed(data.conversations, saved.data.conversations),
        projects: changed(data.projects, saved.data.projects),
        memories: changed(data.memories, saved.data.memories),
        conversationOrder: data.conversations.map((item) => item.id),
        projectOrder: data.projects.map((item) => item.id),
        memoryOrder: data.memories.map((item) => item.id),
        currentConversationId: data.currentConversationId,
        selectedProjectId: data.selectedProjectId,
      } });
      saved = { revision, data };
    }
  } catch (error) {
    pending = true;
    useWorkspaceStorage.setState({ error: String(error) });
    throw error;
  } finally {
    useWorkspaceStorage.setState({ saving: false });
    writing = undefined;
  }
}

export function flushWorkspace(): Promise<void> {
  if (!saved || !pending) return writing ?? Promise.resolve();
  writing ??= Promise.resolve().then(drain);
  return writing;
}

function scheduleSave() {
  pending = true;
  void flushWorkspace().catch(() => { /* The persistent banner offers retry. */ });
}

export async function saveMemories(memories: Memory[]) {
  useWorkspaceStorage.setState({ memories });
  pending = true;
  await flushWorkspace();
}

export async function restoreWorkspace(undo: boolean) {
  await flushWorkspace();
  if (!saved) throw new Error("工作区尚未加载");
  const restored = await invoke<boolean>("restore_workspace", { undo, expected: saved.revision });
  if (restored) window.location.reload();
  return restored;
}

export async function initializeWorkspace() {
  if (saved) return;
  let loaded = isTauri()
    ? await invoke<Loaded | null>("load_workspace", { legacy: null })
    : { revision: 0, data: legacyData() };
  if (!loaded) {
    loaded = await invoke<Loaded>("load_workspace", {
      legacy: legacyData(),
      legacyPresales: JSON.parse(localStorage.getItem("intentloom.presales.opportunities") ?? "[]"),
    });
  }
  const { conversations, currentConversationId, projects, selectedProjectId, memories } = loaded.data;
  const selected = conversations.find(chat => chat.id === currentConversationId);
  if (selected) useModelStore.getState().setCurrentApp(selected.metadata?.agentId ?? "claude");
  useConversationStore.setState({ conversations, currentConversationId });
  useProjectStore.setState({ projects, selectedProjectId });
  useWorkspaceStorage.setState({ memories });
  saved = loaded;
  useConversationStore.subscribe(scheduleSave);
  useProjectStore.subscribe(scheduleSave);
}
