<template>
  <div class="win-shell" :data-theme="theme">
    <div class="win-header">
      <span class="brand">墨铸</span>
      <span class="win-title">{{ title }}</span>
      <div class="spacer" style="flex:1"></div>
      <span class="hint">{{ autoSaveText }}</span>
      <select v-model="theme" class="mini-select" title="界面配色">
        <option value="light">默认</option>
        <option value="night">夜间</option>
        <option value="eye">护眼</option>
        <option value="paper">羊皮纸</option>
      </select>
      <button class="btn sm" @click="closeWindow">关闭</button>
    </div>
    <div v-if="ready" class="win-content">
      <OutlineEditor
        v-if="kind === 'outline' || kind === 'mindmap'"
        :initial-mode="kind === 'mindmap' ? 'mindmap' : 'outline'"
      />
      <CharacterWorkspace v-else-if="kind === 'characters'" />
      <InspirationWindow v-else-if="kind === 'notes'" />
      <StoryNodesWindow v-else-if="kind === 'storynodes'" />
      <AiQuotaWindow v-else-if="kind === 'ai'" />
      <div v-else class="names-window">
        <NameGenerator wide />
      </div>
    </div>
    <div v-else class="hint" style="padding: 24px">正在载入草稿…</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useStore } from './store'
import OutlineEditor from './components/OutlineEditor.vue'
import CharacterWorkspace from './components/CharacterWorkspace.vue'
import NameGenerator from './components/NameGenerator.vue'
import InspirationWindow from './components/InspirationWindow.vue'
import StoryNodesWindow from './components/StoryNodesWindow.vue'
import AiQuotaWindow from './components/AiQuotaWindow.vue'

type Theme = 'light' | 'night' | 'eye' | 'paper'
const params = new URLSearchParams(window.location.search)
const kind = params.get('win') || 'outline'
const initTheme = params.get('theme')
const theme = ref<Theme>(
  initTheme === 'night' || initTheme === 'eye' || initTheme === 'paper' ? initTheme : 'light'
)

const store = useStore()
const ready = ref(false)
const title = computed(() => {
  switch (kind) {
    case 'outline':
      return '大纲编辑'
    case 'mindmap':
      return '思维导图'
    case 'characters':
      return '人物与关系图'
    case 'names':
      return '取名器'
    case 'notes':
      return '灵感随笔'
    case 'storynodes':
      return '小说节点'
    case 'ai':
      return 'AI 服务与额度'
    default:
      return '独立窗口'
  }
})

const autoSaveText = computed(() => {
  if (store.autoSaveState === 'saving') return '自动保存中…'
  if (store.autoSaveState === 'error') return '自动保存失败'
  if (store.autoSaveState === 'saved' && store.autoSaveAt > 0) return `已保存 ${fmtTime(store.autoSaveAt)}`
  if (store.autoSaveState === 'saved') return '草稿已载入'
  return '自动保存就绪'
})
function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}
function closeWindow() {
  // 先同步落盘当前窗口的最新修改（如节点删除/计时），再关窗口
  store.flushPersistSync()
  window.close()
}

let offProject: (() => void) | undefined
function flush() {
  void store.flushPersist()
}
function flushSync() {
  store.flushPersistSync()
}
function onVisibility() {
  if (document.visibilityState === 'hidden') flush()
}

onMounted(async () => {
  document.title = `墨铸 · ${title.value}`
  await store.hydrate()
  ready.value = true
  offProject = window.inkforge?.onProjectUpdated((raw) => store.applySerialized(raw, { remote: true }))
  window.addEventListener('blur', flush)
  window.addEventListener('beforeunload', flushSync)
  document.addEventListener('visibilitychange', onVisibility)
})
onUnmounted(() => {
  offProject?.()
  window.removeEventListener('blur', flush)
  window.removeEventListener('beforeunload', flushSync)
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>
