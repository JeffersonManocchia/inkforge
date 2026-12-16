<template>
  <div class="modal-mask" @click.self="$emit('close')">
    <div class="modal" style="width: 600px; max-width: 94vw">
      <div class="row">
        <h3 style="margin: 0">稿费预测</h3>
        <span class="hint">按千字单价 × 字数估算，不含全勤/分成等浮动收入</span>
        <div class="spacer"></div>
        <button class="btn sm" @click="$emit('close')">关闭</button>
      </div>

      <div class="row wrap" style="margin-top: 12px">
        <div class="field" style="width: 46%">
          <label>千字单价（元 / 千字）</label>
          <input type="number" min="0" step="1" :value="store.feeSettings.pricePerK" @change="onNumber('pricePerK', $event)" />
        </div>
        <div class="field" style="width: 46%">
          <label>预计日更字数</label>
          <input type="number" min="0" step="500" :value="store.feeSettings.dailyWords" @change="onNumber('dailyWords', $event)" />
        </div>
        <div class="field" style="width: 46%">
          <label>每月更新天数</label>
          <input type="number" min="1" max="31" :value="store.feeSettings.daysPerMonth" @change="onNumber('daysPerMonth', $event)" />
        </div>
        <div class="field" style="width: 46%">
          <label>目标字数（预设完结字数）</label>
          <input type="number" min="0" step="10000" :value="targetWords" @change="onTarget" />
        </div>
      </div>

      <div class="fee-grid">
        <div class="fee-card">
          <div class="hint">当前累计稿费</div>
          <b class="fee-num">{{ money(r.currentFee) }}</b>
          <div class="hint">按当前 {{ fmtNum(words) }} 字</div>
        </div>
        <div class="fee-card">
          <div class="hint">日稿费</div>
          <b class="fee-num">{{ money(r.dailyFee) }}</b>
          <div class="hint">日更 {{ fmtNum(store.feeSettings.dailyWords) }} 字</div>
        </div>
        <div class="fee-card">
          <div class="hint">月稿费</div>
          <b class="fee-num">{{ money(r.monthlyFee) }}</b>
          <div class="hint">每月 {{ store.feeSettings.daysPerMonth }} 天</div>
        </div>
        <div class="fee-card highlight">
          <div class="hint">写到目标预计总稿费</div>
          <b class="fee-num">{{ money(r.finalFee) }}</b>
          <div class="hint">目标 {{ targetWords > 0 ? fmtNum(targetWords) : fmtNum(words) }} 字</div>
        </div>
      </div>

      <div class="fee-progress">
        <template v-if="targetWords > 0">
          <div class="hint">
            距目标还差 <b>{{ fmtNum(r.remainingWords) }}</b> 字 ·
            <template v-if="r.daysToTarget > 0">
              按日更约 <b>{{ fmtNum(r.daysToTarget) }}</b> 天（约 {{ r.monthsToTarget }} 个月）写完
            </template>
            <template v-else-if="r.remainingWords === 0">已达成目标字数 🎉</template>
            <template v-else>填写日更字数后可估算完成时间</template>
          </div>
          <div class="progress" style="margin-top: 6px">
            <i :style="{ width: progressPct + '%' }"></i>
          </div>
        </template>
        <div v-else class="hint">尚未设置目标字数，填写后将估算写完时间与完结稿费。</div>
      </div>
      <div class="hint" style="margin-top: 8px; line-height: 1.6">
        这里的单价、日更字数与目标字数同时用于编辑器上方的「稿费激励」卡片：卡片按当前字数即时折算当前稿费，并每 5 秒自动刷新一次。
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { forecastFee } from '@inkforge/core'
import { useStore } from '../store'

defineEmits<{ close: [] }>()
const store = useStore()

const words = computed(() => store.totalWords)
const targetWords = computed(() => store.targetWords)
const r = computed(() =>
  forecastFee({
    words: words.value,
    targetWords: targetWords.value,
    pricePerK: store.feeSettings.pricePerK,
    dailyWords: store.feeSettings.dailyWords,
    daysPerMonth: store.feeSettings.daysPerMonth,
  })
)
const progressPct = computed(() => {
  if (!targetWords.value) return 0
  return Math.min(100, Math.round((words.value / targetWords.value) * 100))
})

function fmtNum(n: number) {
  return Math.round(n).toLocaleString('zh-CN')
}
function money(n: number) {
  return `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function onNumber(key: 'pricePerK' | 'dailyWords' | 'daysPerMonth', e: Event) {
  let v = Number((e.target as HTMLInputElement).value)
  if (!Number.isFinite(v) || v < 0) v = 0
  if (key === 'daysPerMonth') v = Math.min(31, Math.max(1, Math.round(v)))
  if (key === 'dailyWords') v = Math.max(0, Math.round(v))
  store.updateFeeSettings({ [key]: v })
}
function onTarget(e: Event) {
  let v = Number((e.target as HTMLInputElement).value)
  if (!Number.isFinite(v) || v < 0) v = 0
  v = Math.round(v)
  if (store.currentBook) store.updateBook(store.currentBook.id, { targetWords: v > 0 ? v : undefined })
}
</script>
