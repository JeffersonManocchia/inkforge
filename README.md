# 墨铸 inkforge

> 面向网络作家的跨平台码字应用（桌面端），对标「橙瓜码字」：把**写作、排版、设定、大纲、取名、统计与 AI 辅助**收进一个离线可用的本地应用。

当前仓库包含 **Electron 34 + Vue 3 + Pinia + electron-vite + TypeScript** 的桌面端，以及零 UI 依赖、可在 Node 下直接测试的领域核心包 `@inkforge/core`；数据默认全部保存在本机，不登录也能完整写作。

---

## 功能一览

### 写作与编辑
- **书架与多书标签**：多本书管理、封面卡片、目标字数进度、最近写作、每本书独立标签页打开/关闭。
- **分卷 / 章节管理**：新建卷、章节时弹出命名弹窗，只需填写名称，自动拼在「第3卷 / 第三章」后（空格隔开、留空用默认编号名）；目录支持 **✎ 按钮或双击内联重命名**（Enter / 失焦保存，Esc 取消，可精准改单字）。
- **章节编号风格**：写作设置可选中文数字（第一章）或阿拉伯数字（第1章），只影响之后新建的卷 / 章。
- **富文本编辑器**：撤销/恢复、加粗、斜体、下划线、清除格式、字体、字体颜色、分隔线；`contentHtml` 在有行内格式时才保存。
- **一键排版预设**：内置起点标准、番茄小说、纵横中文网三套预设，支持段间空行、自定义排版设置；排版保留富文本格式。
- **稿费激励卡片**：编辑区顶部常驻激励卡片，按千字单价与当前全书字数实时显示当前稿费、当前字数、本章字数、日/月稿费与目标总稿费；每 5 秒刷新，可收起为紧凑条，点「设置」修改单价/日更/目标字数。
- **查找替换**、选中字数与全文统计、目标字数进度、码字速度 / 有效时长、番茄钟、稿费估算。
- **自动保存**：草稿原子写入，避免异常退出导致文件截断。

### 设定与大纲
- **人物设定**：人物卡片、角色重要性分级、人物关系管理与关系图。
- **大纲编辑** 与 **思维导图**：节点展开/收起、双击改名、增删节点、快捷键操作。
- **小说节点（细纲 + 完成度）**：重要内容清单、本地关键词检测、手动勾选/取消；节点可**多选关联章节（最多 60 章）**，旧单选数据自动迁移；支持细纲选区插入、关联时长等。
- **取名器**：9 大分类（人物、中国地名、势力、功法、丹药等，详见 [`docs/naming-rules.md`](docs/naming-rules.md)），本地按字义与意象组合生成；可勾选 **AI 取名（同时生成）**，与本地同数量、同分类/子分类规则，自动避开已有名与收藏名。
- **灵感随笔**：独立灵感窗口，随手记录碎片。

### 版本、检查与导出
- **时光机**：为章节保存历史版本，可恢复；AI 润色 / 局部润色前自动写入历史版本。
- **敏感词检测**：内置词库与自定义词。
- **错字与人物纠错**：正文中用波浪线自动标出疑似问题（红色=常见错别字如「长用→常用」，橙色=人物名疑似误写如「肖炎→萧炎」，依据人物卡姓名/别名判定），不自动全量替换；顶部「纠错 (N)」按钮打开当前章节待确认清单，逐条附上下文、应改为的字与「√ 修改 / × 忽略」按钮，确认后才替换并保留富文本格式。
- **导出 Word（.docx）**：支持导出单章 / 整本，保留加粗、斜体、下划线、颜色、字体等富文本格式。
- **云同步（可选）**：未登录时纯本地使用，登录后可在设备间同步。

