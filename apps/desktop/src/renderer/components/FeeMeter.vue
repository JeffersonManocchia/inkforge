<template>
  <div class="fee-meter-wrap">
    <section class="fee-meter" :class="{ collapsed }" data-role="fee-meter">
      <template v-if="collapsed">
        <div class="fm-collapsed">
          <span class="fm-badge">稿费</span>
          <span class="fm-words">全书 <b>{{ fmtNum(words) }}</b> 字</span>
          <span class="fm-arrow">→</span>
          <b class="fm-fee" data-role="fee-meter-fee">{{ money(r.currentFee) }}</b>
          <span class="fm-updated" data-role="fee-meter-updated" :title="`每 ${REFRESH_SECONDS} 秒自动刷新`">每 {{ REFRESH_SECONDS }} 秒刷新</span>
          <div class="spacer"></div>
          <button class="btn sm" data-action="fee-meter-toggle" title="展开稿费激励卡片" @click="setCollapsed(false)">展开</button>
        </div>
      </template>
      <template v-else>
        <div class="fm-head">
          <span class="fm-badge">稿费激励</span>
          <span class="fm-price">千字 ¥{{ priceText }} · 日更 {{ fmtNum(store.feeSettings.dailyWords) }} 字</span>
          <div class="spacer"></div>
          <span class="fm-updated" data-role="fee-meter-updated" :title="`每 ${REFRESH_SECONDS} 秒自动刷新一次`">
            每 {{ REFRESH_SECONDS }} 秒刷新 · {{ updatedText }}
          </span>
          <button class="btn sm" data-action="fee-meter-settings" title="修改千字单价、日更字数与目标字数" @click="$emit('open-settings')">设置</button>
          <button class="btn sm" data-action="fee-meter-toggle" title="收起稿费激励卡片" @click="setCollapsed(true)">收起</button>
        </div>
        <div class="fm-main">
          <div class="fm-stat fm-stat-main">
            <span class="fm-label">当前稿费</span>
            <b class="fm-fee" data-role="fee-meter-fee">{{ money(r.currentFee) }}</b>
          </div>
          <div class="fm-stat">
            <span class="fm-label">当前码字</span>
            <b class="fm-num" data-role="fee-meter-words">{{ fmtNum(words) }} <small>字</small></b>
          </div>
          <div class="fm-stat">
            <span class="fm-label">本章</span>
            <b class="fm-num">{{ fmtNum(chapterWords) }} <small>字</small></b>
          </div>
          <div class="fm-stat">
            <span class="fm-label">日稿费</span>
            <b class="fm-num">{{ money(r.dailyFee) }}</b>
          </div>
          <div class="fm-stat">
            <span class="fm-label">月稿费</span>
            <b class="fm-num">{{ money(r.monthlyFee) }}</b>
          </div>
          <div class="fm-stat">
            <span class="fm-label">{{ targetWords > 0 ? '预计总稿费' : '每千字' }}</span>
            <b class="fm-num">{{ targetWords > 0 ? money(r.finalFee) : `¥${priceText}` }}</b>
          </div>
        </div>
        <div v-if="targetWords > 0" class="fm-progress-row">
          <div class="progress fm-progress">
            <i :style="{ width: pct + '%' }"></i>
          </div>
          <span class="fm-target-hint">
            <template v-if="r.remainingWords > 0">
              距目标 {{ fmtNum(targetWords) }} 字还差 <b>{{ fmtNum(r.remainingWords) }}</b> 字（{{ pct }}%）
              <template v-if="r.daysToTarget > 0"> · 按日更约 {{ fmtNum(r.daysToTarget) }} 天写完</template>
            </template>
            <template v-else>已达成目标 {{ fmtNum(targetWords) }} 字 🎉</template>
          </span>
        </div>
        <div v-else class="fm-target-hint fm-no-target">
          还没有设置目标字数，在「设置」里填写后会把目标总稿费与完成进度也显示在这里。
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { forecastFee } from '@inkforge/core'
import { useStore } from '../store'

defineEmits<{ 'open-settings': [] }>()
const store = useStore()

const REFRESH_SECONDS = 5
const STORAGE_KEY = 'inkforge.feeMeterCollapsed'

const collapsed = ref(false)
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null

function setCollapsed(v: boolean) {
  collapsed.value = v
  try {
    localStorage.setItem(STORAGE_KEY, v ? '1' : '0')
  } catch {
    /* 忽略本地存储失败 */
  }
}

onMounted(() => {
  try {
    collapsed.value = localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    /* 忽略 */
  }
  timer = setInterval(() => {
    now.value = Date.now()
  }, REFRESH_SECONDS * 1000)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})

const words = computed(() => store.totalWords)
const chapterWords = computed(() => store.chapterWords)
const targetWords = computed(() => store.targetWords)
const priceText = computed(() => {
  const p = store.feeSettings.pricePerK
  return Number.isInteger(p) ? String(p) : p.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
})

const r = computed(() => {
  // now 仅用于定时刷新时的依赖追踪；字数/设置变化时也会实时重算
  void now.value
  return forecastFee({
    words: words.value,
    targetWords: targetWords.value,
    pricePerK: store.feeSettings.pricePerK,
    dailyWords: store.feeSettings.dailyWords,
    daysPerMonth: store.feeSettings.daysPerMonth,
  })
})

const pct = computed(() => {
  if (!targetWords.value) return 0
  return Math.min(100, Math.round((words.value / targetWords.value) * 100))
})

const updatedText = computed(() => {
  const d = new Date(now.value)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
})

function fmtNum(n: number) {
  return Math.round(n).toLocaleString('zh-CN')
}
function money(n: number) {
  return `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
</script>
