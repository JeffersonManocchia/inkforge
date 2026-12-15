<template>
  <div class="modal-mask" @click.self="$emit('close')">
    <div class="modal" style="width: 820px; max-width: 94vw">
      <div class="row">
        <h3 style="margin: 0">时光机 · 历史版本</h3>
        <span class="hint">{{ chapterTitle }} · 共 {{ store.chapterHistory.length }} 个版本（每章最多保留 40 个）</span>
        <div class="spacer"></div>
        <button class="btn sm" @click="snapshot">立即创建快照</button>
        <button class="btn sm" @click="$emit('close')">关闭</button>
      </div>
      <div class="hist-layout">
        <div class="hist-list">
          <div
            v-for="v in store.chapterHistory"
            :key="v.id"
            class="hist-item"
            :class="{ active: selectedId === v.id }"
            @click="selectedId = v.id"
          >
            <div class="row">
              <b>{{ v.label }}</b>
              <span class="hist-badge">{{ v.words }} 字</span>
            </div>
            <div class="hint">{{ fmt(v.createdAt) }}</div>
          </div>
          <div v-if="!store.chapterHistory.length" class="hint" style="padding: 10px; line-height: 1.7">
            暂无历史版本。系统会在每次大改动（排版/替换/恢复/云端合并）前与每 5 分钟自动创建快照，也可以点击「立即创建快照」。
          </div>
        </div>
        <div class="hist-preview">
          <template v-if="cur">
            <div class="row" style="margin-bottom: 8px">
              <b>{{ cur.label }}</b>
              <span class="hint">{{ fmt(cur.createdAt) }} · {{ cur.words }} 字</span>
              <div class="spacer"></div>
              <button class="btn sm primary" @click="restore">恢复此版本</button>
              <button class="btn sm danger" @click="remove">删除</button>
            </div>
            <pre class="hist-text">{{ cur.content || '（空）' }}</pre>
          </template>
          <div v-else class="hint" style="padding: 12px">左侧选择一个版本查看内容。</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useStore } from '../store'

const emit = defineEmits<{ close: []; restored: [] }>()
const store = useStore()
const selectedId = ref('')

const chapterTitle = computed(() => store.currentChapter?.title || '未选择章节')
const cur = computed(() => store.chapterHistory.find((v) => v.id === selectedId.value) ?? null)

watch(
  () => store.chapterHistory.map((v) => v.id).join(','),
  () => {
    if (!store.chapterHistory.some((v) => v.id === selectedId.value)) {
      selectedId.value = store.chapterHistory[0]?.id ?? ''
    }
  },
  { immediate: true }
)

function fmt(ts: number) {
  const d = new Date(ts)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
function snapshot() {
  const v = store.snapshotCurrent('手动快照')
  if (!v) {
    window.alert('当前章节还没有内容，无法创建快照。')
    return
  }
  selectedId.value = v.id
}
function restore() {
  if (!cur.value) return
  if (!window.confirm(`确定把当前章节恢复到「${cur.value.label}」（${fmt(cur.value.createdAt)}）吗？\n恢复前会自动为当前内容再存一份快照，不会丢失现有内容。`)) return
  const ok = store.restoreVersion(cur.value.id)
  if (ok) {
    emit('restored')
    window.setTimeout(() => emit('close'), 60)
  }
}
function remove() {
  if (!cur.value) return
  if (!window.confirm('确定删除这个历史版本吗？此操作不可撤销。')) return
  store.removeVersion(cur.value.id)
}
</script>
