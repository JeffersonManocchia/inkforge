<template>
  <div class="sn-window">
    <aside class="sn-side">
      <div class="row" style="margin-bottom: 8px">
        <span class="sec-title" style="margin: 0">小说节点（{{ nodes.length }}）</span>
        <div class="spacer" style="flex: 1"></div>
        <button class="btn primary sm" title="新建节点（Ctrl+Enter）" @click="createNode">+ 新节点</button>
      </div>

      <div class="sn-overview">
        <div class="row">
          <span class="hint">全书节点进度</span>
          <div class="spacer" style="flex: 1"></div>
          <b class="sn-pct">{{ stats.pct }}%</b>
        </div>
        <div class="progress" style="margin: 5px 0"><i :style="{ width: stats.pct + '%' }"></i></div>
        <div class="hint">
          已完成 {{ stats.done }} · 进行中 {{ stats.doing }} · 未开始 {{ stats.todo }}
          <template v-if="stats.kpTotal"> · 重要内容 {{ stats.kpDone }}/{{ stats.kpTotal }}</template>
        </div>
      </div>

      <div class="row sn-export-row">
        <button
          class="btn sm"
          data-action="export-outline-word"
          :disabled="exporting || !nodes.length"
          title="把当前书的全部小说节点细纲按卷分组导出为 Word 文档（含重要内容、细纲与关联设定）"
          @click="doExportOutline"
        >{{ exporting ? '正在导出…' : '导出细纲 Word' }}</button>
        <span class="hint">按卷分组 · 含重要内容与关联设定</span>
      </div>
      <div class="hint sn-drag-hint">按住左侧卡片可拖动排序；跨卷移动会弹出二次确认。</div>

      <div class="sn-filters">
        <button
          v-for="f in filters"
          :key="f.id"
          class="btn sm"
          :class="{ active: filter === f.id }"
          @click="filter = f.id"
        >{{ f.label }}</button>
      </div>

      <div class="sn-list">
        <template v-for="g in groups" :key="g.key">
          <div class="sn-group">{{ g.title }} <span class="hint">· {{ g.nodes.length }}</span></div>
          <div
            v-for="n in g.nodes"
            :key="n.id"
            class="sn-card"
            :class="{
              active: n.id === selectedId,
              done: progressOf(n).completed,
              dragging: dragCard.id === n.id && (dragCard.active || dragCard.settling),
              'drop-before': dragCard.overId === n.id && dragCard.pos === 'before' && (dragCard.active || dragCard.settling),
              'drop-after': dragCard.overId === n.id && dragCard.pos === 'after' && (dragCard.active || dragCard.settling),
            }"
            :data-node-id="n.id"
            @click="onCardClick(n)"
            @pointerdown="onCardPointerDown($event, n)"
          >
            <div class="row">
              <span class="sn-dot" :class="statusOf(n)"></span>
              <b class="sn-card-title">{{ n.title || '未命名节点' }}</b>
              <div class="spacer" style="flex: 1"></div>
              <span class="sn-badge">{{ cardBadge(n) }}</span>
            </div>
            <div class="sn-excerpt">{{ excerpt(n.summary) || '（尚无细纲）' }}</div>
            <div class="sn-card-progress"><i :style="{ width: progressOf(n).pct + '%' }"></i></div>
            <div class="row wrap sn-meta">
              <span class="hint">{{ statusLabel(statusOf(n)) }}</span>
              <span v-if="n.dueDate" class="hint">预计 {{ n.dueDate }}</span>
              <span v-if="n.writingMs" class="hint">已写 {{ fmtMs(n.writingMs) }}</span>
            </div>
          </div>
        </template>
        <div v-if="!nodes.length" class="hint" style="padding: 10px; line-height: 1.8">
          还没有小说节点。点击「+ 新节点」创建细纲，并列出这段剧情需要写到的几个重要内容（如「退婚」「觉醒金手指」）——
          这些内容写进正文并勾选后，节点即视为完成，可随时手动取消。
        </div>
        <div v-else-if="!groups.length" class="hint" style="padding: 10px">当前筛选下没有节点。</div>
      </div>
    </aside>

    <section class="sn-main">
      <template v-if="current">
        <div v-if="notice" class="sn-notice">{{ notice }}</div>

        <div class="row sn-head-row">
          <input
            class="sn-title-input"
            placeholder="节点标题（如：退婚与觉醒）"
            :value="current.title"
            @input="onTitleInput"
            @change="onTitleCommit"
          />
          <button
            class="btn sm"
            data-action="story-to-outline"
            title="把该小说节点的标题、细纲、重要内容与关联设定转为大纲根节点；已转换过的不重复创建"
            @click="convertToOutline"
          >转为大纲节点</button>
          <button class="btn sm danger" @click="confirmRemove">删除节点</button>
        </div>

        <div class="sn-form-grid">
          <div class="field">
            <label>分卷归属</label>
            <select :value="current.volumeId || ''" @change="onVolume">
              <option value="">未分卷</option>
              <option v-for="v in volumes" :key="v.id" :value="v.id">{{ v.title }}</option>
            </select>
          </div>
          <div class="field">
            <label>预计完成日期</label>
            <input type="date" :value="current.dueDate || ''" @change="onDueDate" />
          </div>
          <div class="field">
            <label>标签（逗号分隔）</label>
            <input
              :value="tagsDraft()"
              data-role="node-tags"
              placeholder="高潮，感情线，转折"
              @input="onTagsInput"
              @change="onTagsCommit"
            />
          </div>
        </div>

        <!-- 关联章节（可多选，供本地检测与 AI 分批核对） -->
        <div class="sn-section sn-chapters-sec">
          <div class="row">
            <b>关联章节（可多选）</b>
            <span class="hint">
              已选 {{ linkedChapters.length }} 章 / 最多 {{ MAX_LINKED_CHAPTERS }} 章{{ linkedChapters.length ? ` · 正文约 ${linkedChars} 字` : '' }}
            </span>
            <div class="spacer" style="flex: 1"></div>
            <button class="btn sm" :class="{ active: chapterPickerOpen }" data-action="toggle-chapters" @click="chapterPickerOpen = !chapterPickerOpen">
              {{ chapterPickerOpen ? '收起章节选择' : '选择章节' }}
            </button>
          </div>
          <div class="sn-chapter-chips">
            <span v-for="c in linkedChapters" :key="c.id" class="chip sn-chapter-chip" :title="c.label">
              {{ c.label }}<span class="x" @click="unlinkChapter(c.id)">×</span>
            </span>
            <span v-if="!linkedChapters.length" class="hint">
              还没有关联章节。可以一次关联多章（例如一个节点跨 12 章）：本地关键词检测会合并这些章节；
              AI 核对会自动按「每批 ≤{{ EVAL_MAX_CHAPTERS }} 章 / ≤{{ EVAL_MAX_CHARS }} 字」分批，再按重要内容合并结论。
            </span>
          </div>
          <div v-if="chapterPickerOpen" class="sn-chapter-picker" data-role="chapter-picker">
            <div v-if="!volumes.length" class="hint">本书还没有卷 / 章节。</div>
            <template v-for="v in volumes" :key="v.id">
              <div class="sn-chapter-vol">
                {{ v.title }} <span class="hint">· 已选 {{ countVolumeLinked(v) }} 章</span>
              </div>
              <div class="sn-chapter-opts">
                <label v-for="c in v.chapters" :key="c.id" class="sn-chapter-opt" :class="{ on: isLinked(c.id) }">
                  <input type="checkbox" :checked="isLinked(c.id)" @change="onToggleChapter(c.id, $event)" />
                  <span class="sn-chapter-name">{{ c.title }}</span>
                  <span class="hint">{{ countChineseWords(c.content) }} 字</span>
                </label>
              </div>
            </template>
          </div>
        </div>

        <!-- 完成度 + 重要内容清单 -->
        <div class="sn-section">
          <div class="row">
            <b>完成度</b>
            <span class="hint">
              <template v-if="curProgress.total">
                已写完 {{ curProgress.done }} / {{ curProgress.total }} 个重要内容（{{ curProgress.pct }}%）
              </template>
              <template v-else>
                {{ curProgress.completed ? '已手动标记完成' : '未设重要内容，可手动标记完成' }}
              </template>
            </span>
            <div class="spacer" style="flex: 1"></div>
            <button
              class="btn sm"
              :class="{ primary: !curProgress.completed }"
              @click="toggleCompleted"
            >{{ curProgress.completed ? '取消完成' : '标记完成' }}</button>
          </div>
          <div class="progress" style="margin: 6px 0 10px">
            <i :style="{ width: curProgress.pct + '%' }"></i>
          </div>

          <div class="sn-kp-list">
            <div
              v-for="(kp, idx) in current.keyPoints"
              :key="kp.id"
              class="sn-kp-row"
              :class="{ done: kp.done }"
            >
              <label class="sn-kp-check" :title="kp.done ? '已写进正文' : '尚未写进正文'">
                <input type="checkbox" :checked="kp.done" @change="onToggleKp(kp, $event)" />
                <span>{{ idx + 1 }}</span>
              </label>
              <div class="sn-kp-fields">
                <input
                  class="mini-input sn-kp-text"
                  :value="kp.text"
                  placeholder="重要内容，如：退婚"
                  @input="onKpTextInput(kp, $event)"
                  @change="onKpTextCommit(kp, $event)"
                />
                <input
                  class="mini-input sn-kp-kw"
                  :value="kwDraft(kp)"
                  data-role="kp-keywords"
                  placeholder="检测关键词（逗号分隔，留空自动从内容切分）"
                  @input="onKwInput(kp, $event)"
                  @change="onKwCommit(kp, $event)"
                />
              </div>
              <button class="btn sm" title="删除这项重要内容" @click="confirmRemoveKp(kp)">×</button>
            </div>
            <div v-if="!current.keyPoints.length" class="hint" style="margin-bottom: 6px">
              还没有重要内容。把这段剧情必须写到的事列出来（例如：退婚、觉醒金手指、离开家族出门历练）。
            </div>
          </div>

          <div class="row sn-kp-add">
            <input
              v-model="newKpText"
              class="mini-input"
              style="flex: 1"
              placeholder="添加重要内容，如：退婚（回车添加）"
              @keydown.enter.prevent="addKp"
            />
            <button class="btn sm primary" @click="addKp">+ 添加</button>
          </div>

          <div class="sn-detect">
            <div class="row wrap">
              <button class="btn sm" :disabled="!linkedChapters.length || !current.keyPoints.length" @click="runDetect">
                本地关键词检测（免费，辅助）
              </button>
              <span class="hint">
                合并关联的 {{ linkedChapters.length }} 章做关键词匹配，只给建议、不自动勾选；换说法/代称可能漏检，可手动勾选或取消。
              </span>
            </div>
            <div v-if="detectResults.length" class="sn-detect-result">
              <div v-for="r in detectResults" :key="r.id" class="sn-detect-row">
                <span class="sn-detect-tag" :class="r.matched ? 'hit' : 'miss'">{{ r.matched ? '命中' : '未命中' }}</span>
                <span>{{ kpText(r.id) }}</span>
                <span v-if="r.matched" class="hint">命中关键词：{{ r.hits.join('、') }}</span>
                <span v-else class="hint">关键词：{{ r.keywords.join('、') || '（无可用关键词）' }}</span>
              </div>
              <div class="row" style="margin-top: 6px">
                <button class="btn sm primary" :disabled="!matchedCount" @click="adoptDetect">
                  采纳命中项（勾选 {{ matchedCount }} 项）
                </button>
                <button class="btn sm" @click="detect = null">关闭检测结果</button>
              </div>
            </div>
          </div>

          <!-- AI 核对（多章自动分批；只给建议，证据须为原文摘录） -->
          <div class="sn-detect sn-ai-eval">
            <div class="row wrap">
              <button
                class="btn sm primary"
                data-action="ai-eval"
                :disabled="aiLoading || !current.keyPoints.length || !linkedChapters.length"
                @click="runAiEval"
              >
                {{ aiLoading ? aiProgress : 'AI 核对完成度' }}
              </button>
              <span class="hint">
                {{ linkedChapters.length ? `将把已选的 ${linkedChapters.length} 章自动分成 ${plannedBatchCount} 批（每批 ≤${EVAL_MAX_CHAPTERS} 章 / ≤${EVAL_MAX_CHARS} 字）逐批送默认 AI 核对，再按重要内容合并结论；证据必须为正文原文摘录，采纳后才会勾选。` : '先关联章节后才能使用 AI 核对。请先在「AI 额度」窗口配置服务商并保存 API Key。' }}
              </span>
            </div>
            <div v-if="aiError" class="ai-error" style="margin-top: 8px" data-role="ai-eval-error">{{ aiError }}</div>
            <div v-if="aiEval && aiEval.nodeId === current.id" class="sn-ai-result" data-role="ai-eval-result">
              <div class="row wrap">
                <b>AI 核对结果</b>
                <span class="ai-tag ok">命中 {{ aiMatchedCount }} / {{ aiEval.results.length }}</span>
                <span class="hint">
                  {{ aiEval.providerName }} · {{ aiEval.model }} · {{ aiEval.batchCount }} 批 · 约 {{ aiEval.chars }} 字{{ aiEval.totalTokens ? ` · tokens ${aiEval.totalTokens}` : '' }}
                </span>
                <div class="spacer" style="flex: 1"></div>
                <button class="btn sm primary" data-action="adopt-ai" :disabled="!aiMatchedCount" @click="adoptAiEval">
                  采纳 AI 命中项（勾选 {{ aiMatchedCount }} 项）
                </button>
                <button class="btn sm" @click="aiEval = null">关闭结果</button>
              </div>
              <div v-for="r in aiEval.results" :key="r.keyPointId" class="sn-ai-row" :class="{ hit: r.matched }">
                <span class="sn-detect-tag" :class="r.matched ? 'hit' : 'miss'">{{ r.matched ? '命中' : '未命中' }}</span>
                <div class="sn-ai-body">
                  <div>
                    <b>{{ r.text }}</b>
                    <span class="hint">
                      · 置信度 {{ Math.round(r.confidence * 100) }}%<template v-if="r.matched && r.batchIndexes.length"> · 第 {{ r.batchIndexes.join('、') }} 批</template>
                    </span>
                  </div>
                  <div v-if="r.matched" class="sn-ai-evidence">证据：「{{ r.evidence }}」</div>
                  <div class="hint">
                    {{ r.reason }}<template v-if="r.invalidEvidence">（证据无效，未计入命中）</template>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 细纲 -->
        <div class="sn-section">
          <div class="row">
            <b>细纲</b>
            <span class="hint">写到哪、谁做了什么、冲突与转折</span>
            <div class="spacer" style="flex: 1"></div>
            <button class="btn sm" title="把在细纲中选中的文字发送到主窗口正文光标处" @click="insertSelected">
              选中部分插入正文
            </button>
            <button class="btn sm" title="把整段细纲发送到主窗口正文光标处" @click="insertAll">整段插入正文</button>
          </div>
          <textarea
            ref="summaryEl"
            class="sn-summary"
            placeholder="写清这段剧情的起因、经过、冲突、转折、伏笔……写细了也没关系，可以选中其中一部分插入正文，再补环境描写。"
            :value="current.summary"
            @input="onSummary"
          ></textarea>
          <div class="hint" style="margin-top: 4px">
            细纲 {{ summaryWords }} 字 · 插入由你手动操作：在主窗口编辑页打开本书后，选择文字/整段发送到正文当前光标处
          </div>
        </div>

        <!-- 关联伏笔 / 道具 / 人物 / 势力 -->
        <div class="sn-section">
          <div class="row">
            <b>关联伏笔 / 道具 / 人物 / 势力</b>
            <span class="hint">{{ current.links.length }} 项</span>
          </div>
          <div class="sn-link-list">
            <div v-for="l in current.links" :key="l.id" class="sn-link-row">
              <select class="mini-select" :value="l.kind" @change="onLinkField(l, 'kind', $event)">
                <option v-for="k in LINK_KINDS" :key="k.id" :value="k.id">{{ k.label }}</option>
              </select>
              <input
                class="mini-input"
                style="width: 116px"
                :value="l.name"
                placeholder="名称"
                @input="onLinkField(l, 'name', $event)"
                @change="onLinkFieldCommit(l, 'name', $event)"
              />
              <input
                class="mini-input"
                style="flex: 1; min-width: 100px"
                :value="l.note || ''"
                placeholder="备注（可选）"
                @input="onLinkField(l, 'note', $event)"
                @change="onLinkFieldCommit(l, 'note', $event)"
              />
              <label v-if="l.kind === 'foreshadow'" class="row hint" style="gap: 3px; white-space: nowrap">
                <input type="checkbox" :checked="!!l.resolved" @change="toggleLinkResolved(l, $event)" /> 已回收
              </label>
              <button class="btn sm" title="移除关联" @click="removeLink(l)">×</button>
            </div>
            <div v-if="!current.links.length" class="hint" style="margin-bottom: 4px">还没有关联项。</div>
          </div>
          <div class="row sn-link-add">
            <select v-model="newLink.kind" class="mini-select">
              <option v-for="k in LINK_KINDS" :key="k.id" :value="k.id">{{ k.label }}</option>
            </select>
            <input v-model="newLink.name" class="mini-input" style="width: 136px" placeholder="名称" @keydown.enter.prevent="addLink" />
            <input v-model="newLink.note" class="mini-input" style="flex: 1; min-width: 100px" placeholder="备注（可选）" @keydown.enter.prevent="addLink" />
            <button class="btn sm primary" @click="addLink">+ 关联</button>
          </div>
        </div>

        <!-- 写作时长 -->
        <div class="sn-section">
          <div class="row">
            <b>写作时长统计</b>
            <span class="hint">累计 {{ fmtMs(nodeWritingMs(current)) }}</span>
            <div class="spacer" style="flex: 1"></div>
            <button class="btn sm" :class="{ active: runningFor(current.id), primary: !runningFor(current.id) }" @click="toggleTimer">
              {{ runningFor(current.id) ? '暂停计时' : '开始计时写作' }}
            </button>
          </div>
          <div class="hint" style="margin-top: 4px">
            针对这个节点开始计时，计时期间每 30 秒自动累计到该节点；切换节点或关闭窗口会自动结算。
          </div>
        </div>
      </template>
      <div v-else class="hint" style="padding: 24px">
        左侧选择一个节点查看/编辑，或点击「+ 新节点」开始拆分细纲。
      </div>
    </section>

    <!-- 拖拽跟随浮层：按住卡片拖动时卡片缩小、跟随鼠标，松手后落位/回弹 -->
    <div
      v-if="dragGhostNode && (dragCard.active || dragCard.settling)"
      class="sn-drag-ghost"
      :class="{ settling: dragCard.settling }"
      :style="dragGhostStyle"
      data-role="drag-ghost"
      aria-hidden="true"
    >
      <div class="sn-drag-ghost-card" :class="{ lifted: dragCard.lifted }" :style="dragGhostInnerStyle">
        <div class="row">
          <span class="sn-dot" :class="statusOf(dragGhostNode)"></span>
          <b class="sn-card-title">{{ dragGhostNode.title || '未命名节点' }}</b>
          <div class="spacer" style="flex: 1"></div>
          <span class="sn-badge">{{ cardBadge(dragGhostNode) }}</span>
        </div>
        <div class="sn-excerpt">{{ excerpt(dragGhostNode.summary) || '（尚无细纲）' }}</div>
        <div class="sn-card-progress"><i :style="{ width: progressOf(dragGhostNode).pct + '%' }"></i></div>
        <div class="row wrap sn-meta">
          <span class="hint">{{ statusLabel(statusOf(dragGhostNode)) }}</span>
          <span v-if="dragGhostNode.dueDate" class="hint">预计 {{ dragGhostNode.dueDate }}</span>
          <span v-if="dragGhostNode.writingMs" class="hint">已写 {{ fmtMs(dragGhostNode.writingMs) }}</span>
        </div>
      </div>
    </div>

    <div v-if="pendingMove" class="modal-mask sn-move-mask" @click.self="pendingMove = null">
      <div class="modal sn-move-confirm" data-role="move-confirm">
        <div class="sec-title" style="margin-top: 0">跨卷移动确认</div>
        <div class="hint sn-move-text">
          将节点「{{ pendingMove.title }}」从「{{ pendingMove.from }}」移动到「{{ pendingMove.to }}」{{
            pendingMove.pos === 'before' ? '中目标节点之前' : '中目标节点之后'
          }}。<br />
          该节点的分卷归属会一起变更，之后可随时再改回。
        </div>
        <div class="row" style="justify-content: flex-end; gap: 8px; margin-top: 14px">
          <button class="btn sm" data-action="move-cancel" @click="pendingMove = null">取消</button>
          <button class="btn sm primary" data-action="move-confirm" @click="confirmMove">确认移动</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue'
