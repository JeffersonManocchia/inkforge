<template>
  <div class="app-shell" :data-theme="theme">
    <div class="topbar">
      <span class="brand">墨铸</span>
      <input class="title-input" :value="store.currentBook?.title || ''" @change="onBookTitle" />
      <span class="hint">{{ store.currentBook?.author || '' }}</span>
      <div class="spacer"></div>
      <button class="btn sm" @click="toggleNight">{{ theme === 'night' ? '☀ 日间' : '☾ 夜间' }}</button>
      <select v-model="theme" class="btn sm theme-select" title="界面配色">
        <option value="light">默认</option>
        <option value="night">夜间</option>
        <option value="eye">护眼</option>
        <option value="paper">羊皮纸</option>
      </select>
      <button class="btn" @click="store.exportChapter()">导出本章</button>
      <button class="btn primary" @click="store.exportBook()">导出整书</button>
    </div>

    <div class="main">
      <aside class="sidebar">
        <div class="sidebar-head">
          <span class="section-label">目录</span>
          <div class="row">
            <button class="btn sm" @click="onAddVolume" title="新建卷">+ 卷</button>
            <button class="btn sm" @click="onAddChapterCurrent" title="在当前卷新建章">+ 章</button>
          </div>
        </div>
        <div class="tree">
          <template v-for="v in store.currentBook?.volumes || []" :key="v.id">
            <div class="tree-row volume" @click="toggleVolume(v.id)" @dblclick="onRenameVolume(v)">
              <span class="caret">{{ collapsedVolumes[v.id] ? '▸' : '▾' }}</span>
              <span class="vol-title">{{ v.title }}</span>
              <span class="wc">{{ volWords(v) }}</span>
              <button class="btn sm add-chapter-btn" title="在本卷新建章节" @click.stop="onAddChapter(v.id)">+章</button>
            </div>
            <template v-if="!collapsedVolumes[v.id]">
              <div
                v-for="c in v.chapters"
                :key="c.id"
                class="tree-row chapter"
                :class="{ selected: c.id === store.currentChapterId }"
                @click="store.currentChapterId = c.id"
                @dblclick="onRenameChapter(c)"
              >
                <span class="chap-title">{{ c.title }}</span>
                <span class="wc">{{ countWords(c.content) }}</span>
              </div>
            </template>
          </template>
        </div>
        <div class="sidebar-head sidebar-foot">
          <span class="section-label">{{ syncLabel }}</span>
          <button class="btn sm" @click="openSync">同步</button>
        </div>
      </aside>

      <section class="editor-area">
        <div class="toolbar">
          <button class="btn sm" @click="formatCurrent">一键排版</button>
          <label class="hint">预设</label>
          <select v-model="presetId" class="mini-select">
            <option v-for="p in store.presets" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <label class="row hint" style="gap:4px">
            <input type="checkbox" v-model="blankBetween" /> 段间空行
          </label>
          <button class="btn sm" @click="findReplaceOpen = true">查找替换</button>
          <button class="btn sm" @click="lockOpen = true">强制锁定</button>
          <button class="btn sm" @click="openPresetSettings">排版设置</button>
          <div class="spacer"></div>
          <div class="win-launch">
            <span class="hint">打开</span>
            <button class="btn sm" @click="openWindow('outline')">大纲</button>
            <button class="btn sm" @click="openWindow('mindmap')">导图</button>
            <button class="btn sm" @click="openWindow('characters')">人物</button>
            <button class="btn sm" @click="openWindow('names')">取名</button>
            <button class="btn sm" :class="{ active: rightOpen }" @click="rightOpen = !rightOpen">工作台</button>
          </div>
        </div>

        <div class="editor-wrap">
          <div class="editor">
            <textarea
              ref="editorEl"
              :value="store.currentChapter?.content || ''"
              :style="editorStyle"
              @input="onInput"
              spellcheck="false"
              placeholder="在此开始码字……"
            ></textarea>
          </div>

          <aside class="right-panel" :class="{ open: rightOpen }">
            <div class="inner">
              <div class="panel-head">
                <span class="section-label">工作台预览</span>
                <span class="hint">点击卡片打开窗口编辑</span>
              </div>
              <div class="panel-body previews">
                <div class="preview-card" @click="openWindow('outline')">
                  <div class="preview-head"><b>大纲</b><span class="hint">编辑窗口 ↗</span></div>
                  <div v-if="outlinePreview.length" class="preview-tree">
                    <div
                      v-for="r in outlinePreview"
                      :key="r.id"
                      class="pv-row"
                      :style="{ paddingLeft: `${r.depth * 12}px` }"
                    >
                      <span class="pv-dot"></span>{{ r.title }}
                    </div>
                  </div>
                  <div v-else class="hint">暂无大纲节点，点击打开大纲窗口创建。</div>
                </div>

                <div class="preview-card" @click="openWindow('mindmap')">
                  <div class="preview-head"><b>思维导图</b><span class="hint">编辑窗口 ↗</span></div>
                  <svg
                    v-if="mindPreview.nodes.length"
                    class="preview-svg"
                    :viewBox="`0 0 ${Math.max(mindPreview.width, 160)} ${Math.max(mindPreview.height, 80)}`"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <path
                      v-for="(e, i) in mindPreview.edges"
                      :key="i"
                      :d="mindEdge(e.from, e.to)"
                      fill="none"
                      stroke="var(--border)"
                      stroke-width="1.6"
                    />
                    <rect
                      v-for="n in mindPreview.nodes"
                      :key="n.id"
                      :x="n.x"
                      :y="n.y - 9"
                      :width="mindW(n.title)"
                      height="18"
                      rx="4"
                      fill="var(--accent-soft)"
                      stroke="var(--border)"
                    />
                    <text
                      v-for="n in mindPreview.nodes"
                      :key="n.id + 't'"
                      :x="n.x + 5"
                      :y="n.y + 4"
                      font-size="10"
                      fill="var(--text)"
                    >{{ shortTitle(n.title, 6) }}</text>
                  </svg>
                  <div v-else class="hint">暂无导图节点。</div>
                </div>

                <div class="preview-card" @click="openWindow('characters')">
                  <div class="preview-head"><b>人物与关系图</b><span class="hint">编辑窗口 ↗</span></div>
                  <div v-if="store.characters.length" class="row wrap">
                    <span
                      v-for="c in sortedPreviewCharacters.slice(0, 8)"
                      :key="c.id"
                      class="chip"
                      :style="{ borderColor: c.color }"
                    >{{ c.name }}<template v-if="c.importance"> · {{ c.importance }}</template></span>
                    <span class="hint" style="width: 100%">
                      {{ store.characters.length }} 位人物 · {{ store.relations.length }} 条关系
                    </span>
                  </div>
                  <div v-else class="hint">暂无人物，点击打开人物窗口添加卡片与关系。</div>
                  <svg
                    v-if="charPreview.nodes.length"
                    class="preview-svg"
                    viewBox="0 0 1000 680"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <line
                      v-for="e in charPreview.edges"
                      :key="e.id"
                      :x1="charPos(e.from).x"
                      :y1="charPos(e.from).y"
                      :x2="charPos(e.to).x"
                      :y2="charPos(e.to).y"
                      stroke="var(--border)"
                      stroke-width="3"
                    />
                    <circle
                      v-for="n in charPreview.nodes"
                      :key="n.id"
                      :cx="n.x"
                      :cy="n.y"
                      :r="n.radius"
                      :fill="n.color"
                    />
                    <text
                      v-for="n in charPreview.nodes"
                      :key="n.id + 't'"
                      :x="n.x"
                      :y="n.y + 8"
                      text-anchor="middle"
                      font-size="22"
                      fill="#fff"
                    >{{ n.name.slice(0, 2) }}</text>
                  </svg>
                </div>

                <div class="preview-card" @click="openWindow('names')">
                  <div class="preview-head"><b>取名器</b><span class="hint">编辑窗口 ↗</span></div>
                  <div v-if="store.recentNames.length" class="row wrap">
                    <span v-for="n in store.recentNames.slice(0, 6)" :key="n.full" class="chip">{{ n.full }}</span>
                  </div>
                  <div v-else-if="store.favoriteNames.length" class="row wrap">
                    <span v-for="n in store.favoriteNames.slice(0, 6)" :key="n.full" class="chip">{{ n.full }}</span>
                  </div>
                  <div v-else class="hint">
                    人物、地名、势力、招式、装备、天材地宝取名，点击打开取名器。
                  </div>
                  <div v-if="store.favoriteNames.length" class="hint" style="margin-top:4px">
                    已收藏 {{ store.favoriteNames.length }} 个名字
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <div class="statusbar">
          <span>全书 <b>{{ store.totalWords }}</b> 字</span>
          <span>本章 <b>{{ store.chapterWords }}</b> 字</span>
          <span>本次 <b>{{ live.sessionChars }}</b> 字</span>
          <span>速度 <b>{{ live.speed }}</b> 字/分</span>
          <span>码字 <b>{{ fmtDuration(live.activeMs) }}</b></span>
          <span>空闲 <b>{{ fmtDuration(live.idleMs) }}</b></span>
          <div class="spacer"></div>
          <span
            class="autosave"
            :class="store.autoSaveState"
            :title="store.autoSavePath ? `保存位置：${store.autoSavePath}` : ''"
          >{{ autoSaveText }}</span>
          <span><i class="dot" :class="store.syncState"></i>{{ store.statusText }}</span>
          <span>{{ clock }}</span>
        </div>
      </section>
    </div>

    <div v-if="findReplaceOpen" class="modal-mask" @click.self="findReplaceOpen = false">
      <div class="modal">
        <h3>查找替换（本章）</h3>
        <div class="field"><label>查找</label><input v-model="findText" /></div>
        <div class="field"><label>替换为</label><input v-model="replaceText" /></div>
        <div class="hint" v-if="findText">匹配 {{ matchCount }} 处</div>
        <div class="actions">
          <button class="btn" @click="findReplaceOpen = false">取消</button>
          <button class="btn primary" @click="doReplaceAll">全部替换</button>
        </div>
      </div>
    </div>

    <div v-if="lockOpen" class="modal-mask" @click.self="lockOpen = false">
      <div class="modal">
        <h3>强制锁定</h3>
        <div class="row">
          <div class="field" style="flex: 1">
            <label>字数目标</label>
            <input type="number" v-model.number="lockChars" min="100" max="100000" />
          </div>
          <div class="field" style="flex: 1">
            <label>时长（分钟）</label>
            <input type="number" v-model.number="lockMinutes" min="1" max="600" />
          </div>
        </div>
        <div class="hint">达成任一目标后自动解除；上限已设置，避免无法退出。</div>
        <div class="actions">
          <button class="btn" @click="lockOpen = false">取消</button>
          <button class="btn primary" @click="startLock">开始锁定</button>
        </div>
      </div>
    </div>

    <div v-if="presetOpen" class="modal-mask" @click.self="presetOpen = false">
      <div class="modal" style="width: 480px">
        <h3>排版设置（另存为自定义预设）</h3>
        <div class="field">
          <label>预设名称</label>
          <input v-model="draftPreset.name" placeholder="留空则自动命名" />
        </div>
        <div class="row wrap">
          <div class="field" style="width: 48%">
            <label>首行缩进（字）</label>
            <input type="number" v-model.number="draftPreset.bodyIndentChars" min="0" max="8" />
          </div>
          <div class="field" style="width: 48%">
            <label>正文字号（Word 半磅，24≈小四）</label>
            <input type="number" v-model.number="draftPreset.fontSize" min="12" max="48" />
          </div>
          <div class="field" style="width: 48%">
            <label>行距（倍）</label>
            <input type="number" step="0.05" v-model.number="draftPreset.lineSpacing" min="1" max="3" />
          </div>
          <div class="field" style="width: 48%">
            <label>字体</label>
            <input v-model="draftPreset.fontFamily" />
          </div>
          <div class="field" style="width: 48%">
            <label>对齐方式</label>
            <select v-model="draftPreset.alignment">
              <option value="left">左对齐</option>
              <option value="justify">两端对齐</option>
              <option value="center">居中</option>
            </select>
          </div>
          <div class="field" style="width: 48%; justify-content: flex-end">
            <label class="row" style="gap: 6px; margin-top: auto; padding-bottom: 8px">
              <input type="checkbox" v-model="draftPreset.blankBetweenParagraphs" /> 段间空行
            </label>
          </div>
        </div>
        <div class="actions">
          <button class="btn" @click="presetOpen = false">取消</button>
          <button class="btn primary" @click="savePreset">保存为自定义预设</button>
        </div>
      </div>
    </div>

    <div v-if="syncOpen" class="modal-mask" @click.self="syncOpen = false">
      <div class="modal">
        <h3>云端同步</h3>
        <div v-if="store.syncUser" class="card">
          <div class="row">
            <span class="chip">{{ store.syncUser.name || store.syncUser.id.slice(0, 8) }}</span>
            <span class="hint">已登录云端</span>
          </div>
        </div>
        <div v-else class="hint" style="line-height: 1.7; margin-bottom: 10px">
          当前为本地优先模式。登录云端账号后，可整书上传与章节双向同步；冲突会自动生成副本，不覆盖本地稿件。
        </div>
        <div class="col" style="gap: 8px">
          <button v-if="!store.syncUser" class="btn primary" @click="syncOpen = false; loginOpen = true">
            登录云端账号
          </button>
          <template v-else>
            <button class="btn primary" @click="doCloudPushBook">上传整书到云端</button>
            <button class="btn" @click="doCloudSyncChapter">同步当前章节</button>
            <button class="btn sm" @click="doCloudSignOut">退出登录</button>
          </template>
        </div>
        <div class="field" style="margin-top: 12px">
          <label>草稿自动保存位置</label>
          <input :value="store.autoSavePath || '将保存到应用安装目录 drafts/autosave.json'" readonly />
        </div>
        <div class="hint" style="margin-top: 6px">{{ store.statusText }}</div>
        <div class="actions">
          <button class="btn" @click="syncOpen = false">关闭</button>
        </div>
      </div>
    </div>

    <LoginDialog v-if="loginOpen" @close="loginOpen = false" @logged-in="onLoggedIn" />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch, type CSSProperties } from 'vue'
