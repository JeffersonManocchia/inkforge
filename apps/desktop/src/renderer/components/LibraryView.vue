<template>
  <div class="library">
    <div class="lib-topbar">
      <span class="brand">墨铸</span>
      <span class="section-label">我的书架</span>
      <span class="hint">共 {{ store.books.length }} 本书</span>
      <div class="spacer" style="flex:1"></div>
      <select v-model="theme" class="btn sm theme-select" title="界面配色">
        <option value="light">默认</option>
        <option value="night">夜间</option>
        <option value="eye">护眼</option>
        <option value="paper">羊皮纸</option>
      </select>
      <button class="btn primary" @click="openCreate">+ 新建书籍</button>
    </div>

    <div class="lib-body">
      <div class="lib-grid">
        <div v-for="b in sortedBooks" :key="b.id" class="book-card" :class="{ current: b.id === store.currentBookId }">
          <div class="book-cover" :style="{ background: coverColor(b) }">
            <span>{{ b.title.slice(0, 1) || '书' }}</span>
          </div>
          <div class="book-info">
            <div class="book-title-row">
              <b class="book-title-text" :title="b.title">{{ b.title }}</b>
              <span v-if="b.id === store.currentBookId" class="chip">当前</span>
            </div>
            <div class="hint">{{ b.author || '作者' }} · {{ fmtNum(bookWords(b)) }} 字 · {{ chapterCount(b) }} 章</div>
            <div v-if="b.targetWords" class="book-target">
              <div class="progress"><i :style="{ width: bookPct(b) + '%' }"></i></div>
              <div class="hint">
                目标 {{ fmtNum(b.targetWords) }} 字 · 还差 {{ fmtNum(Math.max(0, b.targetWords - bookWords(b))) }} 字（{{ bookPct(b) }}%）
              </div>
            </div>
            <div v-else class="hint">未设目标字数</div>
            <div class="hint">{{ fmtDate(b.updatedAt) }} 更新 · {{ b.volumes.length }} 卷</div>
            <div class="row book-actions">
              <button class="btn primary sm" @click="openBook(b.id)">
                {{ b.id === store.currentBookId ? '继续写作' : '打开' }}
              </button>
              <button class="btn sm" @click="openEdit(b)">设置</button>
              <button class="btn sm danger" @click="confirmDelete(b)">删除</button>
            </div>
          </div>
        </div>

        <div class="book-card new-card" @click="openCreate">
          <div class="book-cover plus">＋</div>
          <div class="book-info">
            <b>新建书籍</b>
            <div class="hint">设置书名、作者与预设字数</div>
          </div>
        </div>
      </div>
      <div v-if="!store.books.length" class="hint" style="padding: 24px 4px">
        书架还是空的，点击「+ 新建书籍」开始你的第一本书。
      </div>
    </div>

    <div v-if="dialogOpen" class="modal-mask" @click.self="dialogOpen = false">
      <div class="modal" style="width: 480px">
        <h3>{{ editingId ? '书籍设置' : '新建书籍' }}</h3>
        <div class="field">
          <label>书名</label>
          <input v-model="form.title" placeholder="例如：我的新书" @keyup.enter="submit" />
        </div>
        <div class="field">
          <label>作者</label>
          <input v-model="form.author" placeholder="笔名" @keyup.enter="submit" />
        </div>
        <div class="field">
          <label>预设字数（目标字数，可留空不设）</label>
          <input type="number" v-model.number="form.targetWords" min="0" step="1000" placeholder="例如 1000000" />
        </div>
        <div class="row wrap" style="gap:6px; margin:-2px 0 10px">
          <button v-for="p in targetPresets" :key="p" class="btn sm" @click="form.targetWords = p">
            {{ p >= 10000 ? p / 10000 + ' 万字' : p + ' 字' }}
          </button>
          <button class="btn sm" @click="form.targetWords = 0">不设目标</button>
        </div>
        <div class="field">
          <label>简介（可选）</label>
          <textarea v-model="form.description" style="min-height: 70px"></textarea>
        </div>
        <div class="actions">
          <button class="btn" @click="dialogOpen = false">取消</button>
          <button class="btn primary" @click="submit">{{ editingId ? '保存' : '创建并打开' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed } from 'vue'
import { countChineseWords, type Book } from '@inkforge/core'
import { useStore } from '../store'

type Theme = 'light' | 'night' | 'eye' | 'paper'
const store = useStore()
const props = defineProps<{ theme: Theme }>()
const emit = defineEmits<{ open: []; 'update:theme': [Theme] }>()
const theme = computed({
  get: () => props.theme,
  set: (v: Theme) => emit('update:theme', v),
})

const targetPresets = [100000, 300000, 500000, 1000000, 2000000]

const sortedBooks = computed(() => [...store.books].sort((a, b) => b.updatedAt - a.updatedAt))
const palette = ['#4f7cff', '#e05a5a', '#3aa675', '#b06ad4', '#d99a2b', '#2c9bb5']
function coverColor(b: Book) {
  let h = 0
  for (let i = 0; i < b.id.length; i++) h = (h * 31 + b.id.charCodeAt(i)) >>> 0
  return palette[h % palette.length]
}
function bookWords(b: Book) {
  let n = 0
  for (const v of b.volumes) for (const c of v.chapters) n += countChineseWords(c.content)
  return n
}
function chapterCount(b: Book) {
  return b.volumes.reduce((n, v) => n + v.chapters.length, 0)
}
function bookPct(b: Book) {
  if (!b.targetWords) return 0
  return Math.min(100, Math.round((bookWords(b) / b.targetWords) * 100))
}
function fmtNum(n: number) {
  return n.toLocaleString('zh-CN')
}
function fmtDate(ts: number) {
  const d = new Date(ts)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function openBook(id: string) {
  store.openBook(id)
  emit('open')
}

// ---- 新建 / 设置弹窗 ----
const dialogOpen = ref(false)
const editingId = ref('')
const form = reactive({ title: '', author: '', targetWords: 0, description: '' })

function openCreate() {
  editingId.value = ''
  form.title = ''
  form.author = '作者'
  form.targetWords = 0
  form.description = ''
  dialogOpen.value = true
}
function openEdit(b: Book) {
  editingId.value = b.id
  form.title = b.title
  form.author = b.author
  form.targetWords = b.targetWords ?? 0
  form.description = b.description ?? ''
  dialogOpen.value = true
}
function submit() {
  const title = form.title.trim() || '未命名书籍'
  const targetWords = form.targetWords && form.targetWords > 0 ? Math.round(form.targetWords) : undefined
  if (editingId.value) {
    store.updateBook(editingId.value, {
      title,
      author: form.author.trim() || '作者',
      targetWords,
      description: form.description.trim() || undefined,
    })
    dialogOpen.value = false
    return
  }
  const b = store.createBook(title, form.author.trim() || '作者', {
    targetWords,
    description: form.description.trim() || undefined,
  })
  dialogOpen.value = false
  emit('open')
  void b
}
function confirmDelete(b: Book) {
  const ok = window.confirm(
    `确定删除《${b.title}》吗？\n该书的章节、人物、大纲、灵感随笔等全部内容都会被删除，此操作不可撤销。`
  )
  if (!ok) return
  store.deleteBook(b.id)
}
</script>
