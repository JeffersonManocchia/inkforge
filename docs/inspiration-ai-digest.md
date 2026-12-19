# 灵感随笔 AI 归纳与串联（MVP）

> 2026-12-17 · 分支 `feat/inspiration-ai-digest` · 对应评估见 `docs/ai-features-plan-cost.md` §5。
> 入口：灵感随笔窗口（桌面端）→ 左侧「AI 归纳」。

## 1. 能力范围（MVP）

- **只手动触发**：只有点击「AI 归纳」并点「开始归纳」才会调用一次或多次模型；无后台定时整理、无自动改原设定。
- **三种范围**：
  1. `selected` 选中的随笔：左侧列表勾选若干条复选框，只归纳这些灵感；
  2. `inspirations` 全书灵感：当前书全部灵感随笔；
  3. `book` 全书设定总览：灵感随笔 + 大纲 + 人物卡与关系 + 小说节点（细纲 / 重要内容 / 关联设定 / 状态）+ 章节标题。
- **只读素材，不读正文全文**：章节只发送标题，不发送正文（避免 token 暴涨与内容外泄）；灵感、大纲、人物、节点均按字段截断后发送。
- **结果先预览，确认后才保存**：预览展示总体归纳、逐条要点（含来源标签与标签）与可补充方向；点「保存为新灵感副本」才新增一条灵感，**原始灵感、人物、大纲、节点均不会改动**。
- **新副本**：标题如 `AI 归纳 · 全书设定总览｜书名`；标签 `AI 生成`、`AI 归纳`；正文包含归纳范围、生成时间、模型、分块信息、逐条来源（如 `来源：灵感·退婚名场面；人物·萧炎`）与待完善方向；可随时在灵感列表整条删除。
- **不做**：定时后台整理、自动改原设定、向量库 / embedding 检索、跨书串联、直接替换原文。
- **来源校验**：提示词要求模型只返回素材条目开头方括号里的来源 ID；解析时对照本地来源注册表映射成标签，未知来源 ID 丢弃并计入「已忽略无效来源」，某条要点没有任何有效来源时显示「未标注来源（请人工核对）」。

## 2. 素材与规模控制

### 2.1 素材与截断

| 来源 | 提供内容 | 单条截断 | 上限 |
|---|---|---|---|
| 灵感随笔 | 标题、标签、正文（空格压缩） | 标题 60 / 正文 320 字 | 200 条 |
| 大纲 | 层级路径（最多 6 层）+ 补充内容 | 路径节点 24 / 内容 260 字 | 300 条 |
| 人物卡 | 姓名、性别、身份、重要性、阵营、别名、外貌、性格、背景、简介 | 各字段 4–80 字 | 100 人 |
| 人物关系 | 双方姓名、类型、标签、备注 | 标签 30 / 备注 60 字 | 300 条 |
| 小说节点 | 按卷分组；标题、细纲、重要内容（含 `[已写]/[未写]`）、关联（伏笔含 `[已回收]/[未回收]`）、标签 | 标题 40 / 细纲 240 / 内容项 40 字 | 200 个 |
| 章节 | 按卷分组的章节标题 | 标题 50 字 | 2000 章 |

超出上限、字段截断或分块超过上限时，`plan.truncated = true` 并记录 `omitted`；预览元信息与副本正文都会标注「部分超长内容已截断 / 省略」，不会静默丢数据。

### 2.2 单次 vs 分块（map → reduce）

- 估算口径：中文约 `0.8 token / 字`（`estimateDigestTokens(chars) = ceil(chars × 0.8)`）。
- 素材估算 **≤ 4,000 tokens**：单次调用（`mode: 'direct'`），一次返回最终 JSON。
- 素材估算 **> 4,000 tokens**：按模块 / 卷顺序装块，单块 ≤ 3,200 tokens（约 4,000 字），最多 **14 块**：
  - 每块先调用一次提取要点（`map`，`max_tokens=1024`）：`{"points":[{"text":"≤80字要点","sourceIds":["insp:xxx"]}]}`；
  - 全部块完成后把要点汇总再做一次归纳串联（`reduce`，`max_tokens=2048`），返回最终 JSON。
- 最终输出格式：

```json
{
  "overview": "总体归纳与串联说明（120~260字）",
  "insights": [
    { "title": "要点标题（≤16字）", "summary": "归纳或串联说明（40~140字）", "sourceIds": ["insp:xxx", "node:yyy"], "tags": ["人物线"] }
  ],
  "gaps": ["可补充或待完善的方向（每条≤60字）"]
}
```

- 解析容忍字段别名与代码围栏：`insights / results / points / items`、`summary / content / description / desc / text / point`、`sourceIds / source_ids / sources / refs / citations`（数组或逗号/分号分隔字符串）、顶层数组、来源前缀别名（如 `character:xx → char:xx`）与直接使用原始 ID；`overview` 与 `insights` 同时为空的输出视为失败并提示重试。
- 上限：要点最多 12 条、每条要点来源最多 12 个、标签最多 4 个、待完善方向最多 6 条。

## 3. 交互与落盘