import {
  countChineseWords,
  StatsTracker,
  buildTree,
  layoutMindmap,
  layoutGraph,
  sortCharactersByImportance,
  type Chapter,
  type FormatPreset,
  type OutlineNode,
  type Volume,
} from '@inkforge/core'
import { useStore } from './store'
import LoginDialog from './components/LoginDialog.vue'

type Theme = 'light' | 'night' | 'eye' | 'paper'
const store = useStore()

const savedTheme = (() => {
  try {
    return localStorage.getItem('inkforge.theme')
  } catch {
    return null
  }
})()
const theme = ref<Theme>(
  savedTheme === 'night' || savedTheme === 'eye' || savedTheme === 'paper' ? savedTheme : 'light'
)
watch(theme, (t) => {
  try {
    localStorage.setItem('inkforge.theme', t)
  } catch {
    /* 忽略 */
  }
})
function toggleNight() {
  theme.value = theme.value === 'night' ? 'light' : 'night'
}

const rightOpen = ref(false)
const editorEl = ref<HTMLTextAreaElement | null>(null)
const collapsedVolumes = reactive<Record<string, boolean>>({})
const clock = ref('')

const presetId = ref(store.presets[0]?.id || 'default')
const blankBetween = ref(true)
const currentPreset = computed(
  () => store.presets.find((p) => p.id === presetId.value) ?? store.presets[0] ?? null
)
const editorStyle = computed<CSSProperties>(() => {
  const p = currentPreset.value
  if (!p) return {}
  return {
    fontSize: `${Math.round((p.fontSize * 2) / 3)}px`,
    lineHeight: String(p.lineSpacing),
    fontFamily: `"${p.fontFamily}", var(--font)`,
    textAlign: p.alignment === 'justify' ? 'justify' : p.alignment === 'center' ? 'center' : 'left',
  }
})

