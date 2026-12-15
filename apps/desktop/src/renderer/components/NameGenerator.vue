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
    </div>
    <div class="hint category-hint">
      {{ currentCategory.hint }}<template v-if="currentSub"> · {{ currentSub.hint }}</template>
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

    <div class="sec-title">收藏（{{ store.favoriteNames.length }}）</div>
    <div class="row wrap">
      <span v-for="n in store.favoriteNames" :key="n.full" class="chip fav-chip" :title="n.summary">
        {{ n.full }}<small>· {{ n.subCategoryLabel }}</small>
        <span class="x" @click="store.toggleFavorite(n)">×</span>
      </span>
      <span v-if="!store.favoriteNames.length" class="hint">点击 ☆ 收藏名字；收藏会随草稿一起保存。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { NAME_CATEGORIES, getCategory, type GeneratedName } from '@inkforge/core'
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

const currentCategory = computed(() => getCategory(category.value))
const subOptions = computed(() => currentCategory.value.subCategories)
const currentSub = computed(() => subOptions.value.find((s) => s.id === subCategory.value))

function roll() {
  names.value = store.rollNames(category.value, subCategory.value, 'n', count.value)
  store.setRecentNames(names.value)
  hover.value = ''
  expanded.value = ''
}

watch(category, () => {
  subCategory.value = getCategory(category.value).subCategories[0].id
})
watch([category, subCategory, count], () => {
  if (!subOptions.value.some((s) => s.id === subCategory.value)) return
  roll()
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
