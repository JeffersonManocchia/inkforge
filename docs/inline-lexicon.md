# 写作词组补全（L0 本地词库）实现说明

> 2026-12-19 · 对应 [`docs/inline-ghost-completion-proposal.md`](inline-ghost-completion-proposal.md) §7 第 1 步中的 **L0 本地词库补全**（作者三选一中选了 A+B：先做 L0，再补第 0 步评测）。
> 状态：**已实现 MVP（分支 `feat/inline-lexicon`，未合并）**。L1 短句幽灵文字 / 记忆卡 / 文风卡 / 反馈闭环尚未实现。

## 1. 功能范围

在编辑器打字时，根据**本书**的人物卡、小说节点与已写正文，给当前已输入的词缀提供**本地**补全候选：

- 纯本地：不调用任何 AI、不联网、不发送正文、不消耗 token，不读写 AI 配置。
- 默认关闭：顶部格式栏新增「词组补全」开关；首次开启弹出一次说明（说明本地运行与按键用法），取消不开启。
- 短词组优先：候选为专名（人名 / 别名 / 势力 / 节点关联名 / 节点关键词）与正文里出现 ≥2 次的高频 2–4 字短语、英文词。
- 不猜剧情、不自动写入正文：只有按 `Tab` 或点击候选才把「待补全的剩余文字」写入光标处。

## 2. 词库来源与抽取规则

实现：`packages/core/src/ai/inline.ts`（纯函数）。

| 来源 | 字段 | 权重（越大越优先） |
|---|---|---|
| 人物姓名 | `characters[].name` | 1200 + 正文频率加成（最高 +30） |
| 人物别名 | `characters[].aliases[]` | 1150 + 频率加成 |
| 势力 | `characters[].faction` | 1080 + 频率加成 |
| 节点关联名 | `storyNodes[].links[].name`（伏笔 / 道具 / 人物 / 势力 / 其它） | 1060 + 频率加成 |
| 节点关键词 | `storyNodes[].keyPoints[].keywords[]` | 1040 + 频率加成 |
| 正文中文短语 | 连续汉字 run 的 2–4 字 n-gram，出现 ≥2 次 | `频次 × 8 + 长度 × 2` |
| 正文字母词 | `[A-Za-z][A-Za-z0-9_-]{1,}`，出现 ≥2 次（不区分大小写合并，保留首次形态） | `50 + 频次 × 8 + min(10, 长度)` |

清洗与过滤：

- 专名：去首尾空白、引号、书名号与标点，长度 2–12，仅允许中英文、数字与 `·•-_.`，至少含一个汉字或字母。
- 同名词条取优先级最高的来源（人物 > 别名 > 势力 > 节点关联 > 节点关键词）。
- 正文短语：首字是虚词 / 功能字（的、了、和、就、也、他、这、在、有、不、是…）或尾字是语气助词（的、了、吗、呢、吧、啊…）的 n-gram 不入库。
- 标题含「AI续写」或「润色前原稿」的副本不参与正文统计，避免重复计数。
- 上限：最多扫描 `400,000` 字符正文（按传入章节顺序，超出截断并置 `truncated`）；普通短语按权重最多保留 `20,000` 条；专名不受限。

## 3. 匹配规则

`matchInlineLexicon(textBeforeCaret, lexicon, options)`：

1. 取光标前文本（编辑器取末尾 96 字）→ `extractInlineTail` 取末尾连续片段：汉字最多 8 字，英文 / 数字 / 下划线最多 24 字符，遇到标点、空白或换行即停。
2. 从长到短尝试后缀前缀（如「院子里秦」→「子里秦」→「里秦」→「子秦」→「秦」）：
   - 该前缀存在更长的词条 → 返回候选（最多 5 个），按权重降序、长度降序；
   - **若该后缀本身已是词库词条但没有更长候选 → 立即停止**（例如「生命」是词条时不再回退到「命」提示「命运」）；
   - 否则继续缩短。
3. 单字前缀（含英文单字符）只允许：专名；或正文出现 ≥4 次、非停用首字、且不属于通用功能词的实词（如「微风」「生死」）。
4. 候选带 `prefix / word / insert / source / proper / freq / weight`；`insert` 为需要追加的剩余文字（`word.slice(prefix.length)`）。
5. 词库按首字符分桶懒建索引（`WeakMap` 缓存）。

## 4. 交互与实现位置

| 项 | 实现 |
|---|---|
| 开关 | 编辑器格式栏「词组补全」按钮（`data-action="inline-lexicon-toggle"`），开启后显示「· 开」及状态 `本地词库 N 词`（`data-role="inline-lexicon-status"`） |
| 首次说明 | `data-role="inline-lexicon-help"` 弹窗，写明明细：来源、纯本地不联网不调用 AI、Tab/↑↓/Esc/点击；确认后不再弹 |
| 浮层 | `.lex-pop`（`data-role="inline-lexicon-pop"`）在 `.rich-editor` 内绝对定位，位于光标下方；空间不足自动翻到上方；**不写入 contenteditable DOM**，不污染正文、保存、字数、导出、撤销栈 |
| 候选 | 每项显示「已输入前缀 + 加粗待补全部分」与来源标签（人物 / 别名 / 势力 / 节点关联 / 节点关键词 / 高频词 / 英文词），最多 5 条 |
| 采纳 | `Tab` 采纳当前高亮项；点击候选项采纳（`mousedown.prevent` 保持编辑区焦点）；`↑ / ↓` 切换；采纳走 `execCommand('insertText')` + `onInput()`，正常写入 store 并可撤销 |
| 丢弃 | `Esc`；继续输入任意字符；失焦；切换章节 / 外部 reload；移动光标或出现非折叠选区（`selectionchange` 校验前缀） |
| 输入法 | `compositionstart` 起不显示（`composing` 标志 + 失焦隐藏），`compositionend` 合并进 `onInput()` 后重新计算 |
| 无候选时 Tab | 保持原行为：插入两个全角空格缩进（默认关闭时完全一致） |
| 采纳后 | 该次 `input` 不立刻弹下一个候选，直到继续输入 |
| 状态持久化 | `localStorage`：`inkforge.inlineLexicon.enabled`（'1' / '0'）、`inkforge.inlineLexicon.ack`（是否已确认首次说明）；不写入草稿 `autosave.json`，不加字段到同步协议 |
| AI 额度窗口 | 「AI 写作能力入口」补充一条：词组补全为纯本地功能，不调用模型、不产生费用 |