let tracker = new StatsTracker(store.currentChapter?.content || '')
const live = reactive({ sessionChars: 0, totalChars: 0, speed: 0, activeMs: 0, idleMs: 0 })

const findReplaceOpen = ref(false)
const findText = ref('')
const replaceText = ref('')
const matchCount = computed(() => {
  const c = store.currentChapter?.content || ''
  if (!findText.value) return 0
  return c.split(findText.value).length - 1
})
const lockOpen = ref(false)
const lockChars = ref(3000)
const lockMinutes = ref(30)
const lock = reactive({ active: false, startChars: 0, startTime: 0 })
const presetOpen = ref(false)
const draftPreset = reactive<FormatPreset>({ ...store.presets[0] })
const syncOpen = ref(false)
const loginOpen = ref(false)

const autoSaveText = computed(() => {
  if (store.autoSaveState === 'saving') return '自动保存中…'
  if (store.autoSaveState === 'error') return '自动保存失败'
  if (store.autoSaveState === 'saved' && store.autoSaveAt > 0) return `自动保存 ${fmtTime(store.autoSaveAt)}`
  if (store.autoSaveState === 'saved') return '草稿已载入'
  return '自动保存就绪'
})
const syncLabel = computed(
  () =>
    ({
      idle: '未同步',
      syncing: '同步中…',
      success: '已同步',
      error: '同步失败',
    })[store.syncState]
)

