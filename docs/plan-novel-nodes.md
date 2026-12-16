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

- **M2**：云端 LLM「AI 核对」（BYOK 优先、默认关闭、严格 JSON、证据必须为正文子串、缓存去重；只给建议，用户采纳才勾选）；按节点写（创建并关联章节 / 写字数联动）；编辑页侧栏显示当前节点细纲与完成度。M2 的路线对比与费用决策见 `docs/m2-ai-options-cost.md`（云端 API / 平台代付 / 自部署 LLM / 端侧模型）。**M2 已落地**：BYOK 多厂商动态配置（内置 8 家含混元 + 应用内任意新增自定义 OpenAI 兼容服务，Base URL / 模型列表可拉取与增删、模型下拉选择）+ 「AI 服务与额度」只读查询窗口（DeepSeek / 硅基流动 / Kimi / OpenRouter 可直接查余额，其余显示控制台入口，详见该文档 §7–§10）；**AI 核对完成度已接入**（`ai:chat` 主进程代理、默认服务、免费模型标注；节点章节多选 ≤60、自动分批 ≤6 章/≤6500 字、证据须原文摘录、跨批 OR 合并、采纳后才勾选；见 §7 与 `docs/ai-features-plan-cost.md`）。
- **M3**：大纲节点 ⇄ 小说节点一键互转；节点卡片拖拽排序（跨卷二次确认）；跨章节节点核对；导出细纲为 Word；移动端同步展示。
- **M4（可选）**：端侧 embedding 离线兜底；伏笔回收率统计；节点与人物关系图联动。

## 6. 验证
- core 单测 22/22（含 storyNodes 4 项、applyLayoutRich、hasInlineFormat）。
- `vue-tsc` 无报错、electron-vite 构建通过；CDP 隔离副本实测见提交说明与工作记忆。


## 7. 第 9 轮更新（2026-12-16）：M2 AI 核对落地 + 章节多选关联 + 编号统一

### 7.1 关联章节改为多选（上限 60）
- `StoryNode.chapterIds?: ID[]`（按全书目录顺序维护，最多 60 章）；旧数据 `chapterId` 在读取时自动迁移为 `chapterIds` 并删除旧字段，落盘不再写 `chapterId`。
- 节点窗口移除单选下拉：显示已选章节 chips（可逐个 × 移除）+ 折叠式章节选择器（按卷分组复选，超 60 章拒绝并还原勾选、弹出中文提示），并显示已选章数与正文约字数；本地关键词检测合并全部关联章节正文。
- 一个节点建议关联 10–20 章；超 60 章请拆分为多个节点。

### 7.2 AI 核对（`outline/nodeEval.ts` + 节点窗口「AI 核对完成度」）
- 打包：`buildNodeEvalBatches` 每批 ≤6 章且 ≤6500 字；空章跳过；单章超长按段落切片（`（片段 i/n）`），超长段落硬切；每段带卷/章标识。用户提出的「12 章 3 情节分批核对再合并总完成度」思路可行，已按此实现（无需预先标注章节↔情节映射，每批核对全部重要内容后 OR 合并）。
- 解析：严格 JSON（兼容围栏与字段别名）；`matched=true` 但证据为空或不是该批正文原文连续子串时强制未命中并标 `invalidEvidence`；漏项按未命中。合并：按重要内容 OR，命中取最高置信度证据批次并记录 `batchIndexes`。
- UI：显示「命中 x / y」、服务商·模型·批次数·约字数·tokens、逐项置信度/命中批次/证据/reason；「采纳 AI 命中项」才勾选（之后可手动取消/勾选）；逐批串行调用 `ai:chat`，任一批失败中止并显示「第 i/n 批失败：…」，重试只重跑整体。

### 7.3 顺带落地（同轮）
- 目录内联重命名（章节/卷：✎ 按钮或双击、Enter/失焦提交、Esc 取消；替代 Electron 不支持的 `window.prompt`）。
- 章节编号统一：`formatChapterTitle(index, style)`，设置「写作设置」可选中文数字（第一章）或阿拉伯数字（第1章），只影响之后新建的卷/章；新建卷自动首章与后续章风格一致（`ProjectData.chapterNumberStyle`，默认 `cn`）。
- AI 能力：全章润色（左右对照、确认后副本 + 时光机）、选区局部润色、取名器 AI 取名可选项；详见 `docs/ai-features-plan-cost.md`。

### 7.4 验证
- core 54/54（新增 `nodeEval` / `chapterNumber` 等）；`vue-tsc` 0 错；`electron-vite build` 通过。
- 隔离目录 + 本地 mock CDP 82/82：60 章上限拒绝第 61 章、8 章 2 批、伪造证据无效、跨批合并、采纳 3/4、落盘多选与完成度、内联改名、编号设置与新建卷/章、整章/选区润色与副本/时光机、AI 取名同数量不重复、免费标注与默认服务切换、Key 不落草稿。

