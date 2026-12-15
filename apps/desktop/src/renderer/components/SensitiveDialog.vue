<template>
  <div class="modal-mask" @click.self="$emit('close')">
    <div class="modal" style="width: 860px; max-width: 94vw">
      <div class="row">
        <h3 style="margin: 0">敏感词检测</h3>
        <span class="hint">内置 {{ builtinCount }} 个通用词 + 自定义 {{ store.sensitiveWords.length }} 个</span>
        <div class="spacer"></div>
        <select v-model="scope" class="mini-select" title="检测范围">
          <option value="chapter">检测当前章节</option>
          <option value="book">检测当前整本书</option>
        </select>
        <button class="btn sm" @click="rescan">重新检测</button>
        <button class="btn sm" @click="$emit('close')">关闭</button>
      </div>

      <div class="sens-summary" :class="{ ok: result.total === 0 }">
        <template v-if="result.total === 0">
          未发现敏感词 ✓（已扫描 {{ fmtNum(scannedWords) }} 字）
        </template>
        <template v-else>
          发现 <b>{{ result.wordCount }}</b> 个敏感词，共命中 <b>{{ result.total }}</b> 处（扫描 {{ fmtNum(scannedWords) }} 字）
        </template>
      </div>

      <div class="sens-layout">
        <div class="sens-hits">
          <div v-if="grouped.length" class="sens-hit-list">
            <div v-for="g in grouped" :key="g.word" class="sens-hit">
              <div class="row">
                <span class="sens-word">{{ g.word }}</span>
                <span class="hint">出现 {{ g.count }} 次</span>
              </div>
              <div v-for="(c, i) in g.contexts" :key="i" class="sens-ctx">{{ c }}</div>
            </div>
          </div>
          <div v-else class="hint" style="padding: 12px">
            当前范围内没有命中内置/自定义敏感词。内置词只覆盖广告引流、低俗擦边、暴力违禁、辱骂等通用类别，
            各平台正式审核规则请在右侧配置词库链接后联网更新。
          </div>
        </div>

        <div class="sens-side">
          <div class="sec-title" style="margin-top: 0">自定义词库</div>
          <div class="field">
            <label>添加敏感词（每行一个，或用逗号/顿号分隔）</label>
            <textarea v-model="newWords" placeholder="例如：&#10;测试词&#10;另一个词"></textarea>
          </div>
          <button class="btn sm primary" @click="addWords">添加到词库</button>

          <div v-if="store.sensitiveWords.length" class="sens-word-list">
            <span v-for="w in store.sensitiveWords" :key="w" class="chip">
              {{ w }}
              <span class="x" title="移除" @click="store.removeSensitiveWord(w)">×</span>
            </span>
          </div>
          <div v-else class="hint" style="margin-top: 8px">还没有自定义敏感词。</div>

          <div class="sec-title">联网更新词库（可选）</div>
          <div class="field">
            <label>词库链接（每行一个，支持 JSON 数组 / {"words":[]} / 每行一个词）</label>
            <textarea v-model="urlText" placeholder="https://example.com/sensitive-words.json" style="min-height: 64px"></textarea>
          </div>
          <div class="row">
            <button class="btn sm" :disabled="fetching" @click="updateOnline">
              {{ fetching ? '正在联网获取…' : '从链接更新词库' }}
            </button>
            <span v-if="onlineMsg" class="hint">{{ onlineMsg }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import {
  BUILTIN_SENSITIVE_WORDS,
  parseSensitiveWordList,
  scanSensitive,
} from '@inkforge/core'
import { useStore } from '../store'

defineEmits<{ close: [] }>()
const store = useStore()
const builtinCount = BUILTIN_SENSITIVE_WORDS.length

const scope = ref<'chapter' | 'book'>('chapter')
const newWords = ref('')
const urlText = ref((store.sensitiveSourceUrls || []).join('\n'))
const fetching = ref(false)
const onlineMsg = ref('')
const tick = ref(0)

const scanText = computed(() => {
  void tick.value
  if (scope.value === 'chapter') return store.currentChapter?.content || ''
  const parts: string[] = []
  for (const b of store.books) {
    for (const v of b.volumes) {
      for (const c of v.chapters) {
        parts.push(`${b.title} / ${c.title}`, c.content)
      }
    }
  }
  return parts.join('\n')
})
const scannedWords = computed(() => scanText.value.length)
const result = computed(() => scanSensitive(scanText.value, store.allSensitiveWords))

const grouped = computed(() => {
  const map = new Map<string, { word: string; count: number; contexts: string[] }>()
  for (const h of result.value.hits) {
    let g = map.get(h.word)
    if (!g) {
      g = { word: h.word, count: 0, contexts: [] }
      map.set(h.word, g)
    }
    g.count++
    if (g.contexts.length < 2) g.contexts.push(h.context)
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count)
})

watch(
  () => store.sensitiveWords.length,
  () => {
    tick.value++
  }
)

function fmtNum(n: number) {
  return n.toLocaleString('zh-CN')
}
function rescan() {
  tick.value++
}
function addWords() {
  const raw = newWords.value
  if (!raw.trim()) return
  const words = raw
    .split(/[\n,，、;；]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 30)
  const added = store.addSensitiveWords(words)
  newWords.value = ''
  if (added === 0) window.alert('这些词已在词库中，无需重复添加。')
}
async function updateOnline() {
  const urls = urlText.value
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!urls.length) {
    window.alert('请先填写至少一个词库链接。')
    return
  }
  store.setSensitiveSourceUrls(urls)
  fetching.value = true
  onlineMsg.value = ''
  let totalAdded = 0
  let parsedTotal = 0
  const errors: string[] = []
  try {
    for (const url of urls) {
      const r = await window.inkforge?.fetchText(url)
      if (!r || !r.ok) {
        errors.push(`${url}：${r?.error || '获取失败'}`)
        continue
      }
      const words = parseSensitiveWordList(r.text)
      parsedTotal += words.length
      totalAdded += store.addSensitiveWords(words)
    }
    if (errors.length && parsedTotal === 0) {
      onlineMsg.value = `更新失败：${errors[0]}`
    } else {
      onlineMsg.value = `解析 ${parsedTotal} 个词，新增 ${totalAdded} 个${errors.length ? `（${errors.length} 个链接失败）` : ''}`
    }
  } catch (err) {
    onlineMsg.value = `更新失败：${String(err)}`
  } finally {
    fetching.value = false
  }
}
</script>
