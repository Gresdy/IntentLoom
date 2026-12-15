/**
 * Agency Expert Store
 *
 * 管理 agency-agents-zh 专家库的全局状态。
 * 专家库存储在 ~/.intentloom/experts/ 目录下。
 */

import { create } from "zustand";
import { isTauri } from "@tauri-apps/api/core";
import { invoke } from "../lib/tauri";
import { parseExpertMarkdown, buildSystemPrompt } from "../lib/expertParser";
import type {
  AgencyExpert,
  ExpertCard,
  ExpertDepartment,
} from "../shared/agencyExpert";
import { getColorHex, DEPARTMENTS } from "../shared/agencyExpert";
import type { Expert } from "../shared/types";

// ─── State ───

interface AgencyExpertState {
  experts: AgencyExpert[];
  searchQuery: string;
  activeDepartment: ExpertDepartment | "all";
  loading: boolean;
  error: string | null;

  // Actions
  loadLibrary: () => Promise<void>;
  loadFromDir: () => Promise<boolean>;
  searchExperts: (query: string) => void;
  filterByDepartment: (dept: ExpertDepartment | "all") => void;
  getExpert: (id: string) => AgencyExpert | undefined;
  getSystemPrompt: (id: string) => string;
  toggleExpert: (id: string) => Promise<void>;

  // 导入到项目（projectId 可选）
  importToProject: (
    expertId: string,
    projectId: string | undefined,
    createExpertFn: (projectId: string | undefined, data: Partial<Expert>) => Promise<Expert>
  ) => Promise<Expert>;

  // 批量导入到项目
  batchImportToProject: (
    expertIds: string[],
    projectId: string | undefined,
    createExpertFn: (projectId: string | undefined, data: Partial<Expert>) => Promise<Expert>
  ) => Promise<{ success: number; failed: number }>;

  // 计算属性
  getFilteredExperts: () => AgencyExpert[];
  getFilteredCards: () => ExpertCard[];
  getDepartmentCounts: () => Record<string, number>;
}

const legacyKey = "agency-expert-storage";
async function saveLibrary(experts: AgencyExpert[]) {
  if (!experts.length) throw new Error("未找到有效专家，已保留原库");
  if (isTauri()) {
    await invoke("expert_library", { replacement: JSON.stringify(experts) });
  } else {
    localStorage.setItem(legacyKey, JSON.stringify({ state: { experts }, version: 0 }));
  }
}