import {
  NODE_EVAL_MAX_CHAPTERS,
  NODE_EVAL_MAX_CHARS,
  NODE_EVAL_MAX_LISTED_CHAPTERS,
  STORY_NODE_LINK_KINDS,
  buildNodeEvalBatches,
  buildNodeEvalMessages,
  countChineseWords,
  detectKeyPointMatches,
  mergeNodeEvalResults,
  nodeProgress,
  nodeStatus,
  parseNodeEvalResponse,
  type KeyPointEvalResult,
  type KeyPointMatch,
  type NodeEvalBatchOutcome,
  type StoryNode,
  type StoryNodeKeyPoint,
  type StoryNodeLink,
  type StoryNodeLinkKind,
} from '@inkforge/core'
import { useStore } from '../store'

const store = useStore()
const LINK_KINDS = STORY_NODE_LINK_KINDS
const filters: Array<{ id: 'all' | 'todo' | 'doing' | 'done'; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'todo', label: '未开始' },
  { id: 'doing', label: '进行中' },
  { id: 'done', label: '已完成' },
]

const selectedId = ref('')
const filter = ref<'all' | 'todo' | 'doing' | 'done'>('all')
const newKpText = ref('')
const newLink = reactive<{ kind: StoryNodeLinkKind; name: string; note: string }>({
  kind: 'foreshadow',
  name: '',
  note: '',
})
const detect = ref<{ nodeId: string; results: KeyPointMatch[] } | null>(null)
const EVAL_MAX_CHAPTERS = NODE_EVAL_MAX_CHAPTERS
const EVAL_MAX_CHARS = NODE_EVAL_MAX_CHARS
const MAX_LINKED_CHAPTERS = NODE_EVAL_MAX_LISTED_CHAPTERS
const chapterPickerOpen = ref(false)

