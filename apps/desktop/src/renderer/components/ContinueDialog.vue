<template>
  <div class="modal-mask polish-mask continue-mask" @click.self="close">
    <div class="polish-modal continue-modal" role="dialog" aria-modal="true" aria-label="AI 续写确认">
      <div class="polish-head">
        <div class="polish-title">
          <b>AI 续写 · 确认后追加</b>
          <span class="ai-tag">只追加到末尾</span>
          <span class="hint continue-title" :title="chapterTitle" data-role="continue-title">{{ chapterTitle }}</span>
          <span v-if="meta.model" class="hint" data-role="continue-meta">
            {{ meta.providerName }} · {{ meta.model }}{{ meta.elapsedMs ? ` · 用时 ${(meta.elapsedMs / 1000).toFixed(1)} 秒` : '' }}
          </span>
          <span v-if="meta.fallbackFrom" class="hint continue-fallback" data-role="continue-fallback">
            已自动改用 {{ meta.model }}（{{ meta.fallbackFrom }} 通道拥堵）
          </span>
        </div>
        <div class="spacer" style="flex: 1"></div>
        <label class="hint continue-len">
          篇幅
          <select
            v-model.number="targetChars"
            class="mini-select"
            data-role="continue-length"
            title="希望 AI 续写的篇幅（约数）；修改后点「重新续写」生效"
            :disabled="loading"
          >
            <option v-for="n in CONTINUE_TARGET_OPTIONS" :key="n" :value="n">约 {{ n }} 字</option>
          </select>
        </label>
        <button class="btn sm" data-action="continue-close-x" title="关闭窗口（已有续写时会保存为副本）" @click="close">
          关闭
        </button>
      </div>

      <div class="polish-diff continue-diff">
        <div class="polish-pane">
          <div class="polish-pane-head">
            <b>原文（当前章节）</b>
            <span class="hint">{{ original.length }} 字 · 续写只与原文末尾衔接，不会修改原文</span>
          </div>
          <div class="polish-text continue-original" data-role="continue-original">{{ original }}</div>
        </div>

        <div class="polish-pane continue-result-pane">
          <div class="polish-pane-head">
            <b>AI 续写（尚未写入正文）</b>
            <span class="hint" data-role="continue-stats">{{ hasResult ? `续写 ${result.length} 字` : '等待生成' }}</span>
            <div class="spacer" style="flex: 1"></div>
            <button
              class="btn sm"
              data-action="continue-copy"
              :disabled="!hasResult"
              title="复制续写内容到剪贴板"
              @click="copyResult"
            >复制续写</button>
          </div>

          <div v-if="loading && !hasResult" class="polish-loading continue-loading" data-role="continue-loading">
            <div class="polish-spinner"></div>
            <div>
              <b>AI 正在紧接原文末尾续写…</b>
              <div class="hint" style="margin-top: 5px">
                仅发送原文末尾节选与参考信息；首次调用或免费档模型可能需要 10–60 秒，请不要关闭窗口。
              </div>
            </div>
          </div>

          <div v-else class="continue-result-body">
            <div v-if="error" class="polish-error continue-error" data-role="continue-error">
              <b>{{ hasResult ? '重新续写失败（下方仍为上一次结果）' : '续写失败' }}</b>
              <div class="polish-error-text">{{ error }}</div>
              <span class="hint">可在右侧「AI 额度」窗口更换模型或服务商；也请检查余额 / 限流。</span>
            </div>
            <div v-if="finishReason === 'length'" class="polish-warn" data-role="continue-truncated">
              ⚠ 模型输出达到长度上限，续写可能不完整；可改小篇幅或换输出额度更大的模型后重新续写。
            </div>
            <div v-if="loading && hasResult" class="continue-regen-hint" data-role="continue-regen-hint">
              正在重新续写，下方暂为上一次结果…
            </div>
            <div v-if="hasResult" class="polish-text continue-text" data-role="continue-result">{{ result }}</div>
            <div v-else-if="!error" class="hint" style="padding: 18px">尚无续写内容</div>
          </div>
        </div>
      </div>

      <div class="polish-foot">
        <div class="hint polish-foot-tip">
          <template v-if="hasResult">
            确认后把续写接在当前章正文末尾：原文不动、追加前自动存入时光机。未确认关闭窗口时，
            <b>自动保存为同卷副本「{{ chapterTitle }}（AI续写）」</b>，同样不改原文。
          </template>
          <template v-else>
            续写结果只会显示在此窗口，不会直接改正文；确认后才会追加到章节末尾，未生成结果时关闭不会产生任何改动。
          </template>
        </div>
        <div class="spacer" style="flex: 1"></div>
        <button class="btn sm" data-action="continue-regen" :disabled="loading" @click="run">{{ regenLabel }}</button>
        <button class="btn sm" data-action="continue-close" @click="close">{{ hasResult ? '关闭并保存副本' : '关闭' }}</button>
        <button class="btn primary sm" data-action="continue-apply" :disabled="!canApply" @click="apply">
          确认追加到正文
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import {
  CONTINUE_TARGET_DEFAULT,
  CONTINUE_TARGET_OPTIONS,
  buildContinueMessages,
  cleanContinueOutput,
} from '@inkforge/core'