export const useAgencyExpertStore = create<AgencyExpertState>()(
    (set, get) => ({
      experts: [],
      searchQuery: "",
      activeDepartment: "all",
      loading: false,
      error: null,

      loadLibrary: async () => {
        if (get().loading || get().experts.length) return;
        set({ loading: true, error: null });
        try {
          const saved = isTauri() ? await invoke<string | null>("expert_library", { replacement: null }) : null;
          const experts = saved ? JSON.parse(saved) : JSON.parse(localStorage.getItem(legacyKey) ?? "null")?.state?.experts ?? [];
          if (!Array.isArray(experts) || experts.some(e => typeof e?.metadata?.name !== "string" || typeof e.id !== "string")) {
            throw new Error("专家库格式错误，请重新导入");
          }
          if (!saved && experts.length && isTauri()) await saveLibrary(experts);
          set({ experts });
        } catch (e) {
          set({ error: String(e) });
        } finally {
          set({ loading: false });
        }
      },

      // ─── 从目录加载专家 MD 文件 ───
      loadFromDir: async () => {
        if (get().loading) return false;
        set({ loading: true, error: null });
        try {
          // 调用 Tauri 后端扫描目录中的 .md 文件
          const result = await invoke<{
            files: { path: string; content: string }[];
          } | null>("scan_expert_files");
          if (!result) return false;

          const experts: AgencyExpert[] = result.files
            .map((f) => parseExpertMarkdown(f.content, f.path))
            // 过滤掉无效文件：无 name（frontmatter 缺失）或非角色文件
            .filter(
              (e) =>
                e.metadata.name.trim() !== "" &&
                !e.filePath.includes(".github") &&
                !e.filePath.includes("playbooks") &&
                !e.filePath.includes("runbooks") &&
                !e.filePath.includes("coordination") &&
                !e.filePath.includes("examples/") &&
                !e.filePath.includes("integrations/")
            );

          // 合并：已存在的保留 enabled 状态
          const existingMap = new Map(get().experts.map((e) => [e.id, e]));
          const merged = experts.map((expert) => {
            const existing = existingMap.get(expert.id);
            if (existing) {
              return { ...expert, enabled: existing.enabled };
            }
            return expert;
          });

          await saveLibrary(merged);
          set({ experts: merged, activeDepartment: "all", searchQuery: "" });
          return true;
        } catch (e) {
          set({ error: String(e) });
          return false;
        } finally {
          set({ loading: false });
        }
      },

      // ─── 搜索 ───
      searchExperts: (query: string) => {
        set({ searchQuery: query });
      },

      // ─── 部门筛选 ───
      filterByDepartment: (dept: ExpertDepartment | "all") => {
        set({ activeDepartment: dept });
      },

      // ─── 获取单个专家 ───
      getExpert: (id: string) => {
        return get().experts.find((e) => e.id === id);
      },

      // ─── 获取 system prompt ───
      getSystemPrompt: (id: string) => {
        const expert = get().getExpert(id);
        if (!expert) return "";
        return buildSystemPrompt(expert);
      },

      // ─── 切换启用状态 ───
      toggleExpert: async (id: string) => {
        const experts = get().experts.map(e =>
          e.id === id ? { ...e, enabled: !e.enabled, updatedAt: Date.now() } : e
        );
        await saveLibrary(experts);
        set({ experts });
      },

      // ─── 导入单个专家（projectId 可选） ───
      importToProject: async (
        expertId: string,
        projectId: string | undefined,
        createExpertFn: (projectId: string | undefined, data: Partial<Expert>) => Promise<Expert>
      ) => {
        const expert = get().getExpert(expertId);
        if (!expert) throw new Error(`Expert not found: ${expertId}`);

        return createExpertFn(projectId, {
          name: expert.metadata.name,
          description: expert.metadata.description,
          systemPrompt: buildSystemPrompt(expert),
          color: getColorHex(expert.metadata.color),
          skills: [],
          mcpServers: [],
        });
      },

      // ─── 批量导入 ───
      batchImportToProject: async (
        expertIds: string[],
        projectId: string | undefined,
        createExpertFn: (projectId: string | undefined, data: Partial<Expert>) => Promise<Expert>
      ) => {
        let success = 0;
        let failed = 0;

        for (const id of expertIds) {
          try {
            await get().importToProject(id, projectId, createExpertFn);
            success++;
          } catch {
            failed++;
          }
        }

        return { success, failed };
      },

      // ─── 过滤后的专家列表 ───
      getFilteredExperts: () => {
        const { experts, searchQuery, activeDepartment } = get();
        return experts.filter((e) => {
          // 部门筛选
          if (activeDepartment !== "all" && e.department !== activeDepartment) {
            return false;
          }
          // 搜索
          if (searchQuery) {
            const q = searchQuery.toLowerCase();
            return (
              e.metadata.name.toLowerCase().includes(q) ||
              (e.metadata.description ?? "").toLowerCase().includes(q) ||
              e.id.toLowerCase().includes(q)
            );
          }
          return true;
        });
      },

      // ─── 过滤后的卡片列表 ───
      getFilteredCards: () => {
        return get().getFilteredExperts().map((e) => ({
          id: e.id,
          name: e.metadata.name,
          description: e.metadata.description,
          color: e.metadata.color,
          department: e.department,
          enabled: e.enabled,
        }));
      },

      // ─── 各部门数量统计 ───
      getDepartmentCounts: () => {
        const { experts } = get();
        const counts: Record<string, number> = { all: experts.length };

        for (const dept of Object.keys(DEPARTMENTS)) {
          counts[dept] = experts.filter((e) => e.department === dept).length;
        }

        return counts;
      },
    })
);