## 8. 第 10 轮修复（2026-12-16）：内联重命名无法改单字 + 新建卷/章命名弹窗

- **重命名 bug**：`bindRenameInput` 是函数 ref，每次重新渲染（每次按键）都会被再次调用并执行 `focus()+select()`，导致每个字输入后又被全选、无法改单字。改为 ref 回调只记录元素，聚焦只在打开重命名时执行一次，并把光标放到末尾（不默认全选）；覆盖章节名、卷名、✎ 按钮与双击两种入口。
- **新建命名弹窗**：`onAddVolume` / `onAddChapter` / 顶部 `+章` 不再直接创建，先弹出统一命名弹窗：只填「卷名 / 章节名」（可留空），系统按 `第N卷 ${卷名}` 或 `formatChapterTitle(序号, 编号风格) + ' ' + 章节名` 自动拼接并实时预览；Enter 创建、Esc/取消 不创建；连续空格归一为单个空格。store `addVolume(suffix?)` / `addChapter(volumeId, suffix?)` 新增可选后缀参数。
- 验证：`vue-tsc` 0 错、构建通过；隔离目录 CDP 17/17（单字插入不重置选区、Enter 提交、Esc 取消、卷/章命名弹窗前缀与预览、留空默认名、顶部 +章、落盘标题与 `chapterNumberStyle`）。

## 9. 第 12 轮（M3 桌面端落地，2026-12-16）：大纲 ⇄ 小说节点互转 + 卡片拖拽排序 + 细纲导出 Word

> M3 清单中的「跨章节节点核对」已在第 9 轮随多章关联与 AI 分批核对落地（§7.2）；「移动端同步展示」属于 Android 端工作，留在后续阶段。本轮完成桌面端其余三项。

### 9.1 大纲节点 ⇄ 小说节点 一键互转
- 数据：`OutlineNode.sourceStoryNodeId?: ID`、`StoryNode.sourceOutlineId?: ID`；同一来源只转换一次（再次点击提示已存在、不重复创建；删除来源或目标后可重新转换）。
- **大纲 → 小说节点**：大纲窗口选中节点 → 详情「转为小说节点」。标题/补充内容分别作为 `StoryNode.title`/`summary`，默认「未分卷」；重要内容不自动臆造，由作者补充。纯函数 `outlineToStoryDraft`（core `outline/storyNodes.ts`）。
- **小说 → 大纲节点**：小说节点窗口详情头部「转为大纲节点」。生成大纲根节点：标题；补充内容 = 细纲 + `【重要内容】`（`[已写]/[未写]`、关键词）+ `【关联设定】`（类型/名称/备注、伏笔回收状态）+ `【节点信息】`（预计完成日期、预计字数）。纯函数 `storyNodeToOutlineDraft`。
- **跨窗口同步**：大纲窗口新建小说节点后，节点窗口在远端广播中**合并**「本地不存在的新节点」（保留节点窗口本地编辑不被旧快照覆盖；`applySerialized`）；节点窗口转出的大纲节点通过广播实时出现在大纲窗口。
- 界面：按钮旁附 `data-role="convert-msg"` 提示（成功绿色/已存在灰色），说明带入内容与后续入口；`convertedToStory()` 控制按钮文案「已转为小说节点 / 转为小说节点」。

### 9.2 节点卡片拖拽排序（跨卷二次确认）
- 左侧卡片按住拖动超过 5px 进入拖拽（window pointermove/pointerup）；同卷内直接重排并落盘 order；目标卡片上/下半部显示插入指示线（`.drop-before/.drop-after`）。
- 拖到其它卷（含「未分卷」）：先弹应用内确认框（节点名、源卷、目标卷、插入位置），取消不改任何数据；确认后 `store.moveStoryNode(dragId, targetId, pos)` 修改 `volumeId`（未分卷则删除该字段）、重排目标卷组与原卷组 order。
- 拖动结束后 350ms 内抑制 click，避免误选中；同卷提示「已调整节点顺序」，跨卷提示「已将节点「X」移动到「Y」」；空卷分组不再显示。筛选状态下也可拖动（重排基于整卷全部节点）。

### 9.3 导出细纲为 Word
- core `format/exporter.ts` 新增 `buildStoryNodesDocx(book, nodes, options?)`：封面（`书名 · 细纲`、作者、导出时间与节点数）→ 按卷分组（含「未分卷」）→ 每节点：标题、元信息（状态/完成度/重要内容数/预计完成/关联章节标题/预计字数）、重要内容清单、细纲（逐行）、关联设定。
- 节点窗口左侧「导出细纲 Word」按钮 → `store.exportStoryOutline()` → 现有 `export:save-docx`（文件名 `${书名}-细纲.docx`，取消保存不报错；无节点时 alert）；成功/失败在窗口顶部提示。

