<template>
  <div class="rich-editor">
    <div class="fmt-bar">
      <button class="btn sm fmt-btn" title="撤销 (Ctrl+Z)" @mousedown.prevent @click="exec('undo')">↶ 撤销</button>
      <button class="btn sm fmt-btn" title="恢复 (Ctrl+Y)" @mousedown.prevent @click="exec('redo')">↷ 恢复</button>
      <span class="fmt-sep"></span>
      <button
        class="btn sm fmt-btn fmt-glyph"
        title="加粗 (Ctrl+B)"
        @mousedown.prevent
        @click="exec('bold')"
      ><b>B</b></button>
      <button
        class="btn sm fmt-btn fmt-glyph"
        title="斜体 (Ctrl+I)"
        @mousedown.prevent
        @click="exec('italic')"
      ><i>I</i></button>
      <button
        class="btn sm fmt-btn fmt-glyph"
        title="下划线 (Ctrl+U)"
        @mousedown.prevent
        @click="exec('underline')"
      ><u>U</u></button>
      <button
        class="btn sm fmt-btn"
        title="清除选中文字的格式"
        @mousedown.prevent
        @click="exec('removeFormat')"
      >清除格式</button>
      <span class="fmt-sep"></span>
      <label class="hint">字体</label>
      <select class="mini-select" :value="fontSel" title="字体" @change="onFont">
        <option value="">默认</option>
        <option v-for="f in fonts" :key="f" :value="f">{{ f }}</option>
      </select>
      <label class="hint">颜色</label>
      <input
        type="color"
        class="fmt-color"
        :value="colorSel"
        title="字体颜色"
        @change="onColor"
      />
      <span class="fmt-sep"></span>
      <button class="btn sm fmt-btn" title="在光标处插入分隔线" @mousedown.prevent @click="insertDivider">
        — 分隔
      </button>
      <span class="fmt-sep"></span>
      <button
        class="btn sm fmt-btn lex-toggle"
        :class="{ active: lexiconEnabled }"
        data-action="inline-lexicon-toggle"
        :aria-pressed="lexiconEnabled"
        :title="
          lexiconEnabled
            ? `本地词库补全已开启（${lexiconSummary}）。有候选时 Tab 采纳、Esc 关闭、继续输入即消失`
            : '开启本地词库补全：提示人物名、地名、术语与高频短词组；纯本地运行，不调用 AI、不联网'
        "
        @mousedown.prevent
        @click="toggleLexicon"
      >词组补全{{ lexiconEnabled ? ' · 开' : '' }}</button>
      <span v-if="lexiconEnabled" class="hint lex-status" data-role="inline-lexicon-status">{{ lexiconSummary }}</span>
      <span class="hint fmt-tip">选中文字后使用格式工具，格式会随「导出本章/整书」写进 Word</span>
    </div>
    <div
      ref="editorRef"
      class="rich-content"
      :class="{ 'is-empty': isEmpty }"
      contenteditable="true"
      spellcheck="false"
      :data-placeholder="placeholder"
      :style="contentStyle"
      @input="onInput"
      @keydown="onKeyDown"
      @paste="onPaste"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @blur="onEditorBlur"
    ></div>

    <!-- 本地词库补全浮层：绝对定位覆盖层，绝不写入 contenteditable DOM，不污染正文/统计/导出/撤销栈 -->
    <div
      v-if="lexiconVisible"
      ref="lexPopRef"
      class="lex-pop"
      :style="lexiconPopStyle"
      data-role="inline-lexicon-pop"
      role="listbox"
      aria-label="本地词库补全候选"
      @mousedown.prevent
    >
      <div class="lex-pop-head">
        <span>本地词库</span>
        <span class="lex-pop-hint">Tab 采纳 · ↑↓ 切换 · Esc 关闭</span>
      </div>
      <button
        v-for="(c, i) in lexiconCandidates"
        :key="c.word"
        type="button"
        class="lex-item"
        :class="{ active: i === lexiconIndex }"
        :data-word="c.word"
        role="option"
        :aria-selected="i === lexiconIndex"
        @mouseenter="lexiconIndex = i"
        @click="acceptLexicon(c)"
      >
        <span class="lex-word">{{ c.prefix }}<b>{{ c.insert }}</b></span>
        <span class="lex-src">{{ sourceLabel(c.source) }}</span>
      </button>
    </div>

    <!-- 首次开启说明（纯本地功能，不发送正文） -->
    <div
      v-if="lexiconHelpOpen"
      class="modal-mask"
      data-role="inline-lexicon-help"
      @click.self="closeLexiconHelp"
    >
      <div class="modal" style="width: 500px">
        <h3>开启词组补全（本地词库）</h3>
        <div class="lex-help-body">
          <p>
            根据本书的<b>人物卡</b>（姓名、别名、势力）、<b>小说节点</b>（关联人物 / 道具 / 伏笔与关键词）和<b>已写正文</b>，
            在你输入时提示人名、地名、术语与高频短词组。
          </p>
          <p class="lex-help-safe">
            <b>完全在本机运行</b>：不调用 AI、不联网、不发送正文，不产生任何费用。
          </p>
          <ul class="lex-help-keys">
            <li>输入到词条前缀时，光标下方出现候选；<b>Tab</b> 采纳当前候选（没有候选时仍按原行为插入缩进）；</li>
            <li><b>↑ / ↓</b> 切换候选，<b>Esc</b> 或继续输入即关闭，也可以直接点击候选；</li>
            <li>中文输入法拼写过程中不会弹出；切换章节、失焦或移动光标会自动收起。</li>
          </ul>
        </div>
        <div class="actions">
          <button class="btn" data-action="inline-lexicon-help-cancel" @click="closeLexiconHelp">取消</button>
          <button class="btn primary" data-action="inline-lexicon-enable-confirm" @click="confirmEnableLexicon">开启</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick, type CSSProperties } from 'vue'