### AI 能力（BYOK，自带 Key）
- **动态服务商配置**：内置 8 家 —— 智谱 GLM、腾讯混元、硅基流动、DeepSeek、阿里云百炼、Kimi、OpenRouter、本机 Ollama；还可在应用内**任意新增自定义 OpenAI 兼容服务**（Base URL、拉取模型列表、增删模型、模型下拉选择）。
- **Key 安全**：API Key 只保存在主进程配置中，渲染进程只能拿到脱敏状态（是否已配置 / 掩码）；请求经主进程代理转发。
- **默认 AI 服务**：可为某个服务点「设为默认」，节点核对 / 润色 / AI 取名自动走默认服务。
- **额度查询窗口**：DeepSeek、硅基流动、Kimi、OpenRouter 可只读查询余额，其余显示控制台入口。
- **免费模型标注**：智谱 `glm-*-flash`、混元 `hunyuan-lite*`、硅基流动部分 0 元小模型、OpenRouter `:free` 标「免费」，Ollama 标「本地」，其余不臆测；标注口径与最终计费以厂商控制台为准。
- **全章润色**：调用默认 AI 生成润色稿，弹窗左右对照——左侧红色删除线标出被改字，右侧绿色高亮标出新增/改写，显示增删字数与统计；确认后才替换，并**自动在同卷新建「原标题（润色前原稿）」副本 + 写入时光机**。
- **选区局部润色**：选中一段文字后只润色选区，同样左右对照、确认后才替换，替换前自动写时光机。
- **节点完成度评估**：按「每批 ≤6 章 / ≤6500 字」自动分批、超长章节自动切片，逐批调用默认 AI 核对；证据必须是该批正文原文摘录（伪造或对不上则强制判未命中并标注「证据无效」），跨批按重要内容 OR 合并，**只给建议，点「采纳 AI 命中项」后才勾选**。

---

## 快速开始

环境要求：**Node.js ≥ 20**（开发使用 Node 22）、npm；Electron 34 随依赖安装（Windows / macOS / Linux）。

```bash
# 安装依赖
npm install

# 开发模式启动桌面端（热更新）
npm run dev
```

构建与测试：

```bash
# 1. 构建核心包（生成 packages/core/dist）
npm run build -w @inkforge/core

# 2. 运行核心包单元测试（Node 内置测试运行器）
npm run test

# 3. 桌面端类型检查
npm run typecheck
# 或仅检查桌面端渲染进程 / Vue 模板
npx vue-tsc --noEmit -p apps/desktop/tsconfig.json

# 4. 构建桌面端产物到 apps/desktop/out
npm run build
```

> `npm run test` 直接运行 `packages/core/dist/**/*.test.js`，修改 core 后请先执行 `npm run build -w @inkforge/core` 再测试。

### 打包发布（可选）

项目使用 `electron-vite` 构建产物（`apps/desktop/out`），可使用 Electron 生态工具（如 electron-builder / electron-forge）进一步封装为安装包。

### 使用 AI 能力

1. 启动应用后，在右侧「AI 额度」窗口选择一个厂商（如智谱 GLM），填入 **API Key（创建时获得的密钥本身）** 并保存；或在「自定义服务」里添加任意 OpenAI 兼容端点（如本机 Ollama 可不填 Key）。
2. 拉取或选择模型，将服务设为默认；模型下拉与标签会标出「免费 / 本地」。
3. 之后在编辑器顶部使用「全章润色 / 选区润色」，在小说节点窗口使用「AI 核对完成度」，在取名器勾选「AI 取名（同时生成）」即可。只有这些主动触发 AI 的操作才会产生推理请求与费用。

---

## 数据与隐私

- **草稿位置**：开发模式在 `apps/desktop/drafts/autosave.json`；打包后在可执行文件同级目录的 `drafts/` 下（已加入 `.gitignore`）。应用启动默认进入书架，草稿自动保存。
- **AI 配置**：保存在 Electron `userData/ai/config.json`，包含各服务商 API Key 与默认服务；Key 不写入草稿、不下发到渲染进程。
- **费用模式**：BYOK（Bring Your Own Key）——平台不代付推理费用；各厂商免费额度、模型是否免费以官方控制台为准。
- **便携 / 隔离运行**（环境变量）：
  | 变量 | 作用 |
  |---|---|
  | `INKFORGE_DATA_DIR` | 指定数据目录：草稿写入 `<dir>/drafts`，Chromium `userData` 写入 `<dir>/userdata` |
  | `INKFORGE_DEBUG_PORT` | 开启 Chromium 远程调试端口（自动化测试用） |
  | `INKFORGE_DISABLE_GPU=1` | 禁用硬件加速，适合无头 / 自动化场景 |
  | `INKFORGE_EXPORT_DIR` | 自动化导出时绕过保存对话框，直接写入指定目录 |