// ---- AI 分批核对 ----
interface AiEvalView {
  nodeId: string
  results: KeyPointEvalResult[]
  batchCount: number
  chars: number
  providerName: string
  model: string
  totalTokens: number
  at: number
}
const aiLoading = ref(false)
const aiProgress = ref('')
const aiError = ref('')
const aiEval = ref<AiEvalView | null>(null)

const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
const summaryEl = ref<HTMLTextAreaElement | null>(null)

// ---- 写作计时 ----
const timer = reactive({ nodeId: '', startedAt: 0 })
const nowTick = ref(Date.now())
let tickInt: ReturnType<typeof setInterval> | undefined

const nodes = computed(() => store.bookStoryNodes)
const current = computed(() => nodes.value.find((n) => n.id === selectedId.value) ?? null)
const volumes = computed(() => store.currentBook?.volumes ?? [])
interface LinkedChapter {
  id: string
  title: string
  label: string
  volumeId: string
  volumeTitle: string
  content: string
  words: number
}
/** 当前节点关联的章节（按全书目录顺序；旧数据 chapterId 兼容由 store 迁移）。 */
const linkedChapters = computed<LinkedChapter[]>(() => {
  const n = current.value
  const ids = new Set(n?.chapterIds ?? [])
  if (!ids.size) return []
  const out: LinkedChapter[] = []
  for (const v of volumes.value) {
    for (const c of v.chapters) {
      if (!ids.has(c.id)) continue
      out.push({
        id: c.id,
        title: c.title,
        label: `${v.title} / ${c.title}`,
        volumeId: v.id,
        volumeTitle: v.title,
        content: c.content || '',
        words: countChineseWords(c.content || ''),
      })
    }
  }
  return out
})
const linkedChars = computed(() => linkedChapters.value.reduce((n, c) => n + c.content.length, 0))
const plannedBatchCount = computed(() => {
  const chapters = linkedChapters.value.map((c) => ({
    id: c.id,
    title: c.title,
    volumeTitle: c.volumeTitle,
    content: c.content,
  }))
  return buildNodeEvalBatches(chapters).length
})
const aiMatchedIds = computed(() => {
  const r = aiEval.value
  if (!r || !current.value || r.nodeId !== current.value.id) return []
  return r.results.filter((x) => x.matched).map((x) => x.keyPointId)
})
const aiMatchedCount = computed(() => aiMatchedIds.value.length)