代码位置：

- `packages/core/src/ai/inline.ts`、`inline.test.ts`；`packages/core/src/index.ts` 导出
- `apps/desktop/src/renderer/components/RichEditor.vue`
- `apps/desktop/src/renderer/styles.css`（`.lex-*`）
- `apps/desktop/src/renderer/components/AiQuotaWindow.vue`（能力卡与页脚说明）

## 5. 词库重建时机与性能

- 重建时机：开启开关时立即构建；切换章节 / `reload()` 后 160ms 防抖；当前书、人物卡、节点变化后 220ms 防抖；关闭开关即清空。输入按键时只做匹配，不重建词库。
- 基准（Node 22，真实草稿正文重复拼接；重复文本的独立 n-gram 种类偏少）：

  | 扫描字数 | 构建耗时 | 词条数 | 单次匹配 |
  |---|---|---|---|
  | 5,000 | 5.9 ms | 664 | 0.65 ms |
  | 50,000 | 34.3 ms | 6,889 | 1.40 ms |
  | 150,000 | 57.0 ms | 6,889 | 1.99 ms |
  | 300,000 | 86.9 ms | 6,889 | 0.88 ms |
  | 400,000 | 129.5 ms | 6,889 | 1.00 ms |

- 真实长书的正文字符种类更多，构建会更慢、词条更多（上限 2 万条短语），但发生在切章 / 开关时的防抖回调，不在每次按键路径上。

## 6. 验证

- `npm run build -w @inkforge/core && npm test -w @inkforge/core`：**96/96 通过**（新增 `inline.test.ts` 12 项：专名清洗、尾片段提取、来源优先级、正文频次过滤 / AI 副本排除 / 截断、单字与双字前缀、不回退拼接、中英文大小写、候选上限等）。
- `npx vue-tsc --noEmit -p apps/desktop/tsconfig.json`：0 错；`npm run build -w @inkforge/desktop` 通过。
- 隔离目录 + CDP 端到端（复制 `apps/desktop/out`、隔离 `INKFORGE_DATA_DIR`、只读复制真实草稿到隔离草稿，绝不动真实草稿）：
  - 主流程 **47/47 通过**：默认关闭 / 首次说明可取消 / 确认开启 / 候选出现且不进入编辑器 DOM / ↑↓ 切换 / Tab 采纳 / Esc 不写入 / 真实鼠标点击候选采纳且不失焦 / 继续输入丢弃 / 关闭后 Tab 恢复缩进 / 已确认再开不弹说明 / 失焦隐藏 / 浮层在编辑区可视范围（翻转到光标上方）/ 草稿保存末尾一致（未混入幽灵文字）。
  - 重启持久化 **4 + 4 + 3 项通过**（通过 `window.close()` 优雅退出以让 Chromium 落盘）：开启状态与状态行重启保留且不弹说明；关闭开关后重启保持关闭；已确认后再次点击开关不弹说明直接启用。
  - 期间真实草稿 `apps/desktop/drafts/autosave.json` 的 SHA-256 前后一致（未改动）；未发起任何 AI 调用。
- 临时测试目录（含隔离副本）已清理，未提交到仓库。

## 7. 已知限制与后续

- 当前章刚写的新词不会立刻进入词库，需切换章节 / 重新打开后（触发重建）才生效；如后续需要，可做空闲增量更新。
- 只扫描前 40 万字符正文；词条过多时只保留权重前 2 万条短语（专名全保留）。
- 匹配仅覆盖基本区汉字（`\u4e00-\u9fff`）与 ASCII 英文词；不处理繁体 / 生僻扩展区与日文假名。
- 英文前缀按已输入后缀追加词条原形剩余部分（如 `gl` + `Glm` → `glm`），大小写不同时可能不是词条原形的大小写；中文场景为主。
- 单字普通词需频次 ≥4 才触发，属于抑制噪音的保守设定；如需更激进/更保守可调 `INLINE_LEXICON_DEFAULTS.singleCharMinFreq`。
- 未实现 L1 短句幽灵文字，也未实现记忆卡 / 文风卡 / 反馈统计；这部分待 B 步评测后再决定。

## 8. 相关文档

- [`docs/inline-ghost-completion-proposal.md`](inline-ghost-completion-proposal.md)：整体方案与作者拍板
- [`docs/inline-ghost-eval-report.md`](inline-ghost-eval-report.md)：第 0 步离线回放实测报告
- [`docs/ai-features-plan-cost.md`](ai-features-plan-cost.md)：AI 能力与费用评估
