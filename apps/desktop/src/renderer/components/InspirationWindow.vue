<template>
  <div class="insp-window">
    <aside class="insp-side">
      <div class="row" style="margin-bottom:8px">
        <span class="sec-title" style="margin:0">灵感随笔（{{ store.bookInspirations.length }}）</span>
        <div class="spacer" style="flex:1"></div>
        <button class="btn primary sm" @click="createNote">+ 新灵感</button>
      </div>
      <div class="row insp-ai-bar">
        <button
          class="btn sm primary"
          data-action="ai-digest"
          title="AI 归纳与串联：只读当前书素材，手动触发，确认后只新增一份带来源引用的副本"
          @click="openDigest"
        >
          AI 归纳
        </button>
        <span class="hint">{{ checkIds.length ? `已选 ${checkIds.length} 条` : '勾选条目左侧复选框可只归纳部分' }}</span>
        <button v-if="checkIds.length" class="btn sm" data-action="clear-check" @click="checkIds = []">清空</button>
      </div>
      <input v-model="query" class="mini-input insp-search" placeholder="搜索标题 / 正文 / 标签" />
      <div class="insp-list">
        <div
          v-for="n in filtered"
          :key="n.id"
          class="insp-item"
          :class="{ active: n.id === selectedId, pinned: n.pinned }"
          @click="selectedId = n.id"
        >
          <label class="insp-check-wrap" title="选中后可只对这几条做 AI 归纳" @click.stop>
            <input
              type="checkbox"
              class="insp-check"
              :data-check-id="n.id"
              :checked="checkIds.includes(n.id)"
              @change="toggleCheck(n.id, $event)"
            />
          </label>
          <div class="insp-item-body">
            <div class="row">
              <span v-if="n.pinned" class="insp-pin" title="已置顶">★</span>
              <b class="insp-item-title">{{ n.title || '无标题灵感' }}</b>
            </div>
            <div class="insp-excerpt">{{ excerpt(n.content) || '（尚无正文）' }}</div>
            <div class="row insp-meta">
              <span class="hint">{{ fmtDate(n.updatedAt) }}</span>
              <span v-for="t in n.tags.slice(0, 3)" :key="t" class="chip">{{ t }}</span>
            </div>
          </div>
        </div>
        <div v-if="!filtered.length" class="hint" style="padding:14px">
          {{ store.bookInspirations.length ? '没有匹配的灵感。' : '还没有灵感随笔。点击「+ 新灵感」随手记下设定、桥段或一句话。' }}
        </div>
      </div>
    </aside>

    <section class="insp-main">
      <div v-if="notice" class="insp-notice" data-role="insp-notice">
        <span>{{ notice }}</span>
        <button class="btn sm" @click="notice = ''">知道了</button>
      </div>
      <template v-if="current">
        <div class="row" style="margin-bottom:8px">
          <input
            class="insp-title-input"
            placeholder="灵感标题"
            :value="current.title"
            @input="onTitle($event)"
          />
          <button class="btn sm" @click="togglePin">{{ current.pinned ? '取消置顶' : '置顶' }}</button>
          <button class="btn sm danger" @click="confirmRemove">删除</button>
        </div>
        <div class="field">
          <label>标签（逗号分隔）</label>
          <input
            :value="current.tags.join('，')"
            placeholder="人物，设定，桥段"
            @change="onTags($event)"
          />
        </div>
        <div class="field" style="flex:1;display:flex;flex-direction:column;min-height:0">
          <label>正文</label>
          <textarea
            class="insp-content"
            placeholder="随手记下此刻的灵感……"
            :value="current.content"
            @input="onContent($event)"
          ></textarea>
        </div>
        <div class="hint" style="margin-top:6px">
          创建于 {{ fmtDate(current.createdAt) }} · 更新于 {{ fmtDate(current.updatedAt) }} · {{ wordCount }} 字 · 已自动保存到草稿
        </div>
      </template>
      <div v-else class="hint" style="padding:24px">左侧选择一条灵感，或点击「+ 新灵感」开始记录。</div>
    </section>

    <!-- AI 归纳与串联（手动触发；结果先预览，确认后才保存为新副本） -->
    <div v-if="digestOpen" class="modal-mask digest-mask" @click.self="closeDigest">
      <div class="modal digest-modal" role="dialog" aria-modal="true" aria-label="AI 归纳与串联" data-role="digest-modal">
        <div class="digest-head">
          <b>AI 归纳与串联</b>
          <span class="ai-tag">手动触发</span>
          <span class="hint">只读当前书设定与灵感（不读正文全文）· 不会修改原始内容</span>
          <div class="spacer" style="flex: 1"></div>
          <button class="btn sm" data-action="digest-open-ai" @click="openAiConfig">AI 服务设置</button>
          <button class="btn sm" data-action="digest-close" @click="closeDigest">关闭</button>
        </div>

        <div class="digest-scopes">
          <label class="digest-scope" :class="{ active: digestScope === 'selected', disabled: !checkIds.length }">
            <input
              v-model="digestScope"
              type="radio"
              name="digest-scope"
              value="selected"
              data-scope="selected"
              :disabled="!checkIds.length || digestLoading"
            />
            选中的随笔（{{ checkIds.length }} 条）
          </label>
          <label class="digest-scope" :class="{ active: digestScope === 'inspirations' }">
            <input
              v-model="digestScope"
              type="radio"
              name="digest-scope"
              value="inspirations"
              data-scope="inspirations"
              :disabled="digestLoading"
            />
            全书灵感（{{ store.bookInspirations.length }} 条）
          </label>
          <label class="digest-scope" :class="{ active: digestScope === 'book' }">
            <input
              v-model="digestScope"
              type="radio"
              name="digest-scope"
              value="book"
              data-scope="book"
              :disabled="digestLoading"
            />
            全书设定总览（灵感 + 大纲 + 人物关系 + 节点 + 章节标题）
          </label>
        </div>

        <div class="digest-hint hint">
          素材按模块 / 卷整理；估算超过约 4,000 tokens 时会自动分块提取要点再汇总。模型只返回素材中的来源 ID，本窗口校验后显示来源标签；无法识别的来源会被忽略并提示。
          <template v-if="digestScope === 'book'">当前书素材：{{ bookMaterialSummary }}。</template>
        </div>

        <div class="digest-body">
          <div v-if="digestError" class="ai-error digest-error" data-role="digest-error">
            <div>{{ digestError }}</div>
            <div class="row" style="margin-top: 6px; gap: 6px">
              <button
                v-if="digestNoAi"
                class="btn sm primary"
                data-action="digest-open-ai-inline"
                @click="openAiConfig"
              >
                打开 AI 服务与额度窗口
              </button>
              <span v-else class="hint">可在「AI 额度」窗口更换默认服务 / 模型后重试；单次失败不会自动重试扣费。</span>
            </div>
          </div>

          <div v-if="digestLoading" class="digest-loading" data-role="digest-progress">
            <div class="digest-spinner"></div>
            <div>
              <b>{{ digestProgress || '正在归纳…' }}</b>
              <div class="hint" style="margin-top: 4px">
                AI 调用可能需要 10–60 秒（免费档 / 首次调用较慢），请勿关闭本窗口；关闭会放弃本次结果。
              </div>
            </div>
          </div>

          <template v-else-if="digestResult && digestMeta">
            <div class="digest-meta hint" data-role="digest-meta">
              <span>{{ digestMeta.scopeLabel }}</span> · 素材 {{ digestMeta.sourceCount }} 条
              <span v-if="digestMeta.mode === 'chunked'"> · 分块 {{ digestMeta.chunkCount }} 块提取后汇总</span>
              <span v-else> · 单次归纳</span>
              · 引用来源 {{ digestMeta.citedSourceCount }} 个
              <span v-if="digestMeta.unresolvedSourceCount" class="digest-warn">
                · 已忽略无效来源 {{ digestMeta.unresolvedSourceCount }} 个
              </span>
              <span v-if="digestMeta.truncated" class="digest-warn"> · 部分超长内容已截断 / 省略</span>
              <span v-if="digestMeta.providerName || digestMeta.model">
                · {{ digestMeta.providerName }}{{ digestMeta.providerName && digestMeta.model ? ' · ' : '' }}{{ digestMeta.model }}
              </span>
              <span v-if="digestMeta.totalTokens"> · tokens {{ digestMeta.totalTokens }}</span>
            </div>

            <div class="digest-preview">
              <section v-if="digestResult.overview" class="digest-section">
                <div class="sec-title">总体归纳</div>
                <div class="digest-overview" data-role="digest-overview">{{ digestResult.overview }}</div>
              </section>

              <section v-if="digestResult.insights.length" class="digest-section">
                <div class="sec-title">归纳与串联（{{ digestResult.insights.length }} 条）</div>
                <div
                  v-for="(ins, idx) in digestResult.insights"
                  :key="idx"
                  class="digest-insight"
                  data-role="digest-insight"
                >
                  <div class="digest-insight-title">
                    <b>{{ idx + 1 }}. {{ ins.title }}</b>
                    <span v-for="t in ins.tags" :key="t" class="chip">{{ t }}</span>
                  </div>
                  <div class="digest-insight-summary">{{ ins.summary }}</div>
                  <div class="digest-sources">
                    <template v-if="ins.sources.length">
                      <span class="hint">来源：</span>
                      <span
                        v-for="s in ins.sources"
                        :key="s.key"
                        class="chip digest-source"
                        data-role="digest-source"
                        :data-source-kind="s.kind"
                      >{{ s.label }}</span>
                    </template>
                    <span v-else class="digest-nosource" data-role="digest-nosource">未标注来源（请人工核对）</span>
                    <span v-if="ins.unresolvedSourceCount" class="hint">
                      · 另有 {{ ins.unresolvedSourceCount }} 个无效来源已忽略
                    </span>
                  </div>
                </div>
              </section>

              <section v-if="digestResult.gaps.length" class="digest-section">
                <div class="sec-title">可补充 / 待完善</div>
                <ul class="digest-gaps">
                  <li v-for="(g, i) in digestResult.gaps" :key="i">{{ g }}</li>
                </ul>
              </section>
            </div>
          </template>

          <div v-else-if="!digestError" class="hint digest-empty">
            选择归纳范围后点击下方「开始归纳」。结果会先在这里预览，确认后才会保存为新的灵感副本。
          </div>
        </div>

        <div class="digest-foot">
          <span class="hint digest-foot-tip">
            保存时只新增一条带「AI 生成」标签的灵感副本；原始灵感、人物、大纲、节点均不会改动，副本可在左侧列表随时删除。
          </span>
          <div class="spacer" style="flex: 1"></div>
          <button class="btn sm" data-action="digest-run" :disabled="digestLoading" @click="runDigest">
            {{ digestLoading ? '归纳中…' : digestResult ? '重新归纳' : '开始归纳' }}
          </button>
          <button
            class="btn primary sm"
            data-action="digest-save"
            :disabled="digestLoading || !!digestError || !digestResult || !digestMeta"
            @click="saveDigest"
          >保存为新灵感副本</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import {
  AI_INSPIRATION_TAG,
  DIGEST_FINAL_MAX_TOKENS,
  DIGEST_MAP_MAX_TOKENS,
  buildInspirationDigestMessages,
  buildInspirationDigestPlan,
  buildInspirationMapMessages,
  buildInspirationReduceMessages,
  countChineseWords,
  formatInspirationDigestNote,
  inspirationDigestStats,
  parseInspirationDigestResponse,
  parseInspirationMapResponse,
  type InspirationDigestScope,
  type ParsedInspirationDigest,
  type RawDigestPoint,
} from '@inkforge/core'
import { useStore } from '../store'