import {
  htmlToPlain,
  plainToHtml,
  proofreadText,
  buildInlineLexicon,
  matchInlineLexicon,
  type InlineLexicon,
  type InlineLexiconMatch,
  type InlineLexiconSource,
} from '@inkforge/core'
import { useStore } from '../store'

const props = defineProps<{
  contentStyle?: CSSProperties
  placeholder?: string
}>()
const emit = defineEmits<{ change: [plain: string] }>()

const store = useStore()
const editorRef = ref<HTMLDivElement | null>(null)
const isEmpty = ref(true)
const fontSel = ref('')
const colorSel = ref('#e05252')
const composing = ref(false)

const fonts = ['宋体', '仿宋', '黑体', '楷体', '微软雅黑', '思源宋体', '霞鹜文楷', 'Times New Roman', 'Georgia', 'Arial']

let savedRange: Range | null = null
let suppress = false

// ---- 本地词库补全（L0，纯本地，不联网、不调用 AI） ----
const LEX_ENABLED_KEY = 'inkforge.inlineLexicon.enabled'
const LEX_ACK_KEY = 'inkforge.inlineLexicon.ack'
const LEX_SOURCE_LABELS: Record<InlineLexiconSource, string> = {
  character: '人物',
  alias: '别名',
  faction: '势力',
  'node-link': '节点关联',
  'node-keyword': '节点关键词',
  phrase: '高频词',
  english: '英文词',
}

const lexiconEnabled = ref(localStorage.getItem(LEX_ENABLED_KEY) === '1')
const lexiconHelpOpen = ref(false)
const lexiconVisible = ref(false)
const lexiconCandidates = ref<InlineLexiconMatch[]>([])
const lexiconIndex = ref(0)
const lexiconPopStyle = ref<CSSProperties>({ left: '0px', top: '0px' })
const lexiconSize = ref(0)
const lexiconTruncated = ref(false)
const lexPopRef = ref<HTMLDivElement | null>(null)

