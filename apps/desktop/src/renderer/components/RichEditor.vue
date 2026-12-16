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
      @compositionstart="composing = true"
      @compositionend="onCompositionEnd"
    ></div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, nextTick, type CSSProperties } from 'vue'
import { htmlToPlain, plainToHtml, proofreadText } from '@inkforge/core'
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

function htmlOfStore(): string {
  const c = store.currentChapter
  if (!c) return ''
  return c.contentHtml || plainToHtml(c.content)
}

/** 从 store 重新载入编辑器（切换章节、一键排版、替换、恢复历史、云端合并后调用）。 */
function reload() {
  const el = editorRef.value
  if (!el) return
  suppress = true
  el.innerHTML = htmlOfStore()
  suppress = false
  savedRange = null
  isEmpty.value = !(el.textContent || '').replace(/\u200b/g, '').trim()
  emit('change', store.currentChapter?.content || '')
  refreshProofHighlights()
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
  // 让 Ctrl+B / I / U 走浏览器原生行为（contenteditable 已支持），但确保光标在编辑区内
  if (e.key === 'Tab') {
    // Tab 不跳出编辑区：插入两个全角空格缩进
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

let onSelChange: (() => void) | undefined
onMounted(() => {
  reload()
  document.addEventListener('selectionchange', saveSelection)
  onSelChange = saveSelection
})
onUnmounted(() => {
  if (onSelChange) document.removeEventListener('selectionchange', onSelChange)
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
