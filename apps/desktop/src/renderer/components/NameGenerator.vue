<template>
  <div class="name-panel">
    <div class="row" style="margin-bottom:8px">
      <select v-model="gender">
        <option value="n">通用</option>
        <option value="m">男名</option>
        <option value="f">女名</option>
      </select>
      <button class="btn primary sm" @click="roll">换一批</button>
      <span class="hint">悬停查看寓意</span>
    </div>

    <div v-for="n in names" :key="n.full" class="name-card" @mouseenter="hover = n.full" @mouseleave="hover = ''">
      <div class="row">
        <span class="full">{{ n.full }}</span>
        <div class="spacer" style="flex:1"></div>
        <span class="star" @click="store.toggleFavorite(n)">{{ isFav(n.full) ? '★' : '☆' }}</span>
      </div>
      <div class="meaning" v-if="hover === n.full || expanded === n.full">
        <div v-for="(c,i) in n.chars" :key="i" style="margin-bottom:2px">
          <b style="color:var(--accent)">{{ c.char }}</b>：{{ c.meaning }} <span style="opacity:.7">（{{ c.imagery }}）</span>
        </div>
        <div style="margin-top:4px;color:var(--accent)">整体寓意：{{ n.meaning.split('。')[0] }}</div>
      </div>
      <div class="meaning" v-else>点击卡片展开完整释义</div>
      <div class="row" style="margin-top:4px" @click.stop="expanded = expanded===n.full ? '' : n.full">
        <button class="btn sm" style="pointer-events:none">{{ expanded===n.full ? '收起' : '展开释义' }}</button>
        <button class="btn sm" @click.stop="copy(n.full)">复制</button>
      </div>
    </div>

    <div class="sec-title">收藏（{{ store.favoriteNames.length }}）</div>
    <div class="row wrap">
      <span v-for="n in store.favoriteNames" :key="n.full" class="chip">
        {{ n.full }} <span class="x" @click="store.toggleFavorite(n)">×</span>
      </span>
      <span v-if="!store.favoriteNames.length" class="hint">点击 ☆ 收藏名字</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useStore } from '../store'
import type { GeneratedName } from '@inkforge/core'

const store = useStore()
const gender = ref<'m'|'f'|'n'>('n')
const names = ref<GeneratedName[]>([])
const hover = ref('')
const expanded = ref('')
function roll() { names.value = store.rollName(gender.value, 6); hover.value = '' }
function isFav(full: string) { return store.favoriteNames.some((n) => n.full === full) }
function copy(text: string) {
  navigator.clipboard?.writeText(text)
}
onMounted(roll)
</script>