const lexiconSummary = computed(() => {
  if (!lexiconEnabled.value) return ''
  const n = lexiconSize.value
  return `本地词库 ${n} 词${lexiconTruncated.value ? '（已取前 40 万字）' : ''}`
})

let lexicon: InlineLexicon | null = null
let lexiconTimer: ReturnType<typeof setTimeout> | null = null
// 采纳候选后触发的那次 onInput 不再立刻弹出下一个候选
let suppressLexiconOnce = false

function sourceLabel(s: InlineLexiconSource): string {
  return LEX_SOURCE_LABELS[s] || ''
}

function buildLexiconNow() {
  if (lexiconTimer) {
    clearTimeout(lexiconTimer)
    lexiconTimer = null
  }
  if (!lexiconEnabled.value) {
    lexicon = null
    lexiconSize.value = 0
    lexiconTruncated.value = false
    return
  }
  const book = store.currentBook
  if (!book) {
    lexicon = null
    lexiconSize.value = 0
    lexiconTruncated.value = false
    return
  }
  const chapters: Array<{ title: string; content: string }> = []
  for (const v of book.volumes) {
    for (const ch of v.chapters) {
      if (ch.content) chapters.push({ title: ch.title || '', content: ch.content })
    }
  }
  const characters = store.bookCharacters.map((c) => ({
    name: c.name,
    aliases: c.aliases || [],
    faction: c.faction || '',
  }))
  const storyNodes = store.bookStoryNodes.map((n) => ({
    title: n.title,
    keyPoints: (n.keyPoints || []).map((k) => ({ text: k.text, keywords: k.keywords || [] })),
    links: (n.links || []).map((l) => ({ name: l.name, note: l.note || '' })),
  }))
  try {
    lexicon = buildInlineLexicon({ characters, storyNodes, chapters })
    lexiconSize.value = lexicon.entries.length
    lexiconTruncated.value = lexicon.truncated
  } catch {
    lexicon = null
    lexiconSize.value = 0
    lexiconTruncated.value = false
  }
}

function scheduleLexiconRebuild(delay = 200) {
  if (!lexiconEnabled.value) return
  if (lexiconTimer) clearTimeout(lexiconTimer)
  lexiconTimer = setTimeout(() => {
    lexiconTimer = null
    buildLexiconNow()
    // 词库换了，当前候选可能已失效
    hideLexicon()
  }, delay)
}

function enableLexicon() {
  lexiconEnabled.value = true
  localStorage.setItem(LEX_ENABLED_KEY, '1')
  buildLexiconNow()
}

function toggleLexicon() {
  if (lexiconEnabled.value) {
    lexiconEnabled.value = false
    localStorage.setItem(LEX_ENABLED_KEY, '0')
    lexicon = null
    lexiconSize.value = 0
    lexiconTruncated.value = false
    hideLexicon()
    return
  }
  if (localStorage.getItem(LEX_ACK_KEY) === '1') {
    enableLexicon()
    editorRef.value?.focus()
    return
  }
  lexiconHelpOpen.value = true
}

function closeLexiconHelp() {
  lexiconHelpOpen.value = false
  editorRef.value?.focus()
}

function confirmEnableLexicon() {
  localStorage.setItem(LEX_ACK_KEY, '1')
  lexiconHelpOpen.value = false
  enableLexicon()
  editorRef.value?.focus()
}

function hideLexicon() {
  if (lexiconVisible.value) lexiconVisible.value = false
  if (lexiconCandidates.value.length) lexiconCandidates.value = []
  if (lexiconIndex.value !== 0) lexiconIndex.value = 0
}

