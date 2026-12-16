# 工作台「小说节点」方案（已确认 + M1 落地）

> 对应反馈第 17 条：独立工作台新增「小说节点」（细纲 + 完成度）。
> 5 个待确认点已由作者拍板，本文更新为最终方案；**M1 已实现**（独立数据表、手动清单、细纲选区插入等），M2/M3 见 §5。

## 1. 已确认的 5 项决策

| # | 问题 | 决策 |
|---|---|---|
| 1 | 分卷归属 | **允许未分卷**；新建节点默认取创建时当前章节所在卷，可在详情里改为其它卷或未分卷 |
| 2 | 完成度规则 | **不用预计字数自动完成**；改为节点的「重要内容清单」（如退婚 / 觉醒金手指 / 离开家族出门历练），全部勾选即完成，**可手动取消**；AI/算法只做辅助建议，详见 `docs/ai-node-completion-feasibility.md` |
| 3 | 与大纲的关系 | **M1 先独立数据表**（`storyNodes`，按 `bookId` 隔离，不依赖大纲）；**M3 再做「大纲节点 ⇄ 小说节点」一键互转** |
| 4 | 细纲是否进正文 | **允许用户选取插入**：在节点窗口细纲框中选中一段（或整段）→ 发送到主窗口正文当前光标处，由用户自己操作、自己补环境描写 |
| 5 | 其他字段 | 新增**预计完成日期**、**写作时长统计**（节点专注计时累计）、**关联伏笔 / 道具 / 人物 / 势力**（伏笔可标记已回收）、标签、关联章节 |

## 2. 数据模型（core `StoryNode`，ProjectData v2 可选字段向后兼容）

```ts
export interface StoryNodeKeyPoint {
  id: ID
  text: string            // 重要内容，如「退婚」
  keywords?: string[]     // 本地关键词检测用词（可空，空时自动切分）
  done: boolean           // 是否已写进正文（手动勾选 / 采纳检测结果）
  doneAt?: number
}

export interface StoryNodeLink {
  id: ID
  kind: 'foreshadow' | 'prop' | 'character' | 'faction' | 'other'
  name: string
  note?: string
  resolved?: boolean      // 伏笔是否已回收
}

export interface StoryNode {
  id: ID
  bookId: ID
  volumeId?: ID           // 留空 = 未分卷
  title: string
  summary: string         // 细纲
  keyPoints: StoryNodeKeyPoint[]   // 重要内容清单 → 决定完成度
  manualDone?: boolean    // 无重要内容时的手动完成标记
  dueDate?: string        // 预计完成日期 YYYY-MM-DD
  chapterId?: ID          // 关联章节（用于关键词检测）
  plannedWords?: number
  writingMs?: number      // 累计写作时长（毫秒）
  links: StoryNodeLink[]
  tags?: string[]
  order: number
  createdAt: number
  updatedAt: number
}
```

**完成度派生（不落库）**：`keyPoints` 非空时按勾选比例计算，全部勾选 = 已完成；清单为空时看 `manualDone`。状态：已完成 / 进行中（有细纲或部分勾选或已计时）/ 未开始。

## 3. M1 已实现

### 3.1 数据与逻辑（core + store）
- `packages/core/src/outline/storyNodes.ts`：`nodeProgress` 完成度派生、`extractKeywords` 关键词切分、`keyPointKeywords`、`detectKeyPointMatches` 本地关键词匹配、`nodeStatus`、`STORY_NODE_LINK_KINDS`。
- `apps/desktop/src/renderer/store.ts`：`storyNodes` 状态与 `bookStoryNodes` 按书过滤；`addStoryNode`（默认当前章节所在卷 / 可 null 未分卷）、`updateStoryNode`、`removeStoryNode`；重点项 `addKeyPoint / updateKeyPoint / removeKeyPoint`；`setStoryNodeCompleted`（有清单时全勾/全取消，无清单改 `manualDone`）；`markKeyPointsDone`（采纳检测）；`addNodeLink / updateNodeLink / removeNodeLink`；`addNodeWritingMs`；序列化、跨窗口同步、删书级联清理。

