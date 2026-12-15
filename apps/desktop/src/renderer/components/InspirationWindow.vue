<template>
  <div class="insp-window">
    <aside class="insp-side">
      <div class="row" style="margin-bottom:8px">
        <span class="sec-title" style="margin:0">灵感随笔（{{ store.bookInspirations.length }}）</span>
        <div class="spacer" style="flex:1"></div>
        <button class="btn primary sm" @click="createNote">+ 新灵感</button>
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
        <div v-if="!filtered.length" class="hint" style="padding:14px">
          {{ store.bookInspirations.length ? '没有匹配的灵感。' : '还没有灵感随笔。点击「+ 新灵感」随手记下设定、桥段或一句话。' }}
        </div>
      </div>
    </aside>

    <section class="insp-main">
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { countChineseWords } from '@inkforge/core'
import { useStore } from '../store'

const store = useStore()
const selectedId = ref('')
const query = ref('')

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return store.bookInspirations
  return store.bookInspirations.filter((n) =>
    [n.title, n.content, n.tags.join(' ')].join(' ').toLowerCase().includes(q)
  )
})
const current = computed(() => store.bookInspirations.find((n) => n.id === selectedId.value) ?? null)
const wordCount = computed(() => (current.value ? countChineseWords(current.value.content) : 0))

watch(
  () => store.bookInspirations.map((n) => n.id).join(','),
  () => {
    if (selectedId.value && !store.bookInspirations.some((n) => n.id === selectedId.value)) {
      selectedId.value = ''
    }
    if (!selectedId.value && store.bookInspirations.length) {
      selectedId.value = store.bookInspirations[0].id
    }
  },
  { immediate: true }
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
</script>