interface DigestMeta {
  bookId: string
  scope: InspirationDigestScope
  scopeLabel: string
  bookTitle: string
  providerName: string
  model: string
  totalTokens: number
  mode: 'direct' | 'chunked'
  chunkCount: number
  sourceCount: number
  citedSourceCount: number
  unresolvedSourceCount: number
  truncated: boolean
  estimatedTokens: number
  createdAt: number
}

const store = useStore()
const selectedId = ref('')
const query = ref('')
const checkIds = ref<string[]>([])

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return store.bookInspirations
  return store.bookInspirations.filter((n) =>
    [n.title, n.content, n.tags.join(' ')].join(' ').toLowerCase().includes(q)
  )
})
const current = computed(() => store.bookInspirations.find((n) => n.id === selectedId.value) ?? null)
const wordCount = computed(() => (current.value ? countChineseWords(current.value.content) : 0))

const bookMaterialSummary = computed(() => {
  const parts = [
    `灵感 ${store.bookInspirations.length}`,
    `大纲 ${store.bookOutlines.length}`,
    `人物 ${store.bookCharacters.length}`,
    `关系 ${store.bookRelations.length}`,
    `节点 ${store.bookStoryNodes.length}`,
    `章节 ${store.currentBook?.volumes.reduce((n, v) => n + v.chapters.length, 0) || 0}`,
  ]
  return parts.join(' · ')
})