function statusOf(n: StoryNode) {
  return nodeStatus(n)
}
function progressOf(n: StoryNode) {
  return nodeProgress(n)
}
function statusLabel(s: 'todo' | 'doing' | 'done') {
  return s === 'done' ? '已完成' : s === 'doing' ? '进行中' : '未开始'
}
function cardBadge(n: StoryNode) {
  const p = progressOf(n)
  if (p.total) return `${p.done}/${p.total}`
  return p.completed ? '完成' : '—'
}
function excerpt(text: string, len = 46) {
  const t = (text || '').replace(/\s+/g, ' ').trim()
  return t.length > len ? t.slice(0, len) + '…' : t
}
function fmtMs(ms: number) {
  const totalMin = Math.floor((ms || 0) / 60000)
  if (totalMin <= 0) return `${Math.floor((ms || 0) / 1000)} 秒`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`
}
function say(msg: string) {
  notice.value = msg
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 6000)
}

function sortedList(list: StoryNode[]): StoryNode[] {
  const order = new Map<string, number>()
  volumes.value.forEach((v, i) => order.set(v.id, i))
  return [...list].sort((a, b) => {
    const av = a.volumeId && order.has(a.volumeId) ? order.get(a.volumeId)! : 999
    const bv = b.volumeId && order.has(b.volumeId) ? order.get(b.volumeId)! : 999
    return av - bv || a.order - b.order || a.createdAt - b.createdAt
  })
}

const groups = computed(() => {
  const list = nodes.value.filter((n) => filter.value === 'all' || statusOf(n) === filter.value)
  const out: Array<{ key: string; title: string; nodes: StoryNode[] }> = []
  for (const v of volumes.value) {
    const arr = list
      .filter((n) => n.volumeId === v.id)
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    if (arr.length) out.push({ key: v.id, title: v.title, nodes: arr })
  }
  const unassigned = list
    .filter((n) => !n.volumeId || !volumes.value.some((v) => v.id === n.volumeId))
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
  if (unassigned.length) out.push({ key: '__none', title: '未分卷', nodes: unassigned })
  return out
})

const stats = computed(() => {
  let done = 0
  let doing = 0
  let todo = 0
  let kpDone = 0
  let kpTotal = 0
  for (const n of nodes.value) {
    const s = statusOf(n)
    if (s === 'done') done++
    else if (s === 'doing') doing++
    else todo++
    const p = progressOf(n)
    kpDone += p.done
    kpTotal += p.total
  }
  const total = nodes.value.length
  return {
    total,
    done,
    doing,
    todo,
    kpDone,
    kpTotal,
    pct: total ? Math.round((done / total) * 100) : 0,
  }
})

const curProgress = computed(() => (current.value ? progressOf(current.value) : { total: 0, done: 0, pct: 0, completed: false }))
const summaryWords = computed(() => countChineseWords(current.value?.summary || ''))

const detectResults = computed(() =>
  detect.value && current.value && detect.value.nodeId === current.value.id ? detect.value.results : []
)
const matchedCount = computed(() => detectResults.value.filter((r) => r.matched).length)
function kpText(id: string) {
  return current.value?.keyPoints.find((k) => k.id === id)?.text || ''
}

// ---- 节点 CRUD ----
function createNode() {
  const n = store.addStoryNode()
  if (!n) {
    window.alert('请先打开一本书。')
    return
  }
  filter.value = 'all'
  selectedId.value = n.id
  detect.value = null
  say('已新建节点（默认归入当前章节所在卷，可改为未分卷或其它卷）')
}

function confirmRemove() {
  const n = current.value
  if (!n) return
  if (!window.confirm(`确定删除小说节点「${n.title || '未命名节点'}」吗？\n细纲、重要内容清单与关联项都会删除，此操作不可撤销。`)) return
  store.removeStoryNode(n.id)
}

// 文本类输入统一「实时写入 store」：主窗口保存广播回来会触发重渲染，
// 若等 @change 才写，Vue 会用旧值覆盖输入框里尚未提交的文字（表现为打不上字/内容被弹回）。
function onTitleInput(e: Event) {
  const n = current.value
  if (!n) return
  store.updateStoryNode(n.id, { title: (e.target as HTMLInputElement).value })
}
function onTitleCommit(e: Event) {
  const n = current.value
  if (!n) return
  const el = e.target as HTMLInputElement
  const v = el.value.trim() || '未命名节点'
  if (v !== n.title) store.updateStoryNode(n.id, { title: v })
  el.value = v
}
function onVolume(e: Event) {
  const n = current.value
  if (!n) return
  const v = (e.target as HTMLSelectElement).value
  store.updateStoryNode(n.id, { volumeId: v || undefined })
}
function onDueDate(e: Event) {
  const n = current.value
  if (!n) return
  store.updateStoryNode(n.id, { dueDate: (e.target as HTMLInputElement).value || undefined })
}
function isLinked(chapterId: string): boolean {
  return !!current.value?.chapterIds?.includes(chapterId)
}
function countVolumeLinked(v: { chapters: Array<{ id: string }> }): number {
  const ids = current.value?.chapterIds ?? []
  return v.chapters.filter((c) => ids.includes(c.id)).length
}
function resetAiEval() {
  aiEval.value = null
  aiError.value = ''
}
function setChapterIds(ids: string[]) {
  const n = current.value
  if (!n) return
  store.updateStoryNode(n.id, { chapterIds: ids })
  detect.value = null
  resetAiEval()
}
function onToggleChapter(chapterId: string, e: Event) {
  const n = current.value
  if (!n) return
  const checked = (e.target as HTMLInputElement).checked
  const cur = new Set(n.chapterIds ?? [])
  if (checked) {
    if (cur.has(chapterId)) return
    if (cur.size >= MAX_LINKED_CHAPTERS) {
      ;(e.target as HTMLInputElement).checked = false
      window.alert(`一个节点最多关联 ${MAX_LINKED_CHAPTERS} 章。请先取消一些不相关的章节，再关联新章节。`)
      return
    }
    cur.add(chapterId)
  } else {
    cur.delete(chapterId)
  }
  // 保持全书目录顺序，便于展示与分批
  const ordered: string[] = []
  for (const v of volumes.value) for (const c of v.chapters) if (cur.has(c.id)) ordered.push(c.id)
  for (const id of cur) if (!ordered.includes(id)) ordered.push(id)
  setChapterIds(ordered)
}
function unlinkChapter(chapterId: string) {
  const n = current.value
  if (!n) return
  setChapterIds((n.chapterIds ?? []).filter((id) => id !== chapterId))
}
// 关键词 / 标签需要按分隔符拆成数组，输入过程中不能一边解析一边回填（会吞掉逗号、跳光标），
// 因此用本地草稿承接输入，失焦/回车时提交；切换节点、关闭窗口前也强制提交。
const kwDrafts = reactive<Record<string, string>>({})
const tagsDraftText = ref<string | null>(null)

function kwDraft(kp: StoryNodeKeyPoint): string {
  return kp.id in kwDrafts ? kwDrafts[kp.id] : (kp.keywords || []).join('，')
}
function onKwInput(kp: StoryNodeKeyPoint, e: Event) {
  kwDrafts[kp.id] = (e.target as HTMLInputElement).value
}
function commitKw(nodeId: string, kpId: string, raw: string) {
  const keywords = raw
    .split(/[,，、;；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  store.updateKeyPoint(nodeId, kpId, { keywords })
  detect.value = null
  resetAiEval()
}
function onKwCommit(kp: StoryNodeKeyPoint, e: Event) {
  const n = current.value
  if (!n) return
  const raw = kwDrafts[kp.id] ?? (e.target as HTMLInputElement).value
  delete kwDrafts[kp.id]
  commitKw(n.id, kp.id, raw)
}
function tagsDraft(): string {
  return tagsDraftText.value ?? (current.value?.tags || []).join('，')
}
function onTagsInput(e: Event) {
  tagsDraftText.value = (e.target as HTMLInputElement).value
}
function commitTags(nodeId: string, raw: string) {
  const tags = raw
    .split(/[,，、;；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  store.updateStoryNode(nodeId, { tags })
}
function onTagsCommit(e: Event) {
  const n = current.value
  if (!n) return
  const raw = tagsDraftText.value ?? (e.target as HTMLInputElement).value
  tagsDraftText.value = null
  commitTags(n.id, raw)
}
/** 强制提交所有未失焦的草稿（切换节点 / 关闭窗口前），避免丢字。 */
function commitAllDrafts(nodeId?: string) {
  for (const [kpId, raw] of Object.entries(kwDrafts)) {
    for (const node of nodes.value) {
      if (node.keyPoints.some((k) => k.id === kpId)) {
        commitKw(node.id, kpId, raw)
        break
      }
    }
    delete kwDrafts[kpId]
  }
  if (tagsDraftText.value !== null) {
    const id = nodeId || current.value?.id
    if (id) commitTags(id, tagsDraftText.value)
    tagsDraftText.value = null
  }
}
function clearDrafts() {
  for (const key of Object.keys(kwDrafts)) delete kwDrafts[key]
  tagsDraftText.value = null
}

// ---- 重要内容清单 ----
function addKp() {
  const n = current.value
  if (!n) return
  const t = newKpText.value.trim()
  if (!t) return
  store.addKeyPoint(n.id, t)
  newKpText.value = ''
  detect.value = null
  resetAiEval()
}
function confirmRemoveKp(kp: StoryNodeKeyPoint) {
  const n = current.value
  if (!n) return
  if (!window.confirm(`删除重要内容「${kp.text}」？`)) return
  store.removeKeyPoint(n.id, kp.id)
  detect.value = null
  resetAiEval()
}
function onToggleKp(kp: StoryNodeKeyPoint, e: Event) {
  const n = current.value
  if (!n) return
  store.updateKeyPoint(n.id, kp.id, { done: (e.target as HTMLInputElement).checked })
}
function onKpTextInput(kp: StoryNodeKeyPoint, e: Event) {
  const n = current.value
  if (!n) return
  // 实时写入（允许输入中途的临时空值），失焦时再由 onKpTextCommit 规范化
  store.updateKeyPoint(n.id, kp.id, { text: (e.target as HTMLInputElement).value })
  detect.value = null
  resetAiEval()
}
function onKpTextCommit(kp: StoryNodeKeyPoint, e: Event) {
  const n = current.value
  if (!n) return
  const el = e.target as HTMLInputElement
  const v = el.value.trim() || '未命名内容'
  if (v !== kp.text) store.updateKeyPoint(n.id, kp.id, { text: v })
  el.value = v
  detect.value = null
  resetAiEval()
}
function toggleCompleted() {
  const n = current.value
  if (!n) return
  const p = curProgress.value
  store.setStoryNodeCompleted(n.id, !p.completed)
  say(p.completed ? '已取消完成标记，节点回到进行中/未开始' : '节点已标记完成')
}

// ---- 本地关键词检测（合并所有关联章节） ----
function runDetect() {
  const n = current.value
  if (!n) return
  const chapters = linkedChapters.value
  if (!chapters.length) {
    window.alert('请先展开「选择章节」，勾选要检测的章节（可多选）。')
    return
  }
  if (!n.keyPoints.length) {
    window.alert('请先添加重要内容。')
    return
  }
  const text = chapters.map((c) => c.content).join('\n')
  if (!text.trim()) {
    window.alert('关联章节都还没有正文，无法检测。')
    return
  }
  detect.value = { nodeId: n.id, results: detectKeyPointMatches(text, n.keyPoints) }
}
function adoptDetect() {
  const n = current.value
  if (!n) return
  const ids = detectResults.value.filter((r) => r.matched).map((r) => r.id)
  if (!ids.length) return
  store.markKeyPointsDone(n.id, ids)
  detect.value = null
  say(`已勾选 ${ids.length} 项命中内容；未命中的可手动勾选，已勾选的也可随时手动取消。`)
}

// ---- AI 核对：多章自动分批 → 逐批调用 → 按重要内容 OR 合并 ----
async function runAiEval() {
  const n = current.value
  if (!n || aiLoading.value) return
  if (!n.keyPoints.length) {
    window.alert('请先添加重要内容（AI 才能逐项核对）。')
    return
  }
  const chapters = linkedChapters.value
  if (!chapters.length) {
    window.alert('请先关联至少一个章节（可多选）。')
    return
  }
  if (!chapters.some((c) => c.content.trim())) {
    window.alert('关联的章节都还没有正文，无法核对。')
    return
  }
  const batches = buildNodeEvalBatches(
    chapters.map((c) => ({ id: c.id, title: c.title, volumeTitle: c.volumeTitle, content: c.content }))
  )
  if (!batches.length) {
    window.alert('没有可核对的正文。')
    return
  }
  aiLoading.value = true
  aiError.value = ''
  aiEval.value = null
  const outcomes: NodeEvalBatchOutcome[] = []
  let providerName = ''
  let model = ''
  let totalTokens = 0
  let totalChars = 0
  try {
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i]
      aiProgress.value = `正在核对第 ${i + 1}/${batches.length} 批…`
      const msgs = buildNodeEvalMessages(n, batch, batches.length)
      const res = await window.inkforge?.aiChat({
        messages: msgs.map((m) => ({ role: m.role, content: m.content })),
        temperature: 0.1,
        maxTokens: 1024,
      })
      if (!res || !res.ok) {
        aiError.value = `第 ${i + 1}/${batches.length} 批核对失败：${res?.error || '未获取到 AI 返回'}`
        return
      }
      if (res.providerName) providerName = res.providerName
      if (res.model) model = res.model
      totalTokens += res.usage?.totalTokens || 0
      let parsed
      try {
        parsed = parseNodeEvalResponse(res.content || '', n.keyPoints, batch.sourceText)
      } catch (err) {
        aiError.value = `第 ${i + 1}/${batches.length} 批返回无法解析：${err instanceof Error ? err.message : String(err)}`
        return
      }
      outcomes.push({ batchIndex: batch.index, results: parsed })
      totalChars += batch.chars
    }
    const merged = mergeNodeEvalResults(n.keyPoints, outcomes)
    aiEval.value = {
      nodeId: n.id,
      results: merged,
      batchCount: batches.length,
      chars: totalChars,
      providerName,
      model,
      totalTokens,
      at: Date.now(),
    }
    const hit = merged.filter((r) => r.matched).length
    say(`AI 核对完成：命中 ${hit}/${merged.length} 项（共 ${batches.length} 批）；请核对证据后点「采纳 AI 命中项」才会勾选`)
  } catch (err) {
    aiError.value = err instanceof Error ? err.message : String(err)
  } finally {
    aiLoading.value = false
    aiProgress.value = ''
  }
}
function adoptAiEval() {
  const n = current.value
  const ids = aiMatchedIds.value
  if (!n || !ids.length) return
  store.markKeyPointsDone(n.id, ids)
  aiEval.value = null
  say(`已勾选 ${ids.length} 项 AI 命中的重点内容；未命中项可手动勾选，已勾选的可随时取消。`)
}

// ---- 细纲与插入正文 ----
function onSummary(e: Event) {
  const n = current.value
  if (!n) return
  store.updateStoryNode(n.id, { summary: (e.target as HTMLTextAreaElement).value })
}
function insertSelected() {
  const el = summaryEl.value
  const n = current.value
  if (!el || !n) return
  const s = el.selectionStart ?? 0
  const e = el.selectionEnd ?? 0
  const text = s < e ? (n.summary || '').slice(s, e).trim() : ''
  if (!text) {
    window.alert('请先在细纲文本框中用鼠标选中要插入正文的文字。')
    return
  }
  sendInsert(text)
}
function insertAll() {
  const n = current.value
  if (!n) return
  const text = (n.summary || '').trim()
  if (!text) {
    window.alert('细纲还是空的，请先写细纲。')
    return
  }
  sendInsert(text)
}
function sendInsert(text: string) {
  if (!window.inkforge?.insertIntoMainEditor) {
    window.alert('当前环境不支持发送到主窗口。')
    return
  }
  window.inkforge.insertIntoMainEditor(text)
  say(`已发送 ${text.length} 字到主窗口正文当前光标处；如主窗口不在编辑页，会先自动切到编辑页。`)
}

// ---- 关联伏笔/道具等 ----
function addLink() {
  const n = current.value
  if (!n) return
  if (!newLink.name.trim()) {
    window.alert('请填写伏笔/道具/人物等的名称。')
    return
  }
  store.addNodeLink(n.id, newLink.kind, newLink.name, newLink.note)
  newLink.name = ''
  newLink.note = ''
}
function onLinkField(l: StoryNodeLink, field: 'kind' | 'name' | 'note', e: Event) {
  const n = current.value
  if (!n) return
  const v = (e.target as HTMLInputElement | HTMLSelectElement).value
  if (field === 'kind') store.updateNodeLink(n.id, l.id, { kind: v as StoryNodeLinkKind })
  else if (field === 'name') store.updateNodeLink(n.id, l.id, { name: v })
  else store.updateNodeLink(n.id, l.id, { note: v })
}
function onLinkFieldCommit(l: StoryNodeLink, field: 'name' | 'note', e: Event) {
  const n = current.value
  if (!n) return
  const el = e.target as HTMLInputElement
  if (field === 'name') {
    const v = el.value.trim() || '未命名'
    if (v !== l.name) store.updateNodeLink(n.id, l.id, { name: v })
    el.value = v
  } else if (el.value !== (l.note || '')) {
    store.updateNodeLink(n.id, l.id, { note: el.value })
  }
}
function toggleLinkResolved(l: StoryNodeLink, e: Event) {
  const n = current.value
  if (!n) return
  store.updateNodeLink(n.id, l.id, { resolved: (e.target as HTMLInputElement).checked })
}
function removeLink(l: StoryNodeLink) {
  const n = current.value
  if (!n) return
  store.removeNodeLink(n.id, l.id)
}

// ---- 写作计时 ----
function runningFor(id: string) {
  return timer.nodeId === id && timer.startedAt > 0
}
function nodeWritingMs(n: StoryNode) {
  return (n.writingMs || 0) + (runningFor(n.id) ? Math.max(0, nowTick.value - timer.startedAt) : 0)
}
function flushTimer() {
  if (timer.nodeId && timer.startedAt) {
    const ms = Date.now() - timer.startedAt
    if (ms >= 1000) store.addNodeWritingMs(timer.nodeId, ms)
  }
  timer.nodeId = ''
  timer.startedAt = 0
}
function toggleTimer() {
  const n = current.value
  if (!n) return
  if (runningFor(n.id)) {
    flushTimer()
    say('已暂停计时并累计到当前节点')
    return
  }
  flushTimer()
  timer.nodeId = n.id
  timer.startedAt = Date.now()
  nowTick.value = Date.now()
  say('开始为此节点计时写作')
}

// ---- 导出细纲为 Word ----
const exporting = ref(false)
async function doExportOutline() {
  if (exporting.value) return
  if (!nodes.value.length) {
    window.alert('还没有小说节点，无法导出细纲。')
    return
  }
  exporting.value = true
  try {
    const r = await store.exportStoryOutline()
    if (r.ok) say(`已导出细纲 Word：${r.path || ''}`)
    else if (!r.canceled) window.alert(`导出细纲失败：${r.error || '未知错误'}`)
  } finally {
    exporting.value = false
  }
}

// ---- 小说节点 → 大纲节点（一键互转） ----
function convertToOutline() {
  const n = current.value
  if (!n) return
  const r = store.convertStoryNodeToOutline(n.id)
  if (r.ok) {
    say(
      `已转为大纲节点「${r.outline?.title || n.title}」（标题、细纲、重要内容与关联设定已带入），可在「大纲」窗口查看编辑。`
    )
  } else if (r.existed) {
    say(`已存在由该节点生成的大纲节点「${r.outline?.title || ''}」，未重复创建。`)
  } else {
    say(r.error || '转换失败')
  }
}

// ---- 节点卡片拖拽排序（拿起浮层动画；同卷直接重排，跨卷二次确认） ----
interface PendingMove {
  dragId: string
  targetId: string
  pos: 'before' | 'after'
  title: string
  from: string
  to: string
}
const pendingMove = ref<PendingMove | null>(null)
interface DragState {
  id: string
  /** 已超过拖动阈值，进入拖拽（浮层跟随指针） */
  active: boolean
  /** 松手后的落位 / 回弹动画中 */
  settling: boolean
  pointerId: number
  startX: number
  startY: number
  curX: number
  curY: number
  /** 按下时指针相对卡片左上角的偏移（浮层跟手用） */
  grabX: number
  grabY: number
  originLeft: number
  originTop: number
  width: number
  height: number
  /** 抬起态（缩小 + 倾斜 + 阴影），下一帧加上以触发过渡 */
  lifted: boolean
  overId: string
  pos: 'before' | 'after'
  settleLeft: number
  settleTop: number
}
function emptyDragState(): DragState {
  return {
    id: '',
    active: false,
    settling: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    curX: 0,
    curY: 0,
    grabX: 0,
    grabY: 0,
    originLeft: 0,
    originTop: 0,
    width: 0,
    height: 0,
    lifted: false,
    overId: '',
    pos: 'before',
    settleLeft: 0,
    settleTop: 0,
  }
}
const dragCard = reactive<DragState>(emptyDragState())
const DRAG_THRESHOLD = 5
/** 松手后落位/回弹动画时长（须与 styles.css 中 .sn-drag-ghost 的 transition 一致） */
const SETTLE_MS = 170
let suppressCardClickUntil = 0
let settleTimer: ReturnType<typeof setTimeout> | undefined

const dragGhostNode = computed(() => (dragCard.id ? nodes.value.find((n) => n.id === dragCard.id) ?? null : null))
/** 浮层外框：fixed 定位，位置用 transform 驱动（跟手阶段无过渡，落位阶段由 CSS 过渡） */
const dragGhostStyle = computed(() => {
  const left = dragCard.settling ? dragCard.settleLeft : dragCard.curX - dragCard.grabX
  const top = dragCard.settling ? dragCard.settleTop : dragCard.curY - dragCard.grabY
  return {
    width: `${dragCard.width}px`,
    height: `${dragCard.height}px`,
    transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`,
  }
})
/** 内层卡片以抓取点为原点缩放，指下位置保持不动，更像真的把卡片拿起来 */
const dragGhostInnerStyle = computed(() => ({
  transformOrigin: `${Math.round(dragCard.grabX)}px ${Math.round(dragCard.grabY)}px`,
}))

