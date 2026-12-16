<template>
  <div class="name-panel" :class="{ wide }">
    <div class="name-controls">
      <div class="field">
        <label>取名分类</label>
        <select v-model="category">
          <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.label }}</option>
        </select>
      </div>
      <div class="field">
        <label>{{ category === 'person' ? '性别风格' : '子分类' }}</label>
        <select v-model="subCategory">
          <option v-for="s in subOptions" :key="s.id" :value="s.id">{{ s.label }}</option>
        </select>
      </div>
      <div class="field" style="max-width:92px">
        <label>数量</label>
        <select v-model.number="count">
          <option :value="6">6 个</option>
          <option :value="12">12 个</option>
          <option :value="18">18 个</option>
        </select>
      </div>
      <button class="btn primary" @click="roll">换一批</button>
      <label
        class="row name-ai-toggle"
        title="勾选后：除本地名字外，还会调用默认 AI 按相同分类与子分类规则生成同等数量的名字（会产生少量推理费用，免费档模型通常 0 元）"
      >
        <input v-model="aiEnabled" type="checkbox" data-field="ai-names-toggle" />
        <span>AI 取名（同时生成）</span>
      </label>
    </div>
    <div class="hint category-hint">
      {{ currentCategory.hint }}<template v-if="currentSub"> · {{ currentSub.hint }}</template>
      <template v-if="aiEnabled"> · 已开启 AI 取名：将与本地名字同步生成 {{ count }} 个，同样遵循本分类规则</template>
    </div>

    <div class="sec-title" style="margin: 6px 0 4px">
      本地取名（{{ names.length }}）
      <span class="hint">免费、即时生成</span>
    </div>
    <div class="name-list" :class="{ 'name-grid': wide }">
      <div
        v-for="n in names"
        :key="n.full"
        class="name-card"
        :class="{ open: isOpen(n.full) }"
        @mouseenter="hover = n.full"
        @mouseleave="hover = ''"
        @click="toggleExpanded(n.full)"
      >
        <div class="row">
          <span class="full">{{ n.full }}</span>
          <span class="chip">{{ n.subCategoryLabel }}</span>
          <div class="spacer" style="flex:1"></div>
          <button class="btn sm" @click.stop="copy(n.full)">复制</button>
          <button class="btn sm" :class="{ active: isFav(n.full) }" @click.stop="store.toggleFavorite(n)">
            {{ isFav(n.full) ? '★' : '☆' }}
          </button>
        </div>
        <div class="meaning" v-if="isOpen(n.full)">
          <div v-for="(p, i) in n.parts" :key="i" class="name-part">
            <b style="color: var(--accent)">{{ p.text }}</b>
            <span class="part-role">{{ p.role }}</span>
            <span class="part-note">{{ p.note }}</span>
          </div>
          <div v-if="n.chars.length" class="char-row">
            <span v-for="c in n.chars" :key="c.char" class="chip" :title="c.meaning">
              {{ c.char }} · {{ c.imagery }}
            </span>
          </div>
          <div class="name-summary">释义：{{ n.summary }}</div>
        </div>
        <div class="meaning" v-else>
          <span class="hint">悬停或点击查看逐段释义与整体寓意</span>
        </div>
      </div>
    </div>
    <div v-if="!names.length" class="hint">点击「换一批」生成名字。</div>

    <!-- AI 取名：与本地名字同数量、同分类规则 -->
    <div v-if="aiEnabled" class="name-ai-zone" data-role="ai-names-zone">
      <div class="sec-title" style="margin: 12px 0 6px">
        AI 取名（{{ aiNames.length }}<template v-if="aiLoading"> / {{ count }}</template>）
        <span class="ai-tag">AI</span>
        <span v-if="aiLoading" class="hint">正在按「{{ currentCategory.label }} · {{ currentSub?.label }}」生成…</span>
        <span v-else-if="aiProviderHint" class="hint">{{ aiProviderHint }}</span>
        <div class="spacer" style="flex:1"></div>
        <button class="btn sm" :disabled="aiLoading" data-action="ai-names-retry" @click="rollAiNames">
          {{ aiLoading ? '生成中…' : '↻ 重新生成 AI 名字' }}
        </button>
      </div>
      <div v-if="aiError" class="ai-error name-ai-error" data-role="ai-names-error">
        <div>{{ aiError }}</div>
        <div class="row" style="gap: 6px; margin-top: 6px">
          <button class="btn sm" @click="openAiConfig">打开 AI 额度窗口配置</button>
          <button class="btn sm" @click="rollAiNames">重试</button>
        </div>
      </div>
      <div v-if="aiLoading && !aiNames.length" class="hint name-ai-loading">正在调用默认 AI 生成 {{ count }} 个名字，首次或免费档模型可能需要几秒…</div>
      <div v-if="aiNames.length" class="name-list" :class="{ 'name-grid': wide }">
        <div
          v-for="n in aiNames"
          :key="'ai-' + n.full"
          class="name-card ai-name-card"
          :class="{ open: isOpen(n.full) }"
          @mouseenter="hover = n.full"
          @mouseleave="hover = ''"
          @click="toggleExpanded(n.full)"
        >
          <div class="row">
            <span class="full">{{ n.full }}</span>
            <span class="chip">{{ n.subCategoryLabel }}</span>
            <span class="ai-tag">AI</span>
            <div class="spacer" style="flex:1"></div>
            <button class="btn sm" @click.stop="copy(n.full)">复制</button>
            <button class="btn sm" :class="{ active: isFav(n.full) }" @click.stop="store.toggleFavorite(n)">
              {{ isFav(n.full) ? '★' : '☆' }}
            </button>
          </div>
          <div class="meaning" v-if="isOpen(n.full)">
            <div v-for="(p, i) in n.parts" :key="i" class="name-part">
              <b style="color: var(--accent)">{{ p.text }}</b>
              <span class="part-role">{{ p.role }}</span>
              <span class="part-note">{{ p.note }}</span>
            </div>
            <div class="name-summary">释义：{{ n.summary }}</div>
          </div>
          <div class="meaning" v-else>
            <span class="hint">AI 按本地同一分类规则生成 · 悬停或点击查看释义</span>
          </div>
        </div>
      </div>
      <div v-if="!aiLoading && !aiNames.length && !aiError" class="hint">勾选后将与本地名字同步生成。</div>
    </div>

    <div class="sec-title">收藏（{{ store.favoriteNames.length }}）</div>
    <div class="row wrap">
      <span v-for="n in store.favoriteNames" :key="n.full" class="chip fav-chip" :title="n.summary">
        {{ n.full }}<small>· {{ n.subCategoryLabel }}<template v-if="n.tags?.includes('AI')"> · AI</template></small>
        <span class="x" @click="store.toggleFavorite(n)">×</span>
      </span>
      <span v-if="!store.favoriteNames.length" class="hint">点击 ☆ 收藏名字；收藏会随草稿一起保存。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import {
  NAME_CATEGORIES,
  buildAiNamingMessages,
  getCategory,
  parseAiNames,
  type GeneratedName,
} from '@inkforge/core'
import { useStore } from '../store'

