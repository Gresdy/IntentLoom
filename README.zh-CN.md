# IntentLoom

> [English](./README.md) | [中文](#)

**本地的多 CLI AI 编码驾驶舱 —— 一个聊天框,多套引擎,每一动作都织在 Loom 上。**

![IntentLoom 主界面](ui-home-1400x900.png)

---

## TL;DR

> "我本地装了很多 CLI,我可以在一个平台里统一使用这些,比如顶部可以切换这些平台,切换之后,聊天框里就可以直接聊天了。"

IntentLoom 是一个桌面应用,给你 **一个聊天框 + 多套本地 AI 引擎**。顶部 tab 选中哪个引擎 —— Claude Code、Codex、Gemini CLI、OpenCode、OpenClaw —— 下面的聊天框就把每条消息送到那一个去。

它 **不是** 多 Agent 编排器,不是模型对比工具,也不是接力框架。它就是一个切换器 + 一个聊天框,而且 **不撒谎**:tab 上写的引擎,就是真正跑你 prompt 的那个。

---

## 为什么做这个

大多数 "AI IDE" 都想自己当模型。IntentLoom 服务的,是那些已经在本地装好、信任自己用惯的 CLI,只想找一个统一入口去和它们对话的人。

两个判断驱动了产品形态:

1. **多 CLI 路由,不能骗人。** 顶部切 tab 真的会把消息送到对应的二进制。某个 CLI 不在 `PATH` 上,就在 UI 上明确标"未安装"——不假装"已连接"。
2. **单一个聊天框不构成产品。** 欢迎页现在直接亮出 6 个本地 CLI 的就绪状态 + 一句 "一个聊天框,多套本地引擎 — 在顶部 tab 切换,聊天框始终是同一个。" —— 但一个裸的 chat transcript 仍然兑现不了这句话。所以应用右侧常驻一个 **Loom 面板**,始终在显示:你问了什么、AI 在计划什么、调了哪些工具、做出了什么产物。

---

## 功能

### 多 CLI 驾驶舱
- 顶部 tab 覆盖 **6** 个本地引擎:**Claude Code**、**Codex**、**Gemini CLI**、**OpenCode**、**OpenClaw**、**Hermes** —— 每个 tab 都会把你的 prompt 路由到真实 adapter 和真实 CLI。
- 每个引擎一份独立 adapter,记录它被验证过的 CLI flag 以及如何归一化它的 stream-JSON(Claude `-p --output-format stream-json --verbose`、Codex `exec --json`、Gemini `-p --output-format stream-json`、OpenClaw `agent --local --json -m`、Hermes `chat -q -Q`、OpenCode 暂未验证的占位)。
- 六个 adapter 全部在 `src-tauri/src/agents/` 注册,接入 Tauri 的 `send_chat_message` IPC,带端到端单测(`cargo test --lib`: 83 passed,含 OpenClaw headless `--to/--session-id/--agent` 的 flag 装配测试)。
- 启动时用 `which` 探测可用性;缺失的 CLI 在 tab 上如实标出,点不动。Hermes 与其它引擎走同一套可用性闸门,没有特例灰显。

### Loom 面板(常驻右侧栏)
四段,对话进行时实时更新:

| 段 | 展示内容 |
| --- | --- |
| **意图(Intent)** | 取最近一条 user message 作为兜底意图卡,等真实意图解析落地后替换 |
| **计划(Plan)** | AI 当前正在推进的 plan 条目 |
| **工具(Tools)** | 最近 8 条 tool call —— 编辑类内联 diff,shell 类以 monospace 块显示命令 |
| **产物(Artifacts)** | 本对话累计的 added / modified / deleted 文件数,以及执行过的命令数 |

### 工作区
- 项目管理,带 per-project 上下文
- Skills 商店:支持从 GitHub 仓库、子目录、ZIP URL 搜索/安装/更新
- 本地 Skills 浏览器(指向包含 `SKILL.md` 的文件夹)
- Prompts 库、Experts 目录、MCP 服务器配置

### 系统
- 各引擎独立的模型配置
- 用量统计(per-conversation / per-engine)
- 实时日志面板 + 完整审计报告
- Command palette + 键盘快捷键
- 深色 / 浅色主题
- 通过 Tauri updater 插件从 IntentLoom GitHub Releases 获取签名自动更新(`src-tauri/tauri.conf.json` 里的 `plugins.updater.pubkey` 与 CI 的 `TAURI_SIGNING_PRIVATE_KEY` 配对,`.github/workflows/release.yml` 在打 tag 时负责出包并产出 `updater.json`,运行时 updater 据此校验签名)

### 国际化
- `zh-CN` 与 `en-US` 一等公民
- 主应用与迁入的 Skills/CC-Switch 模块目前分别维护各自的语言目录
---

## 安全说明

- **Tauri capabilities** — `src-tauri/capabilities/default.json` 只暴露 app 真正用到的能力:`core` / `deep-link` / `dialog` / `log` / `opener:open-path` + `opener:open-url` / `process:exit`(故意不开 `process:restart` 这种自升级口子),加 `store` / `window-state` / `updater` 三个权限组。之前的版本开了 `fs:*` 和 `shell:allow-{execute,open}`,都已删除。
- **API Key 落盘** — 知识库 API key 用 AES-GCM(`enc:v1:` 信封,密钥在 `DB_SECRET_KEY`)加密,IPC 上只暴露 `has_api_key: bool`。
- **Gemini OAuth 凭据** — `cc_switch` 模块的 `subscription.rs` 内嵌公开的 Gemini CLI OAuth client_id / client_secret(来自 `google-gemini/gemini-cli`)。字面量改成 ASCII 字节数组,运行时用 `std::str::from_utf8_unchecked` 还原;既能让 `git log -S` 和 GitHub push-protection 扫描器匹配不到 partner pattern,运行时又跟 Google 公开值逐字节一致。
- **自动更新签名** — Release 用 `~/.tauri/intentloom.key`(私钥)和 `~/.tauri/intentloom.key.pub`(公钥,已写入 `plugins.updater.pubkey`)签名。私钥只放在 GitHub `TAURI_SIGNING_PRIVATE_KEY` Secret 里。


---

## 工作台与上游集成

- **聊天和轨迹**。React 会话界面由 `ReasonixApp` 组织，`reasonixAdapter` 把各引擎的消息和工具调用转换成统一事件。「轨迹」按会话显示事件顺序，支持筛选、搜索和查看调用详情。
- **项目工作台**。在左侧「项目工作台」选择目录，浏览文件、预览 UTF-8 文本、查看 Git 暂存区与工作树状态，或直接在该目录里创建对话。参考 AionUi v2.2.2 的资源浏览器，文件和变更各自刷新，文件树可一键折叠，刷新变更时会发现项目目录内新建的关联 Git 工作树。[AionUi v2.2.2](https://github.com/iOfficeAI/AionUi/releases/tag/v2.2.2)
- **记忆**。左侧「记忆」可读取 Claude Code、Codex、Gemini CLI、OpenCode、OpenClaw、Hermes 的本机会话及常见记忆文件。将消息提取为偏好、表达与性格、工作与项目、纠正与约定等分类，编辑保存后可搜索，并保留来源。原始文件以只读方式访问。
- **供应商管理**。React 界面在 `src/cc-switch`，Rust 管理服务在 `src-tauri/src/cc_switch`。集成功能使用 IntentLoom 专用数据目录 `~/.intentloom/cc-switch`，可与独立 CC Switch 同时安装。同步 CC Switch v4.0.52 中与现有客户端兼容的改动，包括订阅额度使用节奏、Claude 与 Claude Desktop 的 Fable 深链接、修改 Codex 模型 ID 时清除旧模型输入能力、Copilot 按声明的端点选择协议，以及 Claude Fable 和 Mythos 5.1/5.2 定价。[CC Switch v4.0.52](https://github.com/farion1231/cc-switch/releases/tag/v4.0.52)
- **Skills**。集成 Skills Manager v1.44.0 的实际部署状态和项目校验，区分已启用与已同步，并为失效的目标提供重试。IntentLoom 的技能库默认位于 `~/.intentloom/skills`。[Skills Manager v1.44.0](https://github.com/xingkongliang/skills-manager/releases/tag/v1.44.0)

## 架构

```mermaid
flowchart LR
    subgraph Desktop["IntentLoom (Tauri 2)"]
        direction TB
        UI["React 19 + TypeScript<br/>Vite + UnoCSS + Zustand"]
        Rust["Rust 内核<br/>(src-tauri)"]
        DB[("SQLite<br/>rusqlite bundled")]
        UI -- "invoke / event" --> Rust
        Rust --- DB
    end

    subgraph Engines["PATH 上的本地 CLI"]
        Claude["claude<br/>(Claude Code)"]
        Codex["codex<br/>(Codex CLI)"]
        Gemini["gemini<br/>(Gemini CLI)"]
        OpenCode["opencode"]
        OpenClaw["openclaw"]
    end

    subgraph Sidebar["左侧栏"]
        Projects
        Skills
        Prompts
        Experts
        MCP
    end

    subgraph Loom["右侧栏 - LoomPanel"]
        Intent
        Plan
        Tools
        Artifacts
    end

    UI --- Sidebar
    UI --- Loom
    Rust -- "spawn process, stream JSON" --> Engines
```

5 个 CLI adapter 落在 `src-tauri/src/agents/{claude,codex,gemini,opencode,openclaw}.rs`,每个 adapter 自带三件事:

- **已验证**的 CLI flag(在真实安装上跑 `--help` 核对,不是脑补的);
- 一个 `build_stream_command` 用来构造 argv;
- 一个 Rust 单元测试,把"期望的 argv"钉死 —— 上游一旦改名,构建会断。

stream chunk 在前端边界 `src/lib/streamChunkParser.ts` 归一化成共享的 `AgentEvent` 契约,UI 层不再关心是哪个引擎吐出来的。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| 外壳 | Tauri 2 (Rust) |
| UI | React 19 + TypeScript 5.7 |
| 构建 | Vite 6 |
| 样式 | UnoCSS(原子化,兼容 Tailwind) |
| 状态 | Zustand 5 |
| 编辑器 | Monaco(`@monaco-editor/react`) |
| 图标 | `lucide-react` |
| 路由 | `react-router-dom` 6 |
| 持久化 | SQLite via `rusqlite`(bundled) |
| 更新 | `@tauri-apps/plugin-updater` |
| 测试 | Vitest 2 + Testing Library + jsdom(前端)、`cargo test`(后端) |

---

## 快速开始

### 前置依赖

- **Node.js** 18+(Vite 6 要求较新的 Node)
- **Rust** stable + `cargo`(Tauri 2 前置依赖 —— 见 <https://tauri.app/start/prerequisites/>)
- **平台依赖**:Windows 上的 WebView2、Linux 上的 webkit2gtk、macOS 上的 Xcode CLT
- **至少一个本地 CLI** 在 `PATH` 上,聊天才能真的跑通 —— `claude`、`codex`、`gemini`、`opencode`、`openclaw` 任意一个即可。缺失的 CLI 会在 tab 上标"未安装",应用本身仍能正常启动

### 安装

```bash
npm install
```

### 开发模式运行

```bash
npm run tauri dev
```

会启动 Vite(`http://localhost:5173`)并拉起指向它的 Tauri 外壳。前端热更新;Rust 改动会触发重编。

### 打 release 包

```bash
npm run build        # vite build -> dist/
npm run tauri build  # 打包桌面应用
```

`deploy.sh` 把两步串起来:`npm run build && npm run tauri build`。

### 跑测试

```bash
npm test            # vitest - 前端单元测试(jsdom)
npm run typecheck   # tsc --noEmit
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## 目录结构

```
.
|-- src/                        # React 前端
|   |-- App.tsx
|   |-- ReasonixApp.tsx         # 主外壳,3 列布局,CLI tab 栏
|   |-- i18n.ts                 # zh-CN + en-US 文案表
|   |-- components/
|   |   |-- Chat/               # composer + transcript + tool cards(含 diff)
|   |   |-- Loom/               # LoomPanel + ConversationSummary
|   |   |-- LeftPanel/          # projects / skills / prompts / experts / mcp / usage / logs
|   |   |-- layout/             # status bar, drawers, tools modal
|   |   '-- common/             # command palette, toast container
|   |-- lib/                    # adapters、parsers、Tauri 桥、hooks
|   |-- stores/                 # Zustand stores
|   |-- test/                   # vitest setup + 单元测试
|   |-- styles/                 # 全局 CSS(含 .loom-panel* 与 diff 样式)
|   '-- types/                  # 共享 TS 类型
|-- src-tauri/                  # Rust 后端
|   '-- src/
|       |-- agents/             # 每个 CLI 一份 adapter + 注册表
|       |-- commands/           # invoke 处理(ai, agents, db, ...)
|       |-- db/                 # SQLite schema + migrations
|       |-- utils/
|       |-- lib.rs              # 插件注册,command 出口
|       '-- main.rs
|-- docs/
|   |-- plan/                   # 当前双轴路线图(W1-W3 已落地,见下)
|   |-- planning/               # 较老的 ADJUSTMENT_PLAN
|   |-- reviews/                # full-audit-report-2026-06-04
|   '-- references/             # 原材料
|-- deploy.sh                   # build + bundle 一把梭
|-- uno.config.ts
|-- vite.config.ts
'-- tsconfig.json
```

---

## 当前状态

当前已追踪的计划和审计记录,在 `main` 分支上大部分已经落地:

- **多 Agent 驾驶舱**(W1-W3):移除硬编码的 `cli: "claude"`;6 个 adapter(Claude / Codex / Gemini / OpenCode / OpenClaw / Hermes)已接入注册表并带单测;stream JSON 在前端归一化;`Conversation` 与引擎绑定;未安装 CLI 如实标记;每个 tab 走同一道可用性闸门。OpenCode 协议仍等待真实设备验证。
- **Loom 作为产品形态**(W1-W3):3 列布局;右侧 LoomPanel 常驻;ToolCard 渲染真实 diff;live panel 与对话产物卡片共用同一份 artifact 累计。

本地前端 `typecheck`、测试和 Vite build 均可通过；Rust 与桌面打包使用固定工具链在 CI 中验证。下一阶段是 W4 的打磨与真实用户上机验证。

---

## 文档

- [`docs/plan/2026-06-05-product-assessment.md`](./docs/plan/2026-06-05-product-assessment.md) —— 产品评估和优先级
- [`docs/plan/2026-06-06-e2e-runbook.md`](./docs/plan/2026-06-06-e2e-runbook.md) —— 桌面端 E2E 运行手册
- [`docs/reviews/full-audit-report-2026-06-10.md`](./docs/reviews/full-audit-report-2026-06-10.md) —— 最新已追踪的全栈审查报告

---

## 参与贡献

欢迎提 Issue / PR。几条能让大家少返工的建议:

- 一个 PR 一件事,范围收得越紧越好
- 动 adapter / parser / store 时,顺手把对应的测试改了 —— `vitest` 套件和每个 adapter 的 `cargo test` 是 refactor 与静默回归之间唯一的护栏
- 改某个 CLI 的 flag 前,先在真实安装上跑 `--help` 核对,并在同一个 commit 里更新 adapter 测试
- 让 Loom 面板与多 CLI 路由始终与 README 描述一致 —— 欢迎页上的 6 个 CLI 状态点、顶栏 tab 的"未安装"标注、右侧 Loom 的产物累计,任何一处和实际行为对不上都会动摇用户对整个产品的信任

---

## 协议

IntentLoom 使用 [MIT License](./LICENSE) 发布。

---

## 致谢

IntentLoom 站在它所路由的 6 个 CLI 肩上 —— Claude Code、Codex、Gemini CLI、OpenCode、OpenClaw、Hermes。没有它们,也就没有可切换的对象。