function resetDragState() {
  if (settleTimer) {
    clearTimeout(settleTimer)
    settleTimer = undefined
  }
  Object.assign(dragCard, emptyDragState())
  document.body.classList.remove('sn-dragging')
}

function onCardClick(n: StoryNode) {
  if (Date.now() < suppressCardClickUntil) return
  selectedId.value = n.id
}
function onCardPointerDown(e: PointerEvent, n: StoryNode) {
  if (e.button !== 0) return
  if (dragCard.settling) return
  const card = e.currentTarget as HTMLElement
  const rect = card.getBoundingClientRect()
  Object.assign(dragCard, emptyDragState(), {
    id: n.id,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    curX: e.clientX,
    curY: e.clientY,
    grabX: e.clientX - rect.left,
    grabY: e.clientY - rect.top,
    originLeft: rect.left,
    originTop: rect.top,
    width: rect.width,
    height: rect.height,
  })
  // 指针捕获：拖出窗口外松手也能收到 pointerup，避免拖拽状态残留
  try {
    card.setPointerCapture(e.pointerId)
  } catch {
    /* 个别环境不支持捕获时退回全局监听 */
  }
}
function findCardAt(x: number, y: number): { id: string; rect: DOMRect } | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null
  const card = el?.closest?.('.sn-card') as HTMLElement | null
  if (!card) return null
  const id = card.getAttribute('data-node-id') || ''
  if (!id) return null
  return { id, rect: card.getBoundingClientRect() }
}
function cardRectById(id: string): DOMRect | null {
  const el = document.querySelector<HTMLElement>(`.sn-card[data-node-id="${id}"]`)
  return el ? el.getBoundingClientRect() : null
}
function onCardPointerMove(e: PointerEvent) {
  if (!dragCard.id || dragCard.settling) return
  if (dragCard.pointerId >= 0 && e.pointerId !== dragCard.pointerId) return
  dragCard.curX = e.clientX
  dragCard.curY = e.clientY
  if (!dragCard.active) {
    if (Math.hypot(e.clientX - dragCard.startX, e.clientY - dragCard.startY) < DRAG_THRESHOLD) return
    dragCard.active = true
    suppressCardClickUntil = Number.MAX_SAFE_INTEGER
    document.body.classList.add('sn-dragging')
    // 两帧后再加抬起态，确保过渡从原尺寸开始（直接加上不会触发 CSS 过渡）
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (dragCard.active) dragCard.lifted = true
      })
    })
  }
  const hit = findCardAt(e.clientX, e.clientY)
  if (!hit || hit.id === dragCard.id) {
    dragCard.overId = ''
    return
  }
  dragCard.overId = hit.id
  dragCard.pos = e.clientY < hit.rect.top + hit.rect.height / 2 ? 'before' : 'after'
}
function volTitleOf(n: StoryNode): string {
  return volumes.value.find((v) => v.id === n.volumeId)?.title || '未分卷'
}
function onCardPointerUp(e?: PointerEvent) {
  if (!dragCard.id || dragCard.settling) return
  if (e && dragCard.pointerId >= 0 && e.pointerId !== dragCard.pointerId) return
  if (e && e.type === 'pointercancel') {
    if (dragCard.active) suppressCardClickUntil = Date.now() + 350
    resetDragState()
    return
  }
  const wasActive = dragCard.active
  const dragId = dragCard.id
  const overId = dragCard.overId
  const pos = dragCard.pos
  if (!wasActive) {
    resetDragState()
    return
  }
  document.body.classList.remove('sn-dragging')
  suppressCardClickUntil = Date.now() + 350
  const drag = nodes.value.find((n) => n.id === dragId)
  const target = overId ? nodes.value.find((n) => n.id === overId) : null
  const valid = !!drag && !!target && overId !== dragId
  const volKey = (n: StoryNode) => (n.volumeId && volumes.value.some((v) => v.id === n.volumeId) ? n.volumeId : '')
  const crossVol = valid && drag && target ? volKey(drag) !== volKey(target) : false
  // 松手先做落位/回弹动画：有效同卷目标 → 飞向目标卡片位置；否则回原位（跨卷回原位后弹确认）
  if (valid && target && !crossVol) {
    const rect = cardRectById(overId)
    if (rect) {
      dragCard.settleLeft = rect.left
      dragCard.settleTop = pos === 'before' ? rect.top : rect.bottom - dragCard.height
    } else {
      dragCard.settleLeft = dragCard.originLeft
      dragCard.settleTop = dragCard.originTop
    }
  } else {
    dragCard.settleLeft = dragCard.originLeft
    dragCard.settleTop = dragCard.originTop
  }
  dragCard.active = false
  dragCard.lifted = false
  dragCard.settling = true
  settleTimer = setTimeout(() => {
    settleTimer = undefined
    resetDragState()
    if (!valid || !drag || !target) return
    if (crossVol) {
      pendingMove.value = {
        dragId,
        targetId: overId,
        pos,
        title: drag.title || '未命名节点',
        from: volTitleOf(drag),
        to: volTitleOf(target),
      }
      return
    }
    if (store.moveStoryNode(dragId, overId, pos)) say('已调整节点顺序')
  }, SETTLE_MS)
}
function confirmMove() {
  const m = pendingMove.value
  pendingMove.value = null
  if (!m) return
  if (store.moveStoryNode(m.dragId, m.targetId, m.pos)) {
    say(`已将节点「${m.title}」移动到「${m.to}」`)
  }
}