### 3.2 小说节点独立窗口（`StoryNodesWindow.vue`，`win=storynodes`，无菜单栏）
- 左侧：全书节点进度条与数量统计（已完成 / 进行中 / 未开始 / 重要内容 x/y）、状态筛选（全部 / 未开始 / 进行中 / 已完成）、按卷分组 + 未分卷分组的节点卡片（状态点、标题、细纲摘要、重要内容进度条、预计完成日期、已计时长）。
- 右侧详情：
  - 标题、**分卷归属**（未分卷 / 各卷）、**预计完成日期**、**关联章节**、标签；
  - **完成度**与**重要内容清单**：逐项勾选/取消、文本与检测关键词可改、增删项（删项确认）；「标记完成 / 取消完成」一键操作；
  - **本地关键词检测**（免费辅助）：选择关联章节 → 逐条给出「命中/未命中」与命中关键词 → 「采纳命中项（勾选 n 项）」，**不自动置完成、可手动取消**；
  - **细纲**文本框 + **「选中部分插入正文」/「整段插入正文」**：把选中的文字发送到主窗口正文当前光标处（主进程转发 `editor:insert-text`，主窗口若在书架会先切回编辑页）；
  - **关联伏笔 / 道具 / 人物 / 势力**：增改删、类型切换、伏笔「已回收」勾选、备注；
  - **写作时长统计**：对本节点开始/暂停计时，计时中每 30 秒落一次累计，切换节点/关闭窗口自动结算；
  - 删除节点需二次确认；窗口内 `Delete` 删除选中节点、`Ctrl+Enter` 新建（输入框内不误触）。
- 右侧工作台预览新增「小说节点」卡片：展示全书节点进度与重要内容完成数，点击打开独立窗口。

### 3.3 主界面 UI 调整
- **顶部工具栏精简**：只保留文本编辑相关（一键排版、预设、段间空行、排版设置、查找替换）；云同步、导出、强制锁定、番茄钟、稿费、灵感、敏感词、时光机、各工作台入口全部移入**右侧竖排工具栏**（按「工作台 / 辅助 / 输出」分组，底部为工作台预览开关）。
- **一键排版保留行内富文本格式**：`applyLayoutRich`（core `rich.ts`）按行重排首行缩进与段间空行，加粗 / 斜体 / 下划线 / 颜色 / 字体随文字保留；排版前仍自动快照进时光机。查找替换在富文本章节也改为按文本节点替换，尽量保留格式。

## 4. 明确不做 / 暂不做
- 不用预计字数自动把节点标完成（作者容易写不够或写超）。
- 不让 AI 静默自动勾选完成；所有自动结果必须由用户确认采纳，且可手动取消（详细论证见可行性文档）。

## 5. 后续里程碑

- **M2**：云端 LLM「AI 核对」（BYOK 优先、默认关闭、严格 JSON、证据必须为正文子串、缓存去重；只给建议，用户采纳才勾选）；按节点写（创建并关联章节 / 写字数联动）；编辑页侧栏显示当前节点细纲与完成度。M2 的路线对比与费用决策见 `docs/m2-ai-options-cost.md`（云端 API / 平台代付 / 自部署 LLM / 端侧模型）。**M2 先行项已落地**：BYOK 多厂商动态配置（内置 8 家含混元 + 应用内任意新增自定义 OpenAI 兼容服务，Base URL / 模型列表可拉取与增删、模型下拉选择）+ 「AI 服务与额度」只读查询窗口（DeepSeek / 硅基流动 / Kimi / OpenRouter 可直接查余额，其余显示控制台入口，详见该文档 §7–§9）；AI 核对调用本身待接入。
- **M3**：大纲节点 ⇄ 小说节点一键互转；节点卡片拖拽排序（跨卷二次确认）；跨章节节点核对；导出细纲为 Word；移动端同步展示。
- **M4（可选）**：端侧 embedding 离线兜底；伏笔回收率统计；节点与人物关系图联动。

## 6. 验证
- core 单测 22/22（含 storyNodes 4 项、applyLayoutRich、hasInlineFormat）。
- `vue-tsc` 无报错、electron-vite 构建通过；CDP 隔离副本实测见提交说明与工作记忆。