- 灵感窗口左侧新增复选框（勾选后可只归纳部分）与「AI 归纳」入口；提示「已选 N 条 / 勾选条目左侧复选框可只选部分」。
- 弹窗内：
  - 范围单选：选中的随笔（未勾选时禁用）/ 全书灵感 / 全书设定总览（显示当前书素材统计）；
  - 「开始归纳」后显示进度（整理素材 → 单次归纳 / 第 i/N 块提取要点 → 汇总串联）；
  - 预览元信息：范围、素材条数、单次或分块数、引用来源数、已忽略无效来源数、截断提示、服务商 / 模型 / tokens；
  - 错误提示：HTTP 429 等错误原样展示（主进程统一翻译），不自动重试；未配置默认 AI 服务时提供「打开 AI 服务与额度窗口」按钮；关闭弹窗或切换书籍会放弃本次在途结果（不写入任何数据）；
  - 「重新归纳」会再次调用模型（产生新的推理请求）；「保存为新灵感副本」仅在预览成功时可用。
- 保存调用 `store.addInspiration(title, content, tags)`（新增 `tags` 参数），写入草稿并自动保存；保存后自动选中新副本并提示「已保存为新灵感副本（带『AI 生成』标签）」；副本是普通灵感条目，可直接编辑或删除。
- 独立窗口与主窗口的自动保存广播互不影响；素材快照在点击「开始归纳」时读取，若期间切换书籍保存会被拒绝。

## 4. 费用参考

- 单次全书设定总览：素材约 8,000–15,000 字 ≈ 8k–14k tokens 输入、1.5k–2.5k 输出；分块只增加重复的系统提示（每次约 400 tokens），总 token 量级接近。
- 免费档（智谱 GLM-*-Flash / 混元 hunyuan-lite / OpenRouter `:free` / 本机 Ollama 等）：**¥0**。
- DeepSeek Flash 付费档：每月手动 4 次约 **¥0.1–0.3**；海外中高档约 ¥2–4/月。
- 主进程 120 秒超时，单次失败不自动重试；额度查询与模型列表仍为只读 GET，不产生推理费用。

## 5. 文件与实现位置

- 核心纯函数：`packages/core/src/ai/inspiration.ts`（导出见 `packages/core/src/index.ts`）
  - `buildInspirationDigestPlan`、`buildInspirationDigestMessages`、`buildInspirationMapMessages`、`buildInspirationReduceMessages`、`parseInspirationMapResponse`、`parseInspirationDigestResponse`、`inspirationDigestStats`、`formatInspirationDigestNote`；
  - 常量：`INSPIRATION_SCOPE_LABELS`、`AI_INSPIRATION_TAG`、`AI_INSPIRATION_DIGEST_TAG`、`DIGEST_DIRECT_TOKEN_LIMIT`、`DIGEST_CHUNK_TOKEN_LIMIT`、`DIGEST_MAX_CHUNKS`、`DIGEST_FINAL_MAX_TOKENS`、`DIGEST_MAP_MAX_TOKENS`。
- 渲染：`apps/desktop/src/renderer/components/InspirationWindow.vue`、`apps/desktop/src/renderer/styles.css`、`apps/desktop/src/renderer/store.ts`。
- 能力索引：`apps/desktop/src/renderer/components/AiQuotaWindow.vue`（已把灵感归纳列为可用能力并更新计费说明）。
- 单测：`packages/core/src/ai/inspiration.test.ts`（9 条）。

## 6. 验证（2026-12-17）

- 核心单测：`npm test` **75/75** 通过（新增灵感归纳 9 条：范围隔离、直接 / 分块计划、块大小与来源完整性、超上限省略、三套提示词、map 解析别名与过滤、digest 解析与来源校验、副本格式）。
- `vue-tsc --noEmit -p apps/desktop/tsconfig.json` 0 错；`electron-vite build` 通过。
- 隔离目录（独立 `INKFORGE_DATA_DIR` + 本地 mock OpenAI 兼容服务）CDP 端到端 **34/34**：
  - 全书灵感默认范围、单次请求（带默认服务 Key、`max_tokens=2048`）、预览元信息与来源标签、无效来源提示（1 个）；
  - 预览阶段不落盘，保存后新增带 `AI 生成 / AI 归纳` 标签的副本并写盘，原始灵感内容不变；
  - 勾选单条后默认「选中的灵感随笔」，请求只包含该条灵感、不包含另一条；关闭弹窗不保存；
  - 全书设定总览素材超过 4,000 tokens 自动拆成多块：`map × N`（`max_tokens=1024`、带块序号）→ `reduce × 1`（`max_tokens=2048`）；所有请求均不含章节正文全文；预览与落盘副本标注分块数并引用跨模块来源；
  - HTTP 429 时展示错误、禁用保存、不新增副本；
  - 删除 AI 副本成功，原始灵感 / 人物 / 关系 / 大纲 / 节点与夹具完全一致。
- 截图核对 `direct-preview.png`、`chunked-preview.png`：弹窗范围单选、元信息、要点卡片、来源标签与底部按钮布局正常（临时目录已清理）。
- 真实草稿 `apps/desktop/drafts/autosave.json` 未被测试触碰。

## 7. 已知边界

- 归纳质量依赖模型能力；即使校验了来源 ID，要点内容仍可能丢失细节或推断过度——因此只生成可删除的副本，并在预览里明示「请核对」。
- 单条 AI 输出上限导致极长素材可能被截断或省略，界面与副本会明确标注；如需覆盖全部素材，可改用较小的范围（如选中的随笔）分次归纳。
- 首版不提供 Word 导出、自动同步改写大纲 / 人物、跨书归纳与向量检索；后续可按作者反馈追加。