// ---- 选择与列表同步 ----
function syncSelection() {
  const list = sortedList(nodes.value)
  if (!list.some((n) => n.id === selectedId.value)) {
    selectedId.value = list[0]?.id ?? ''
  }
}
watch(selectedId, (id, oldId) => {
  if (oldId && oldId !== id) commitAllDrafts(oldId)
  clearDrafts()
  flushTimer()
  detect.value = null
  resetAiEval()
})
watch(
  () => store.currentBookId,
  () => {
    commitAllDrafts()
    clearDrafts()
    resetDragState()
    selectedId.value = ''
    pendingMove.value = null
    syncSelection()
  }
)
watch(
  () => nodes.value.map((n) => n.id).join(','),
  () => syncSelection()
)

function onKeyDown(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  const tag = t?.tagName?.toLowerCase() || ''
  const inField = tag === 'input' || tag === 'textarea' || tag === 'select' || !!t?.isContentEditable
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    createNode()
    return
  }
  if (inField) return
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (current.value) {
      e.preventDefault()
      confirmRemove()
    }
  }
}

function beforeUnloadFlush() {
  commitAllDrafts()
  flushTimer()
  // flushTimer 内的计时累计走防抖写入，这里立刻同步落盘一次，避免关闭窗口丢失最后一段时长/删除操作
  store.flushPersistSync()
}

onMounted(() => {
  syncSelection()
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('pointermove', onCardPointerMove)
  window.addEventListener('pointerup', onCardPointerUp)
  window.addEventListener('pointercancel', onCardPointerUp)
  window.addEventListener('beforeunload', beforeUnloadFlush)
  tickInt = setInterval(() => {
    nowTick.value = Date.now()
    // 计时中每 30 秒落一次累计，避免异常退出丢时长
    if (timer.nodeId && timer.startedAt && nowTick.value - timer.startedAt >= 30000) {
      const ms = nowTick.value - timer.startedAt
      store.addNodeWritingMs(timer.nodeId, ms)
      timer.startedAt = nowTick.value
    }
  }, 1000)
})
onUnmounted(() => {
  commitAllDrafts()
  resetDragState()
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('pointermove', onCardPointerMove)
  window.removeEventListener('pointerup', onCardPointerUp)
  window.removeEventListener('pointercancel', onCardPointerUp)
  window.removeEventListener('beforeunload', beforeUnloadFlush)
  if (tickInt) clearInterval(tickInt)
  if (noticeTimer) clearTimeout(noticeTimer)
  flushTimer()
})
</script>