watch(
  () => store.bookInspirations.map((n) => n.id).join(','),
  () => {
    const ids = new Set(store.bookInspirations.map((n) => n.id))
    checkIds.value = checkIds.value.filter((id) => ids.has(id))
    if (selectedId.value && !ids.has(selectedId.value)) {
      selectedId.value = ''
    }
    if (!selectedId.value && store.bookInspirations.length) {
      selectedId.value = store.bookInspirations[0].id
    }
  },
  { immediate: true }
)

watch(
  () => store.currentBookId,
  () => {
    checkIds.value = []
    selectedId.value = ''
    notice.value = ''
    closeDigest()
  }
)

function createNote() {
  const n = store.addInspiration('', '')
  if (n) selectedId.value = n.id
}
function excerpt(s: string) {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > 46 ? t.slice(0, 46) + '…' : t
}
function fmtDate(ts: number) {
  const d = new Date(ts)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
function onTitle(e: Event) {
  if (current.value) store.updateInspiration(current.value.id, { title: (e.target as HTMLInputElement).value })
}
function onContent(e: Event) {
  if (current.value) store.updateInspiration(current.value.id, { content: (e.target as HTMLTextAreaElement).value })
}
function onTags(e: Event) {
  if (!current.value) return
  const tags = (e.target as HTMLInputElement).value
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
  store.updateInspiration(current.value.id, { tags })
}
function togglePin() {
  if (current.value) store.updateInspiration(current.value.id, { pinned: !current.value.pinned })
}
function confirmRemove() {
  if (!current.value) return
  if (window.confirm(`确定删除灵感「${current.value.title || '无标题灵感'}」吗？此操作不可撤销。`)) {
    store.removeInspiration(current.value.id)
  }
}
function toggleCheck(id: string, e: Event) {
  const on = (e.target as HTMLInputElement).checked
  if (on) {
    if (!checkIds.value.includes(id)) checkIds.value.push(id)
  } else {
    checkIds.value = checkIds.value.filter((x) => x !== id)
  }
}

// ---- 提示条 ----
const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | null = null
function showNotice(text: string) {
  notice.value = text
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = ''
    noticeTimer = null
  }, 5000)
}