function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}
function countWords(t: string) {
  return countChineseWords(t)
}
function volWords(v: Volume) {
  return v.chapters.reduce((n, c) => n + countChineseWords(c.content), 0)
}
function toggleVolume(id: string) {
  collapsedVolumes[id] = !collapsedVolumes[id]
}
function onBookTitle(e: Event) {
  if (store.currentBook) store.currentBook.title = (e.target as HTMLInputElement).value
  store.persist()
}
function onAddVolume() {
  store.addVolume()
}
function onRenameVolume(v: Volume) {
  const name = window.prompt('卷标题', v.title)
  if (name) store.renameVolume(v.id, name)
}
function onAddChapter(volumeId: string) {
  collapsedVolumes[volumeId] = false
  store.addChapter(volumeId)
}
function onAddChapterCurrent() {
  if (!store.currentBook) return
  if (!store.currentBook.volumes.length) store.addVolume()
  const vols = store.currentBook.volumes
  let target = vols.find((v) => v.chapters.some((c) => c.id === store.currentChapterId))
  if (!target) target = vols[vols.length - 1]
  if (target) onAddChapter(target.id)
}
function onRenameChapter(c: Chapter) {
  const name = window.prompt('章节标题', c.title)
  if (name) store.renameChapter(c.id, name)
}
function onInput(e: Event) {
  const v = (e.target as HTMLTextAreaElement).value
  store.updateContent(v)
  tracker.update(v)
  refreshLive()
}
function refreshLive() {
  const s = tracker.snapshot(store.totalWords)
  live.sessionChars = s.sessionChars
  live.totalChars = s.totalChars
  live.speed = s.speed
  live.activeMs = s.activeMs
  live.idleMs = s.idleMs
}
function fmtDuration(ms: number) {
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return `${m}分${String(s).padStart(2, '0')}秒`
}
function formatCurrent() {
  store.formatCurrent(presetId.value, blankBetween.value)
  tracker = new StatsTracker(store.currentChapter?.content || '')
  refreshLive()
}
function openPresetSettings() {
  const p = currentPreset.value ?? store.presets[0]
  Object.assign(draftPreset, { ...p, name: '' })
  presetOpen.value = true
}
function savePreset() {
  const now = new Date()
  const p: FormatPreset = {
    id: `custom-${Date.now().toString(36)}`,
    name:
      (draftPreset.name || '').trim() ||
      `自定义排版 ${now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    firstLineIndent: draftPreset.bodyIndentChars,
    paragraphSpacing: 0,
    lineSpacing: draftPreset.lineSpacing,
    fontSize: draftPreset.fontSize,
    fontFamily: draftPreset.fontFamily || '宋体',
    alignment: draftPreset.alignment || 'left',
    bodyIndentChars: draftPreset.bodyIndentChars,
    blankBetweenParagraphs: draftPreset.blankBetweenParagraphs,
  }
  store.addPreset(p)
  presetId.value = p.id
  presetOpen.value = false
}
function doReplaceAll() {
  const c = store.currentChapter
  if (!c || !findText.value) return
  store.updateContent(c.content.split(findText.value).join(replaceText.value))
  findReplaceOpen.value = false
}
function startLock() {
  lock.active = true
  lock.startChars = store.chapterWords
  lock.startTime = Date.now()
  lockOpen.value = false
  store.setSync('idle', `锁定中：${lockChars.value}字 / ${lockMinutes.value}分`)
}
function checkLock() {
  if (!lock.active) return
  const gained = store.chapterWords - lock.startChars
  const mins = (Date.now() - lock.startTime) / 60000
  if (gained >= lockChars.value || mins >= lockMinutes.value) {
    lock.active = false
    store.setSync('success', '锁定目标达成')
  }
}

// ---- 工作台预览（只读展示） ----
const outlinePreview = computed(() => {
  const out: Array<{ id: string; title: string; depth: number }> = []
  const walk = (nodes: OutlineNode[], depth: number) => {
    for (const n of [...nodes].sort((a, b) => a.order - b.order)) {
      if (out.length >= 8) return
      out.push({ id: n.id, title: n.title || '未命名节点', depth })
      if (!n.collapsed && n.children?.length) walk(n.children, depth + 1)
    }
  }
  walk(buildTree(store.outlines), 0)
  return out
})
const mindPreview = computed(() =>
  layoutMindmap(store.outlines, { colWidth: 150, rowHeight: 34, originX: 12, originY: 16 })
)
function mindW(title: string) {
  return Math.max(26, Math.min(64, title.length * 9 + 10))
}
function shortTitle(t: string, n: number) {
  return t.length > n ? t.slice(0, n) + '…' : t || '未命名'
}
function mindEdge(from: string, to: string) {
  const a = mindPreview.value.nodes.find((n) => n.id === from)
  const b = mindPreview.value.nodes.find((n) => n.id === to)
  if (!a || !b) return ''
  const x1 = a.x + mindW(a.title)
  const y1 = a.y
  const x2 = b.x
  const y2 = b.y
  const c = Math.max(16, (x2 - x1) / 2)
  return `M ${x1} ${y1} C ${x1 + c} ${y1}, ${x2 - c} ${y2}, ${x2} ${y2}`
}
const charPreview = computed(() =>
  layoutGraph(store.characters, store.relations, { cx: 500, cy: 340, radius: 220, iterations: 40 })
)
const sortedPreviewCharacters = computed(() => sortCharactersByImportance(store.characters))
function charPos(id: string) {
  return charPreview.value.nodes.find((n) => n.id === id) ?? { x: 0, y: 0 }
}

async function openWindow(kind: 'outline' | 'mindmap' | 'characters' | 'names') {
  await store.flushPersist()
  await window.inkforge?.openWindow(kind, theme.value)
}
async function openSync() {
  syncOpen.value = true
  await store.initCloud()
}
async function onLoggedIn() {
  await store.initCloud()
  syncOpen.value = true
}
async function doCloudPushBook() {
  const r = await store.cloudPushBook()
  if (!r.ok) window.alert(`同步失败：${r.error}`)
}
async function doCloudSyncChapter() {
  const r = await store.cloudSyncChapter()
  if (!r.ok) window.alert(`同步失败：${r.error}`)
}
async function doCloudSignOut() {
  await store.cloudSignOut()
}

function flushDraft() {
  void store.flushPersist()
}
function flushDraftSync() {
  store.flushPersistSync()
}

watch(presetId, (id) => {
  const p = store.presets.find((x) => x.id === id)
  if (p && typeof p.blankBetweenParagraphs === 'boolean') blankBetween.value = p.blankBetweenParagraphs
})
watch(
  () => store.currentChapterId,
  (id, old) => {
    if (old && old !== id) void store.flushPersist()
    tracker = new StatsTracker(store.currentChapter?.content || '')
    refreshLive()
  }
)

let offProject: (() => void) | undefined
let clockTimer: ReturnType<typeof setInterval> | undefined
let tick: ReturnType<typeof setInterval> | undefined

onMounted(async () => {
  await store.hydrate()
  if (!store.presets.some((p) => p.id === presetId.value)) {
    presetId.value = store.presets[0]?.id ?? 'default'
  }
  const p0 = store.presets.find((x) => x.id === presetId.value)
  if (p0 && typeof p0.blankBetweenParagraphs === 'boolean') blankBetween.value = p0.blankBetweenParagraphs
  offProject = window.inkforge?.onProjectUpdated((raw) => store.applySerialized(raw))
  clockTimer = setInterval(() => {
    clock.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  }, 1000)
  tick = setInterval(() => {
    refreshLive()
    checkLock()
  }, 1000)
  window.addEventListener('blur', flushDraft)
  window.addEventListener('beforeunload', flushDraftSync)
})
onUnmounted(() => {
  offProject?.()
  if (clockTimer) clearInterval(clockTimer)
  if (tick) clearInterval(tick)
  window.removeEventListener('blur', flushDraft)
  window.removeEventListener('beforeunload', flushDraftSync)
})
</script>