---

## 项目结构

```text
inkforge/
├─ apps/
│  └─ desktop/                    # 桌面端（Electron + Vue 3 + Pinia）
│     ├─ electron/
│     │  ├─ main.ts               # 主进程：窗口、草稿读写、导出、同步、调试开关
│     │  ├─ preload.ts            # 安全桥接 window.inkforge（contextIsolation）
│     │  └─ ai.ts                 # AI 配置存主进程、额度查询、ai:chat 代理转发
│     └─ src/renderer/
│        ├─ App.vue               # 主写作界面（书架进入、目录、编辑器、设置、润色弹窗）
│        ├─ WindowApp.vue         # 独立工具窗口入口
│        ├─ store.ts              # Pinia：书籍/卷/章、节点、人物、时光机等状态与持久化
│        ├─ components/           # RichEditor、PolishDialog、ProofreadDialog、FeeMeter、StoryNodesWindow、
│        │                        # NameGenerator、AiQuotaWindow、LibraryView、CharacterWorkspace、InspirationWindow 等
│        └─ styles.css
├─ packages/
│  └─ core/                       # 纯 TS 领域核心（可独立测试）
│     └─ src/
│        ├─ ai/                    # 服务商预设、模型免费标注、额度查询、chat 解析与错误说明、提示词与取名解析
│        ├─ outline/               # 小说节点、章节编号、分批核对（nodeEval）、大纲树
│        ├─ names/                 # 取名分类目录、语料池、组合算法
│        ├─ characters/            # 人物关系图、重要性计算
│        ├─ format/                # 排版预设与 Word 导出（docx）
│        ├─ document/ stats/ sync/ # 文档块、统计预测、同步适配
│        ├─ textDiff.ts            # 润色左右对照（行对齐 + 字级 DP）
│        ├─ rich.ts                # 富文本与纯文本处理
│        ├─ proofread.ts           # 常见错别字词表 + 人物名误写检测（依据人物卡）
│        └─ sensitive.ts           # 敏感词
├─ docs/                          # 方案、评估与规则文档
├─ scripts/                       # 辅助脚本
└─ package.json                   # npm workspaces 根配置
```

---

## 文档

| 文档 | 内容 |
|---|---|
| [`docs/plan-novel-nodes.md`](docs/plan-novel-nodes.md) | 工作台「小说节点」方案：重要内容清单、多章关联、AI 分批核对、编号统一等 |
| [`docs/ai-features-plan-cost.md`](docs/ai-features-plan-cost.md) | AI 能力技术与费用评估（节点核对 / 全章与选区润色 / AI 取名 / 灵感随笔归纳串联） |
| [`docs/m2-ai-options-cost.md`](docs/m2-ai-options-cost.md) | M2 AI 方案与费用决策（BYOK、免费额度、额度查询、动态服务商配置） |
| [`docs/proofread-and-fee-meter.md`](docs/proofread-and-fee-meter.md) | 稿费激励卡片、常见错字词表与人物纠错判定规则说明 |
| [`docs/ai-node-completion-feasibility.md`](docs/ai-node-completion-feasibility.md) | 节点完成度自动判定的算法 / 大模型可行性分析 |
| [`docs/naming-rules.md`](docs/naming-rules.md) | 取名器分类规则、语料与组合算法说明 |

---

## 路线图

- 灵感随笔 AI 归纳与串联大纲/人物/灵感/节点（评估已完成，待决定是否立项）
- 大纲节点 ⇄ 小说节点一键互转
- Android 端与桌面端同步

---

## 说明

- 本项目为个人项目，仓库暂未声明开源许可证；如需引用或分发请先与作者联系。
- 应用内 AI 输出的完成度结论、润色稿与名字均为建议性结果，请作者核对后自行确认采用。