defineProps<{ wide?: boolean }>()

const store = useStore()
const categories = NAME_CATEGORIES
const category = ref<string>('person')
const subCategory = ref<string>('n')
const count = ref(6)
const names = ref<GeneratedName[]>([])
const hover = ref('')
const expanded = ref('')

// ---- AI 取名（可选，与本地同步生成同等数量） ----
const aiEnabled = ref(false)
const aiNames = ref<GeneratedName[]>([])
const aiLoading = ref(false)
const aiError = ref('')
const aiProviderHint = ref('')
let aiSeq = 0

const currentCategory = computed(() => getCategory(category.value))
const subOptions = computed(() => currentCategory.value.subCategories)
const currentSub = computed(() => subOptions.value.find((s) => s.id === subCategory.value))

function roll() {
  names.value = store.rollNames(category.value, subCategory.value, 'n', count.value)
  store.setRecentNames(names.value)
  hover.value = ''
  expanded.value = ''
  if (aiEnabled.value) void rollAiNames()
}

async function rollAiNames() {
  const seq = ++aiSeq
  aiLoading.value = true
  aiError.value = ''
  aiProviderHint.value = ''
  aiNames.value = []
  try {
    const cfg = await window.inkforge?.aiGetConfig()
    if (seq !== aiSeq) return
    if (!cfg || !cfg.ok) {
      aiError.value = cfg?.error || '读取 AI 配置失败'
      return
    }
    const active = (cfg.providers || []).find((p: { id: string }) => p.id === cfg.activeProviderId)
    if (!active) {
      aiError.value =
        '还没有可用的 AI 服务：请先在「AI 额度」窗口保存任一厂商的 API Key（如智谱 GLM-4-Flash 免费档），并选好模型。'
      return
    }
    const localNames = names.value.map((n) => n.full)
    const existing = [...localNames, ...store.favoriteNames.map((n) => n.full)]
    const msgs = buildAiNamingMessages({
      category: category.value,
      subCategory: subCategory.value,
      count: count.value,
      existing,
      examples: localNames.slice(0, 4),
    })
    const maxTokens = Math.min(4096, Math.max(1200, count.value * 260))
    const res = await window.inkforge?.aiChat({
      messages: msgs.map((m) => ({ role: m.role, content: m.content })),
      temperature: 0.9,
      maxTokens,
    })
    if (seq !== aiSeq) return
    if (!res || !res.ok) {
      aiError.value = res?.error || 'AI 取名失败'
      return
    }
    try {
      aiNames.value = parseAiNames(res.content || '', {
        category: category.value,
        subCategory: subCategory.value,
        existing,
        count: count.value,
      })
      const bits: string[] = []
      if (res.providerName) bits.push(res.providerName)
      if (res.model) bits.push(res.model)
      if (res.usage?.totalTokens) bits.push(`tokens ${res.usage.totalTokens}`)
      aiProviderHint.value = bits.join(' · ')
    } catch (err) {
      aiError.value = err instanceof Error ? err.message : String(err)
    }
  } catch (err) {
    if (seq === aiSeq) aiError.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === aiSeq) aiLoading.value = false
  }
}

function openAiConfig() {
  const theme = document.querySelector('.win-shell')?.getAttribute('data-theme') || 'light'
  void window.inkforge?.openWindow('ai', theme)
}

watch(category, () => {
  subCategory.value = getCategory(category.value).subCategories[0].id
})
watch([category, subCategory, count], () => {
  if (!subOptions.value.some((s) => s.id === subCategory.value)) return
  roll()
})
watch(aiEnabled, (on) => {
  if (on) {
    void rollAiNames()
  } else {
    aiSeq++
    aiLoading.value = false
    aiError.value = ''
    aiProviderHint.value = ''
    aiNames.value = []
  }
})

function isOpen(full: string) {
  return hover.value === full || expanded.value === full
}
function toggleExpanded(full: string) {
  expanded.value = expanded.value === full ? '' : full
}
function isFav(full: string) {
  return store.favoriteNames.some((n) => n.full === full)
}
function copy(text: string) {
  navigator.clipboard?.writeText(text)
}
onMounted(roll)
</script>