### 9.4 验证
- core 单测 **66/66**（新增 `outlineToStoryDraft`、`storyNodeToOutlineDraft`、`buildStoryNodesDocx` 测试）；`vue-tsc` 0 错；`electron-vite build` 通过。
- 隔离目录 CDP **29/29**：大纲→小说节点转换提示/按钮态/不重复/落盘 sourceOutlineId；节点窗口合并其它窗口新建的节点；小说节点→大纲节点内容整理与落盘；大纲窗口收到广播实时出现新节点（4 行）；同卷拖拽换序落盘；跨卷拖拽弹确认→取消不变→确认后 volumeId 移除、分组与 order 重排；导出 `测试书-细纲.docx`（10,313 字节，解压校验含书名、卷名、节点标题、重要内容、关联章节、伏笔/人物、未分卷）。截图核对：大纲转换提示、节点窗口拖拽前/后、跨卷确认模态、导出成功提示。真实 `apps/desktop/drafts/autosave.json` 未被测试触碰（书为「我的新书 / 新书1」）。

## 10. 第 13 轮（M3 体验修复，2026-12-17）：节点输入被广播重置 + 拖拽拿起动画

### 10.1 输入丢失 / 文本框打不上字（根因与修复）
- **根因**：节点窗口的标题、重要内容、关键词、标签、关联名称/备注都用 `:value` + `@change`。主窗口正文一输入就防抖自动保存并向其它窗口广播；节点窗口 `applySerialized` 会替换 `books` 等引用触发重渲染，Vue 的 `patchDOMProp` 发现输入框 DOM 值（已输入但未 `change`）与绑定值（旧值）不同，于是把输入框重置回旧值 → 表现为「打字被吞 / 内容改不动 / 文本框像没法聚焦输入」。
- **修复**：文本类输入一律实时写 store（`@input`：标题、重要内容文本、关联名称/备注；细纲原本已是 `@input`）；`@change` 只做收尾（trim 与空值兜底：标题空→「未命名节点」、重要内容空→「未命名内容」、关联名称空→「未命名」）。
- **关键词（拆分为数组）与标签**：输入过程中不能边解析边回填（会吞逗号、跳光标），改为组件内草稿 `kwDrafts` / `tagsDraftText` + 失焦/回车提交；切换节点、切换书、窗口 `beforeunload` 与卸载前调用 `commitAllDrafts()` 强制提交，不丢字。
- `store.updateKeyPoint` 的 `text` 改为原样写入（实时输入允许空/半成品），规范化交给组件 change 收尾。
- **同步加固（`store.applySerialized`）**：完全相同的远端广播直接跳过（`lastRemoteRaw`）；节点窗口是节点唯一编辑方，远端快照只追加本地不存在的节点；本地节点 `updatedAt` 领先、或远端仍带着本窗口已删除的节点（`locallyRemovedNodeIds` 墓碑）时自动 `persist(300)` 把本地版本写回，避免被主窗口滞后的旧快照覆盖/复活删除项。
- **验证**：隔离目录 CDP **40/40**（标题/重要内容/关键词/标签/链接名称在主窗口广播后不丢并落盘；关键词半角逗号输入不被吞、失焦回填规范值并落盘 3 项；标签同理；拖拽各项）。IME 组合输入 **5/5**（`Input.imeSetComposition` 组合期间广播不打断、组合期间仍聚焦、上屏成功；标题与细纲均验证）。

### 10.2 卡片拖拽拿起动画
- 拖动超过阈值后，原卡片留在列表原位作为虚线占位（`.sn-card.dragging`），由 `.sn-drag-ghost` 浮层（fixed、`pointer-events:none`）跟随指针；内层 `.sn-drag-ghost-card` 以抓取点为 `transform-origin` 从 `scale(1)` 过渡到 `scale(.86) rotate(1.4deg)` + 大投影（两帧 rAF 后加 `.lifted` 触发过渡）。
- 浮层位置用 `translate3d` 驱动（跟手阶段无过渡）；目标卡片插入指示条改为 3px + 光晕（`.drop-before/.drop-after`）。
- 松手：先做 170ms 落位/回弹过渡（有效同卷目标 → 飞向目标卡片位置并缩回原尺寸；无目标或跨卷 → 回原位），过渡结束再执行 `moveStoryNode` 或弹出跨卷确认；`pointercancel` 与窗口外松手（`setPointerCapture`）回弹且不产生移动。
- 判定延后到落位动画结束，拖拽中不提前改列表；`prefers-reduced-motion` 下禁用过渡并减小缩放。
- **验证**：隔离目录 CDP 覆盖 幽灵出现 / `lifted` / 原卡片占位 / 跟随坐标 / 插入指示 / 落位 `settling` / 消失 / 同卷换序落盘 / 跨卷取消与确认 / 空白回弹 / 原地点击不出现幽灵；截图核对缩小、倾斜与投影效果。

### 10.3 验证汇总
- `npm test`（core）**66/66**；`vue-tsc` 0 错；`electron-vite build` 通过；隔离目录 CDP **40/40** + IME **5/5**。真实 `apps/desktop/drafts/autosave.json` 未被测试数据改写（2 个节点、内容原样）。