/** 从编辑器开头到光标的纯文本末尾（最多 maxChars 字）；无光标/非折叠选区返回 null。 */
function textBeforeCaretInEditor(maxChars = 96): string | null {
  const el = editorRef.value
  const sel = window.getSelection()
  if (!el || !sel || sel.rangeCount === 0) return null
  const r = sel.getRangeAt(0)
  if (!r.collapsed) return null
  if (!el.contains(r.startContainer)) return null
  try {
    const pre = document.createRange()
    pre.selectNodeContents(el)
    pre.setEnd(r.startContainer, r.startOffset)
    const s = pre.toString().replace(/\u200b/g, '')
    return s.slice(-maxChars)
  } catch {
    return null
  }
}

function refreshLexicon() {
  if (!lexiconEnabled.value || composing.value || suppress || !lexicon) {
    hideLexicon()
    return
  }
  const before = textBeforeCaretInEditor(96)
  if (before === null) {
    hideLexicon()
    return
  }
  const matches = matchInlineLexicon(before, lexicon, { maxResults: 5 })
  if (!matches.length) {
    hideLexicon()
    return
  }
  lexiconCandidates.value = matches
  lexiconIndex.value = 0
  lexiconVisible.value = true
  void nextTick(() => positionLexicon())
}

/** 把补全浮层定位到光标下方（相对 .rich-editor 绝对定位，随文档滚动）。 */
function positionLexicon() {
  const el = editorRef.value
  const host = el?.parentElement
  const sel = window.getSelection()
  if (!lexiconVisible.value) return
  if (!el || !host || !sel || sel.rangeCount === 0) {
    hideLexicon()
    return
  }
  const r = sel.getRangeAt(0)
  if (!r.collapsed || !el.contains(r.startContainer)) {
    hideLexicon()
    return
  }
  const caret = r.getBoundingClientRect()
  const hostRect = host.getBoundingClientRect()
  const hostW = host.clientWidth || hostRect.width
  const popW = lexPopRef.value?.offsetWidth || 220
  const popH = lexPopRef.value?.offsetHeight || 110
  let left = caret.left - hostRect.left
  let top = caret.bottom - hostRect.top + 4
  if (!Number.isFinite(left) || !Number.isFinite(top) || (caret.width === 0 && caret.height === 0)) {
    // 空选区在个别环境拿不到 rect：退回编辑区左上角可见位置
    left = 24
    top = 24
  }
  if (left + popW > hostW - 8) left = Math.max(8, hostW - popW - 8)
  if (left < 8) left = 8
  // 编辑区可视范围内放得下就放在光标下方，放不下则翻转到光标上方
  const editor = host.closest('.editor') as HTMLElement | null
  if (editor) {
    const edRect = editor.getBoundingClientRect()
    const minTop = Math.max(4, edRect.top - hostRect.top + 4)
    const maxTop = edRect.bottom - hostRect.top - 8 - popH
    if (top > maxTop) {
      const above = caret.top - hostRect.top - popH - 4
      top = above >= minTop ? above : Math.max(minTop, Math.min(top, maxTop))
    } else if (top < minTop) {
      top = minTop
    }
  } else if (top < 0) {
    top = 0
  }
  lexiconPopStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` }
}

/** 采纳候选：只把补全的剩余文字插入光标处（走原生 insertText，可撤销并写入 store）。 */
function acceptLexicon(c: InlineLexiconMatch) {
  if (!lexiconVisible.value || !c || !c.insert) return
  const before = textBeforeCaretInEditor(96)
  if (before === null || !before.endsWith(c.prefix)) {
    hideLexicon()
    return
  }
  suppressLexiconOnce = true
  insertText(c.insert)
  hideLexicon()
}

function onCompositionStart() {
  composing.value = true
  hideLexicon()
}

function onEditorBlur() {
  hideLexicon()
}

function onWindowResize() {
  if (lexiconVisible.value) {
    positionLexicon()
  }
}

function htmlOfStore(): string {
  const c = store.currentChapter
  if (!c) return ''
  return c.contentHtml || plainToHtml(c.content)
}

/** 从 store 重新载入编辑器（切换章节、一键排版、替换、恢复历史、云端合并后调用）。 */
function reload() {
  hideLexicon()
  const el = editorRef.value
  if (!el) return
  suppress = true
  el.innerHTML = htmlOfStore()
  suppress = false
  savedRange = null
  isEmpty.value = !(el.textContent || '').replace(/\u200b/g, '').trim()
  emit('change', store.currentChapter?.content || '')
  refreshProofHighlights()
  scheduleLexiconRebuild(160)
}

/** 若 store 的正文比编辑器新（其它窗口/同步写入），无焦点时同步过来。 */
function syncIfStale() {
  const el = editorRef.value
  if (!el) return
  const c = store.currentChapter
  if (!c) return
  const currentPlain = htmlToPlain(el.innerHTML)
  if (currentPlain === c.content) {
    // 纯文本一致时，也检查富文本格式是否被外部更新（如恢复历史版本）
    const curHtml = hasFormat(el.innerHTML) ? el.innerHTML : undefined
    if (curHtml === c.contentHtml) return
    if (!hasFormat(el.innerHTML) && !c.contentHtml) return
  }
  if (document.activeElement === el) return
  reload()
}

function hasFormat(html: string): boolean {
  return /<(b|strong|i|em|u|span|font)\b/i.test(html)
}

function onInput() {
  if (suppress) return
  const el = editorRef.value
  if (!el) return
  const html = el.innerHTML
  const plain = htmlToPlain(html)
  isEmpty.value = plain.trim().length === 0
  // 只有出现行内格式标签时才保存富文本；否则走纯文本路径，保证导出/统计行为与旧稿一致
  store.updateContent(plain, hasFormat(html) ? html : '')
  emit('change', plain)
  refreshProofHighlights()
  // 本地词库补全：采纳候选后的那次 input 不刷新；输入法合成中不弹
  if (suppressLexiconOnce) {
    suppressLexiconOnce = false
    hideLexicon()
  } else if (composing.value) {
    hideLexicon()
  } else {
    refreshLexicon()
  }
}

function onCompositionEnd() {
  composing.value = false
  onInput()
}

function onKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void store.flushPersist()
    return
  }
  if (lexiconVisible.value && !e.isComposing) {
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const c = lexiconCandidates.value[lexiconIndex.value]
      if (c) {
        e.preventDefault()
        acceptLexicon(c)
        return
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      hideLexicon()
      return
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const n = lexiconCandidates.value.length
      if (n > 1) {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        lexiconIndex.value = (lexiconIndex.value + step + n) % n
        void nextTick(() => positionLexicon())
        return
      }
    }
  }
  // 让 Ctrl+B / I / U 走浏览器原生行为（contenteditable 已支持），但确保光标在编辑区内
  if (e.key === 'Tab') {
    // Tab 不跳出编辑区：没有候选时插入两个全角空格缩进
    e.preventDefault()
    insertText('　　')
  }
}

function onPaste(e: ClipboardEvent) {
  // 只接受纯文本，避免从网页粘贴带样式/脚本的 HTML 污染正文
  const text = e.clipboardData?.getData('text/plain')
  if (text === undefined) return
  e.preventDefault()
  insertText(text)
}

function insertText(text: string) {
  document.execCommand('insertText', false, text)
  onInput()
}

function insertDivider() {
  restoreSelection()
  document.execCommand('insertHTML', false, '<div>＊　＊　＊</div>')
  onInput()
}

/** 供外部（小说节点窗口）把选中的细纲文本插入当前光标处；没有光标时追加到末尾。 */
function insertExternalText(text: string) {
  const el = editorRef.value
  if (!el || !text) return
  el.focus()
  const sel = window.getSelection()
  let range: Range | null = null
  if (savedRange && el.contains(savedRange.commonAncestorContainer)) range = savedRange.cloneRange()
  else if (sel && sel.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    range = sel.getRangeAt(0).cloneRange()
  }
  if (!range) {
    range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
  }
  range.deleteContents()
  const frag = document.createDocumentFragment()
  const parts = text.replace(/\r\n/g, '\n').split('\n')
  parts.forEach((part, i) => {
    if (i > 0) frag.appendChild(document.createElement('br'))
    if (part) frag.appendChild(document.createTextNode(part))
  })
  const last = frag.lastChild
  range.insertNode(frag)
  if (last) {
    range.setStartAfter(last)
    range.collapse(true)
  } else {
    range.collapse(false)
  }
  if (sel) {
    sel.removeAllRanges()
    sel.addRange(range)
  }
  savedRange = range.cloneRange()
  onInput()
}

function saveSelection() {
  const el = editorRef.value
  if (!el) return
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return
  const r = sel.getRangeAt(0)
  if (el.contains(r.commonAncestorContainer)) savedRange = r.cloneRange()
}

/** 当前有效的选中范围：优先编辑器内的实时选区，其次最近一次保存的选区（点工具栏后仍保留）。 */
function currentSelectedRange(): Range | null {
  const el = editorRef.value
  if (!el) return null
  const sel = window.getSelection()
  if (sel && sel.rangeCount) {
    const r = sel.getRangeAt(0)
    if (el.contains(r.commonAncestorContainer) && !r.collapsed) return r.cloneRange()
  }
  if (savedRange && !savedRange.collapsed && el.contains(savedRange.commonAncestorContainer)) {
    return savedRange.cloneRange()
  }
  return null
}

/** 读取正文中选中的纯文本（供选区润色）。 */
function getSelectedText(): string {
  const r = currentSelectedRange()
  if (!r) return ''
  return r.toString().replace(/\u200b/g, '')
}

/** 用新文本替换最近选中的正文（供确认局部润色）；替换后触发 onInput 写回 store。 */
function replaceSelectedText(text: string): boolean {
  const el = editorRef.value
  const r = currentSelectedRange()
  if (!el || !r) return false
  el.focus()
  const sel = window.getSelection()
  if (sel) {
    sel.removeAllRanges()
    sel.addRange(r)
  }
  let ok = false
  try {
    ok = document.execCommand('insertText', false, text)
  } catch {
    ok = false
  }
  if (!ok) {
    r.deleteContents()
    const node = document.createTextNode(text)
    r.insertNode(node)
    r.setStartAfter(node)
    r.collapse(true)
    if (sel) {
      sel.removeAllRanges()
      sel.addRange(r)
    }
  }
  savedRange = null
  onInput()
  return true
}

// ---- 错字与人物名纠错：CSS Custom Highlight API 波浪线（不改动 DOM / 正文格式） ----
type HighlightRegistry = {
  set: (name: string, highlight: unknown) => void
  delete: (name: string) => void
}
interface CharPos {
  node: Text
  offset: number
}

function highlightRegistry(): HighlightRegistry | null {
  const css = (globalThis as unknown as { CSS?: { highlights?: HighlightRegistry } }).CSS
  return css?.highlights ?? null
}
function highlightCtor(): (new (...ranges: Range[]) => unknown) | null {
  const H = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  return typeof H === 'function' ? H : null
}
function countNewlinesBefore(text: string, pos: number): number {
  let n = 0
  const end = Math.max(0, Math.min(pos, text.length))
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) n++
  }
  return n
}
/** 收集编辑器内所有文字节点字符（忽略 \n，换行由 <br>/块级标签体现）。 */
function collectDomChars(): { text: string; positions: CharPos[] } {
  const positions: CharPos[] = []
  let text = ''
  const el = editorRef.value
  if (!el) return { text, positions }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let n = walker.nextNode()
  while (n) {
    const t = n as Text
    const v = t.nodeValue || ''
    for (let i = 0; i < v.length; i++) {
      const ch = v[i]
      if (ch === '\n' || ch === '\r') continue
      text += ch
      positions.push({ node: t, offset: i })
    }
    n = walker.nextNode()
  }
  return { text, positions }
}
/** 若 DOM 文字与 store 正文（去换行）一致，返回字符位置映射；否则返回 null（避免错位改动）。 */
function buildTextMap(plainText: string): { positions: CharPos[] } | null {
  const collected = collectDomChars()
  const expected = plainText.replace(/[\r\n]/g, '')
  if (collected.text !== expected) return null
  return { positions: collected.positions }
}
function characterNames(): string[] {
  const names: string[] = []
  for (const c of store.bookCharacters) {
    if (c.name) names.push(c.name)
    for (const a of c.aliases || []) if (a) names.push(a)
  }
  return names
}
function refreshProofHighlights() {
  const reg = highlightRegistry()
  const H = highlightCtor()
  if (!reg || !H) return
  try {
    reg.delete('proof-typo')
    reg.delete('proof-character')
  } catch {
    /* 忽略 */
  }
  const text = store.currentChapter?.content || ''
  if (!text) return
  const hits = proofreadText(text, { characterNames: characterNames() })
  if (!hits.length) return
  const map = buildTextMap(text)
  if (!map) return
  const typoRanges: Range[] = []
  const charRanges: Range[] = []
  for (const h of hits) {
    if (h.wrong.includes('\n') || h.wrong.includes('\r')) continue
    const startIdx = h.start - countNewlinesBefore(text, h.start)
    const endIdx = h.end - countNewlinesBefore(text, h.end)
    if (startIdx < 0 || endIdx > map.positions.length || endIdx <= startIdx) continue
    const p1 = map.positions[startIdx]
    const p2 = map.positions[endIdx - 1]
    try {
      const range = document.createRange()
      range.setStart(p1.node, p1.offset)
      range.setEnd(p2.node, p2.offset + 1)
      ;(h.kind === 'character' ? charRanges : typoRanges).push(range)
    } catch {
      /* 忽略单个失效范围 */
    }
  }
  try {
    if (typoRanges.length) reg.set('proof-typo', new H(...typoRanges))
    if (charRanges.length) reg.set('proof-character', new H(...charRanges))
  } catch {
    /* 浏览器不支持时仅不显示波浪线，弹窗仍可用 */
  }
}

/** 按正文纯文本偏移替换（用于纠错确认）；保留偏移外的富文本格式，映射不一致时返回 false。 */
function replacePlainRange(start: number, end: number, expected: string): boolean {
  const el = editorRef.value
  if (!el) return false
  const text = store.currentChapter?.content || ''
  if (start < 0 || end > text.length || start >= end) return false
  if (text.slice(start, end).includes('\n')) return false
  const map = buildTextMap(text)
  if (!map) return false
  const startIdx = start - countNewlinesBefore(text, start)
  const endIdx = end - countNewlinesBefore(text, end)
  if (startIdx < 0 || endIdx > map.positions.length || endIdx <= startIdx) return false
  const p1 = map.positions[startIdx]
  const p2 = map.positions[endIdx - 1]
  const range = document.createRange()
  try {
    range.setStart(p1.node, p1.offset)
    range.setEnd(p2.node, p2.offset + 1)
  } catch {
    return false
  }
  el.focus()
  const sel = window.getSelection()
  if (sel) {
    sel.removeAllRanges()
    sel.addRange(range)
  }
  let ok = false
  try {
    ok = document.execCommand('insertText', false, expected)
  } catch {
    ok = false
  }
  if (!ok) {
    try {
      range.deleteContents()
      const node = document.createTextNode(expected)
      range.insertNode(node)
      range.setStartAfter(node)
      range.collapse(true)
      if (sel) {
        sel.removeAllRanges()
        sel.addRange(range)
      }
      ok = true
    } catch {
      return false
    }
  }
  savedRange = null
  onInput()
  return ok
}

function restoreSelection() {
  const el = editorRef.value
  if (!el) return
  if (savedRange && el.contains(savedRange.commonAncestorContainer)) {
    el.focus()
    const sel = window.getSelection()
    if (sel) {
      sel.removeAllRanges()
      try {
        sel.addRange(savedRange)
      } catch {
        /* 忽略失效的 range */
      }
    }
    return
  }
  el.focus()
}

function exec(cmd: string, value?: string) {
  restoreSelection()
  try {
    document.execCommand('styleWithCSS', false, 'true')
  } catch {
    /* 忽略 */
  }
  try {
    document.execCommand(cmd, false, value)
  } catch {
    /* 忽略 */
  }
  editorRef.value?.focus()
  saveSelection()
  onInput()
}

function onFont(e: Event) {
  const v = (e.target as HTMLSelectElement).value
  fontSel.value = v
  if (!v) return
  exec('fontName', v)
}
function onColor(e: Event) {
  const v = (e.target as HTMLInputElement).value
  colorSel.value = v
  exec('foreColor', v)
}

watch(
  () => store.currentChapterId,
  async () => {
    await nextTick()
    reload()
  }
)
watch(
  () => store.bookCharacters.map((c) => `${c.name}|${(c.aliases || []).join(',')}`).join(';'),
  () => refreshProofHighlights()
)
// 人物卡 / 小说节点 / 当前书变化时，防抖重建本地词库（切章与 reload 也会触发）
const lexiconSourceSig = computed(() => {
  const chars = store.bookCharacters
    .map((c) => `${c.name}|${(c.aliases || []).join(',')}|${c.faction || ''}`)
    .join(';')
  const nodes = store.bookStoryNodes
    .map(
      (n) =>
        `${n.title}|${(n.links || []).map((l) => l.name).join(',')}|${(n.keyPoints || [])
          .map((k) => (k.keywords || []).join(','))
          .join(',')}`,
    )
    .join(';')
  return `${store.currentBookId || ''}|${chars}|${nodes}`
})
watch(lexiconSourceSig, () => scheduleLexiconRebuild(220))
watch(lexiconEnabled, (on) => {
  if (on) {
    if (!lexicon) buildLexiconNow()
  } else {
    lexicon = null
    lexiconSize.value = 0
    lexiconTruncated.value = false
    hideLexicon()
  }
})

function onSelectionChange() {
  saveSelection()
  if (!lexiconVisible.value) return
  const el = editorRef.value
  const sel = window.getSelection()
  if (!el || !sel || sel.rangeCount === 0) {
    hideLexicon()
    return
  }
  const r = sel.getRangeAt(0)
  if (!r.collapsed || !el.contains(r.startContainer)) {
    hideLexicon()
    return
  }
  const active = lexiconCandidates.value[lexiconIndex.value]
  const before = textBeforeCaretInEditor(96)
  if (!active || before === null || !before.endsWith(active.prefix)) hideLexicon()
}

let onSelChange: (() => void) | undefined
onMounted(() => {
  reload()
  onSelChange = onSelectionChange
  document.addEventListener('selectionchange', onSelChange)
  window.addEventListener('resize', onWindowResize)
})
onUnmounted(() => {
  if (onSelChange) document.removeEventListener('selectionchange', onSelChange)
  window.removeEventListener('resize', onWindowResize)
  if (lexiconTimer) {
    clearTimeout(lexiconTimer)
    lexiconTimer = null
  }
  const reg = highlightRegistry()
  if (reg) {
    try {
      reg.delete('proof-typo')
      reg.delete('proof-character')
    } catch {
      /* 忽略 */
    }
  }
})

defineExpose({
  reload,
  syncIfStale,
  insertExternalText,
  getSelectedText,
  replaceSelectedText,
  replacePlainRange,
  refreshProofHighlights,
  focusEditor: () => editorRef.value?.focus(),
})
</script>