const props = defineProps<{
  chapterId: string
  chapterTitle: string
  bookTitle?: string
  volumeTitle?: string
  /** 打开窗口时的章节正文快照（用于左侧展示与提示词上下文） */
  original: string
  nodeHint?: string
  characterHint?: string
}>()
const emit = defineEmits<{ apply: [text: string]; close: [pending: string] }>()

const loading = ref(false)
const error = ref('')
const result = ref('')
const finishReason = ref('')
const targetChars = ref<number>(CONTINUE_TARGET_DEFAULT)
const meta = reactive({ providerName: '', model: '', elapsedMs: 0, usage: 0, fallbackFrom: '' })
let runSeq = 0
/** 当前进行中请求的 ID：关闭窗口时通知主进程取消，避免白占免费模型并发额度 */
let activeRequestId = ''

const hasResult = computed(() => !!result.value.trim())
const canApply = computed(() => !loading.value && hasResult.value)
const regenLabel = computed(() => {
  if (loading.value) return hasResult.value ? '重新续写中…' : '续写生成中…'
  if (error.value && !hasResult.value) return '重试'
  return hasResult.value ? '重新续写' : '开始续写'
})

async function run() {
  if (loading.value) return
  const seq = ++runSeq
  loading.value = true
  error.value = ''
  const startedAt = Date.now()
  const target = targetChars.value
  try {
    const messages = buildContinueMessages(props.original, {
      bookTitle: props.bookTitle,
      volumeTitle: props.volumeTitle,
      chapterTitle: props.chapterTitle,
      nodeHint: props.nodeHint,
      characterHint: props.characterHint,
      targetChars: target,
    })
    const maxTokens = Math.min(4096, Math.max(1024, Math.ceil(target * 2 + 256)))
    const requestId = `continue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    activeRequestId = requestId
    const res = await window.inkforge?.aiChat({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: 0.85,
      maxTokens,
      requestId,
    })
    if (activeRequestId === requestId) activeRequestId = ''
    if (seq !== runSeq) return
    if (!res || !res.ok) {
      error.value = res?.error || 'AI 调用失败（未连接到主进程）'
      return
    }
    const cleaned = cleanContinueOutput(res.content || '', props.original)
    if (!cleaned) {
      error.value = 'AI 返回了空内容，请重试或换一个模型'
      return
    }
    result.value = cleaned
    finishReason.value = res.finishReason || ''
    meta.providerName = res.providerName || ''
    meta.model = res.model || ''
    meta.fallbackFrom = res.fallbackFrom || ''
    meta.elapsedMs = Date.now() - startedAt
    meta.usage = res.usage?.totalTokens || 0
  } catch (err) {
    if (seq === runSeq) error.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === runSeq) loading.value = false
  }
}

function copyResult() {
  if (!result.value) return
  void navigator.clipboard?.writeText(result.value)
}

function apply() {
  if (!canApply.value) return
  emit('apply', result.value)
}

/** 关闭窗口：有结果且未确认时把续写文本交给父组件保存为副本；无结果直接关闭。 */
function abortActive() {
  if (!activeRequestId) return
  const id = activeRequestId
  activeRequestId = ''
  void window.inkforge?.aiChatAbort?.(id)
}

function close() {
  runSeq++
  loading.value = false
  abortActive()
  const pending = result.value.trim()
  emit('close', pending)
}

onMounted(run)
onBeforeUnmount(abortActive)
</script>
