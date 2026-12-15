<template>
  <div class="pomo-panel" :class="{ break: phase === 'break' }">
    <div class="row pomo-head">
      <b>{{ phase === 'focus' ? '🍅 专注写作' : '☕ 休息一下' }}</b>
      <div class="spacer"></div>
      <button class="btn sm" title="收起" @click="$emit('close')">×</button>
    </div>
    <div class="pomo-time">{{ mmss }}</div>
    <div class="pomo-bar"><i :style="{ width: pct + '%' }"></i></div>
    <div class="row pomo-controls">
      <button class="btn sm primary" @click="running ? pause() : start()">{{ running ? '暂停' : '开始' }}</button>
      <button class="btn sm" @click="reset">重置</button>
      <button class="btn sm" @click="skip">跳过</button>
    </div>
    <div class="row pomo-settings">
      <label class="hint">专注</label>
      <input
        type="number"
        class="mini-input"
        style="width: 52px"
        min="1"
        max="120"
        :value="store.pomodoro.focusMin"
        :disabled="running"
        @change="onFocusMin"
      />
      <span class="hint">分</span>
      <label class="hint">休息</label>
      <input
        type="number"
        class="mini-input"
        style="width: 52px"
        min="1"
        max="60"
        :value="store.pomodoro.breakMin"
        :disabled="running"
        @change="onBreakMin"
      />
      <span class="hint">分</span>
    </div>
    <div class="hint pomo-today">
      今日完成 {{ store.pomodoroToday.count }} 个番茄 · 专注 {{ store.pomodoroToday.minutes }} 分钟
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { useStore } from '../store'

defineEmits<{ close: [] }>()
const store = useStore()

const phase = ref<'focus' | 'break'>('focus')
const running = ref(false)
const remainingMs = ref((store.pomodoro.focusMin || 25) * 60000)
const totalMs = ref((store.pomodoro.focusMin || 25) * 60000)
let endAt = 0
let timer: ReturnType<typeof setInterval> | undefined

const mmss = computed(() => {
  const total = Math.max(0, Math.ceil(remainingMs.value / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
})
const pct = computed(() => {
  if (!totalMs.value) return 0
  return Math.min(100, Math.max(0, ((totalMs.value - remainingMs.value) / totalMs.value) * 100))
})

function phaseMs() {
  return (phase.value === 'focus' ? store.pomodoro.focusMin : store.pomodoro.breakMin) * 60000
}

function start() {
  if (running.value) return
  if (remainingMs.value <= 0) remainingMs.value = phaseMs()
  totalMs.value = phaseMs()
  endAt = Date.now() + remainingMs.value
  running.value = true
  timer = setInterval(tick, 250)
}
function pause() {
  if (!running.value) return
  remainingMs.value = Math.max(0, endAt - Date.now())
  stopTimer()
}
function stopTimer() {
  running.value = false
  if (timer) {
    clearInterval(timer)
    timer = undefined
  }
}
function reset() {
  stopTimer()
  phase.value = 'focus'
  remainingMs.value = phaseMs()
  totalMs.value = phaseMs()
}
function skip() {
  stopTimer()
  switchPhase(true)
}
function tick() {
  remainingMs.value = Math.max(0, endAt - Date.now())
  if (remainingMs.value <= 0) complete()
}
function complete() {
  stopTimer()
  if (phase.value === 'focus') {
    store.recordPomodoro(store.pomodoro.focusMin || 25)
  }
  switchPhase(false)
  beep()
}
function switchPhase(autoStartBreak: boolean) {
  phase.value = phase.value === 'focus' ? 'break' : 'focus'
  remainingMs.value = phaseMs()
  totalMs.value = phaseMs()
  if (autoStartBreak && phase.value === 'break') start()
}
function onFocusMin(e: Event) {
  const v = Number((e.target as HTMLInputElement).value)
  if (v >= 1 && v <= 120) store.updatePomodoroSettings({ focusMin: Math.round(v) })
}
function onBreakMin(e: Event) {
  const v = Number((e.target as HTMLInputElement).value)
  if (v >= 1 && v <= 60) store.updatePomodoroSettings({ breakMin: Math.round(v) })
}
function beep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = phase.value === 'focus' ? 520 : 780
    gain.gain.setValueAtTime(0.18, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.65)
    setTimeout(() => void ctx.close(), 900)
  } catch {
    /* 静音环境忽略 */
  }
}

watch(
  () => [store.pomodoro.focusMin, store.pomodoro.breakMin],
  () => {
    if (!running.value) {
      remainingMs.value = phaseMs()
      totalMs.value = phaseMs()
    }
  }
)

onUnmounted(() => stopTimer())
</script>