// ---- AI 归纳与串联（手动触发；单次或分块 map → reduce；预览确认后保存新副本） ----
const digestOpen = ref(false)
const digestScope = ref<InspirationDigestScope>('inspirations')
const digestLoading = ref(false)
const digestProgress = ref('')
const digestError = ref('')
const digestNoAi = ref(false)
const digestResult = ref<ParsedInspirationDigest | null>(null)
const digestMeta = ref<DigestMeta | null>(null)
let digestSeq = 0

function openDigest() {
  if (!store.currentBookId) return
  digestError.value = ''
  digestNoAi.value = false
  digestProgress.value = ''
  digestResult.value = null
  digestMeta.value = null
  digestScope.value = checkIds.value.length
    ? 'selected'
    : store.bookInspirations.length
      ? 'inspirations'
      : 'book'
  digestOpen.value = true
}

function closeDigest() {
  digestSeq++
  digestOpen.value = false
  digestLoading.value = false
  digestProgress.value = ''
  digestError.value = ''
  digestNoAi.value = false
  digestResult.value = null
  digestMeta.value = null
}

function openAiConfig() {
  const theme = document.querySelector('.win-shell')?.getAttribute('data-theme') || 'light'
  void window.inkforge?.openWindow('ai', theme)
}

async function runDigest() {
  if (digestLoading.value) return
  const book = store.currentBook
  if (!book) {
    digestError.value = '当前没有打开的书，无法归纳。'
    return
  }
  const seq = ++digestSeq
  digestLoading.value = true
  digestError.value = ''
  digestNoAi.value = false
  digestProgress.value = '正在整理素材…'
  digestResult.value = null
  digestMeta.value = null
  try {
    const cfg = await window.inkforge?.aiGetConfig()
    if (seq !== digestSeq) return
    if (!cfg || !cfg.ok) {
      digestError.value = cfg?.error || '读取 AI 配置失败，请重试。'
      return
    }
    const active = (cfg.providers || []).find((p: { id: string }) => p.id === cfg.activeProviderId)
    if (!active || !cfg.activeProviderId) {
      digestNoAi.value = true
      digestError.value =
        '还没有可用的 AI 服务：请先在「AI 额度」窗口保存任一厂商的 API Key 并选好模型（如智谱 GLM-4-Flash 免费档），再回来归纳。'
      return
    }

    const input = {
      bookTitle: book.title,
      scope: digestScope.value,
      inspirations: store.bookInspirations.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
        tags: n.tags,
      })),
      selectedIds: [...checkIds.value],
      outlines: store.bookOutlines.map((n) => ({
        id: n.id,
        parentId: n.parentId,
        title: n.title,
        content: n.content,
        order: n.order,
      })),
      characters: store.bookCharacters.map((c) => ({
        id: c.id,
        name: c.name,
        gender: c.gender,
        role: c.role,
        importance: c.importance,
        faction: c.faction,
        appearance: c.appearance,
        personality: c.personality,
        background: c.background,
        description: c.description,
        aliases: c.aliases,
      })),
      relations: store.bookRelations.map((r) => ({
        id: r.id,
        from: r.from,
        to: r.to,
        kind: r.kind,
        label: r.label,
        note: r.note,
      })),
      storyNodes: store.bookStoryNodes.map((n) => ({
        id: n.id,
        volumeId: n.volumeId,
        title: n.title,
        summary: n.summary,
        keyPoints: n.keyPoints.map((kp) => ({ text: kp.text, done: kp.done })),
        links: n.links.map((l) => ({ kind: l.kind, name: l.name, note: l.note, resolved: l.resolved })),
        tags: n.tags,
        order: n.order,
      })),
      volumes: book.volumes.map((v) => ({
        id: v.id,
        title: v.title,
        chapters: v.chapters.map((c) => ({ id: c.id, title: c.title })),
      })),
    }

    const plan = buildInspirationDigestPlan(input)
    if (!plan.sources.length) {
      digestError.value =
        plan.scope === 'selected'
          ? '请先在左侧勾选至少一条灵感随笔（点条目左侧复选框），再重新归纳。'
          : plan.scope === 'inspirations'
            ? '当前书还没有灵感随笔，请先记录几条，或切换到「全书设定总览」。'
            : '当前书还没有可用于归纳的素材：请先写灵感随笔，或补充大纲 / 人物 / 节点 / 章节。'
      return
    }

    let providerName = ''
    let model = ''
    let totalTokens = 0
    const accumulate = (res: { providerName?: string; model?: string; usage?: { totalTokens?: number } }) => {
      if (res.providerName) providerName = res.providerName
      if (res.model) model = res.model
      if (res.usage?.totalTokens) totalTokens += res.usage.totalTokens
    }

    let parsed: ParsedInspirationDigest
    if (plan.mode === 'direct') {
      digestProgress.value = `正在归纳（素材约 ${plan.estimatedTokens} tokens）…`
      const msgs = buildInspirationDigestMessages(plan)
      const res = await window.inkforge?.aiChat({
        messages: msgs.map((m) => ({ role: m.role, content: m.content })),
        temperature: 0.3,
        maxTokens: DIGEST_FINAL_MAX_TOKENS,
      })
      if (seq !== digestSeq) return
      if (!res || !res.ok) {
        digestError.value = res?.error || 'AI 归纳失败，请重试。'
        return
      }
      accumulate(res)
      try {
        parsed = parseInspirationDigestResponse(res.content || '', plan.sources)
      } catch (err) {
        digestError.value = `AI 返回无法解析：${err instanceof Error ? err.message : String(err)}`
        return
      }
    } else {
      const chunkResults: Array<{ chunk: (typeof plan.chunks)[number]; points: RawDigestPoint[] }> = []
      for (let i = 0; i < plan.chunks.length; i++) {
        const chunk = plan.chunks[i]
        digestProgress.value = `正在提取要点 · 第 ${i + 1}/${plan.chunks.length} 块（${chunk.title}）…`
        const msgs = buildInspirationMapMessages(plan, chunk, plan.chunks.length)
        const res = await window.inkforge?.aiChat({
          messages: msgs.map((m) => ({ role: m.role, content: m.content })),
          temperature: 0.2,
          maxTokens: DIGEST_MAP_MAX_TOKENS,
        })
        if (seq !== digestSeq) return
        if (!res || !res.ok) {
          digestError.value = `第 ${i + 1}/${plan.chunks.length} 块提取失败：${res?.error || '未获取到 AI 返回'}`
          return
        }
        accumulate(res)
        let points: RawDigestPoint[]
        try {
          points = parseInspirationMapResponse(res.content || '', new Set(chunk.sourceKeys))
        } catch (err) {
          digestError.value = `第 ${i + 1}/${plan.chunks.length} 块返回无法解析：${err instanceof Error ? err.message : String(err)}`
          return
        }
        chunkResults.push({ chunk, points })
      }
      const pointCount = chunkResults.reduce((n, r) => n + r.points.length, 0)
      if (!pointCount) {
        digestError.value = 'AI 未从素材中提取出有效要点，请重试或换用能力更强的模型。'
        return
      }
      digestProgress.value = `正在汇总并串联 ${pointCount} 条要点（来自 ${chunkResults.length} 块）…`
      const msgs = buildInspirationReduceMessages(plan, chunkResults)
      const res = await window.inkforge?.aiChat({
        messages: msgs.map((m) => ({ role: m.role, content: m.content })),
        temperature: 0.3,
        maxTokens: DIGEST_FINAL_MAX_TOKENS,
      })
      if (seq !== digestSeq) return
      if (!res || !res.ok) {
        digestError.value = res?.error || '汇总归纳失败，请重试。'
        return
      }
      accumulate(res)
      try {
        parsed = parseInspirationDigestResponse(res.content || '', plan.sources)
      } catch (err) {
        digestError.value = `AI 返回无法解析：${err instanceof Error ? err.message : String(err)}`
        return
      }
    }

    const stats = inspirationDigestStats(parsed)
    digestResult.value = parsed
    digestMeta.value = {
      bookId: book.id,
      scope: plan.scope,
      scopeLabel: plan.scopeLabel,
      bookTitle: plan.bookTitle,
      providerName,
      model,
      totalTokens,
      mode: plan.mode,
      chunkCount: plan.chunks.length,
      sourceCount: plan.sources.length,
      citedSourceCount: stats.citedSourceCount,
      unresolvedSourceCount: stats.unresolvedSourceCount,
      truncated: plan.truncated,
      estimatedTokens: plan.estimatedTokens,
      createdAt: Date.now(),
    }
  } catch (err) {
    digestError.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === digestSeq) {
      digestLoading.value = false
      digestProgress.value = ''
    }
  }
}

function saveDigest() {
  const result = digestResult.value
  const meta = digestMeta.value
  if (!result || !meta) return
  if (store.currentBookId !== meta.bookId) {
    digestError.value = '书籍已切换，无法保存本次归纳结果，请关闭后重新归纳。'
    return
  }
  const note = formatInspirationDigestNote(result, meta)
  const created = store.addInspiration(note.title, note.content, note.tags)
  if (!created) {
    digestError.value = '保存新灵感副本失败，请重试。'
    return
  }
  selectedId.value = created.id
  checkIds.value = checkIds.value.filter((id) => id !== created.id)
  closeDigest()
  showNotice(`已保存为新灵感副本（带「${AI_INSPIRATION_TAG}」标签）；原始灵感与设定未改动，可在左侧随时删除此副本。`)
}

onUnmounted(() => {
  digestSeq++
  if (noticeTimer) clearTimeout(noticeTimer)
})
</script>
