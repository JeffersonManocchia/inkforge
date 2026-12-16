<template>
  <div class="modal-mask polish-mask" @click.self="emit('close')">
    <div class="polish-modal" role="dialog" aria-modal="true" aria-label="AI 润色对照">
      <div class="polish-head">
        <div class="polish-title">
          <b>{{ mode === 'chapter' ? '全章润色 · 对照确认' : '选区润色 · 对照确认' }}</b>
          <span class="ai-tag">{{ mode === 'chapter' ? '整章' : '局部选区' }}</span>
          <span v-if="meta.providerName" class="hint">
            {{ meta.providerName }} · {{ meta.model }}{{ meta.elapsedMs ? ` · 用时 ${(meta.elapsedMs / 1000).toFixed(1)} 秒` : '' }}
          </span>
        </div>
        <div class="spacer" style="flex: 1"></div>
        <template v-if="result">
          <span class="hint polish-stats">新增 {{ diff.stats.added }} 字 · 删改 {{ diff.stats.removed }} 字</span>
        </template>
        <button class="btn sm" title="关闭并放弃本次结果" @click="emit('close')">关闭</button>
      </div>

      <div v-if="loading" class="polish-loading">
        <div class="polish-spinner"></div>
        <div>
          <b>AI 正在润色{{ mode === 'chapter' ? '整章' : '选中文字' }}…</b>
          <div class="hint" style="margin-top: 5px">
            原文 {{ original.length }} 字；首次调用或免费档模型可能需要 10–60 秒，请不要关闭窗口。
          </div>
        </div>
      </div>

      <div v-else-if="error" class="polish-error" data-role="polish-error">
        <b>润色失败</b>
        <div class="polish-error-text">{{ error }}</div>
        <div class="row" style="gap: 8px; margin-top: 4px">
          <button class="btn sm primary" @click="run">重试</button>
          <button class="btn sm" @click="emit('close')">关闭</button>
          <span class="hint">可在右侧「AI 额度」窗口更换模型或服务商；也请检查余额 / 限流。</span>
        </div>
      </div>

      <template v-else>
        <div v-if="result && !diff.changed" class="polish-same" data-role="polish-same">
          AI 认为原文无需修改（或只做了无法体现的空白调整），右侧与左侧一致。
        </div>
        <div v-if="truncatedWarning" class="polish-warn" data-role="polish-truncated">
          ⚠ 模型输出达到长度上限（finish_reason = length），润色稿可能不完整。建议改用「选区润色」分段处理，或换用输出额度更大的模型。
        </div>

        <div class="polish-diff">
          <div class="polish-pane">
            <div class="polish-pane-head">
              <b>原文</b>
              <span class="hint">{{ original.length }} 字符 · <span class="df-legend df-legend-del">红色删除线</span>为被改动内容</span>
            </div>
            <div class="polish-text" data-role="polish-original"><template v-for="(seg, i) in diff.left" :key="i"><span :class="'df-' + seg.type">{{ seg.text }}</span></template></div>
          </div>
          <div class="polish-pane">
            <div class="polish-pane-head">
              <b>润色结果（副本预览，尚未写入正文）</b>
              <span class="hint">{{ result?.length || 0 }} 字符 · <span class="df-legend df-legend-ins">绿色高亮</span>为新增/改写内容</span>
            </div>
            <div class="polish-text" data-role="polish-revised"><template v-for="(seg, i) in diff.right" :key="i"><span :class="'df-' + seg.type">{{ seg.text }}</span></template></div>
          </div>
        </div>
      </template>

      <div class="polish-foot">
        <div class="hint polish-foot-tip">
          <template v-if="mode === 'chapter'">
            确认替换后：当前章改为润色稿；<b>原文会自动保留副本</b>——同卷新增章节「原标题（润色前原稿）」，并同时存入时光机（AI 润色前原稿）。
          </template>
          <template v-else>
            确认替换后：只替换正文中当前选中的文字，其余内容不动；替换前自动写入时光机快照，可随时恢复。
          </template>
        </div>
        <div class="spacer" style="flex: 1"></div>
        <button class="btn sm" :disabled="!result" @click="copyResult">复制润色稿</button>
        <button class="btn sm" :disabled="loading" @click="run">{{ result ? '重新润色' : '开始润色' }}</button>
        <button class="btn sm" @click="emit('close')">放弃</button>
        <button
          class="btn primary sm"
          data-action="polish-apply"
          :disabled="loading || !!error || !result || !result.trim() || result === original || !diff.changed"
          @click="apply"
        >{{ mode === 'chapter' ? '确认替换（保留原文副本）' : '确认替换选中文字' }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { buildPolishMessages, cleanPolishOutput, diffSideBySide } from '@inkforge/core'

const props = defineProps<{
  mode: 'chapter' | 'selection'
  original: string
  /** 选区润色时可带的上下文（不会输出） */
  context?: string
}>()
const emit = defineEmits<{ close: []; apply: [text: string] }>()

const loading = ref(false)
const error = ref('')
const result = ref('')
const finishReason = ref('')
const meta = reactive({ providerName: '', model: '', elapsedMs: 0, usage: 0 })
let runSeq = 0

const diff = computed(() => diffSideBySide(props.original, result.value))
const truncatedWarning = computed(() => finishReason.value === 'length')

async function run() {
  if (loading.value) return
  const seq = ++runSeq
  loading.value = true
  error.value = ''
  result.value = ''
  finishReason.value = ''
  meta.providerName = ''
  meta.model = ''
  meta.elapsedMs = 0
  meta.usage = 0
  const startedAt = Date.now()
  try {
    const maxTokens = Math.min(8192, Math.max(1024, Math.ceil(props.original.length * 2.2)))
    const messages = buildPolishMessages(props.original, {
      mode: props.mode,
      ...(props.mode === 'selection' && props.context ? { context: props.context } : {}),
    })
    const res = await window.inkforge?.aiChat({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: 0.35,
      maxTokens,
    })
    if (seq !== runSeq) return
    if (!res || !res.ok) {
      error.value = res?.error || 'AI 调用失败（未连接到主进程）'
      return
    }
    const cleaned = cleanPolishOutput(res.content || '')
    if (!cleaned) {
      error.value = 'AI 返回了空内容，请重试或换一个模型'
      return
    }
    result.value = cleaned
    finishReason.value = res.finishReason || ''
    meta.providerName = res.providerName || ''
    meta.model = res.model || ''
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
  if (!result.value.trim() || loading.value || error.value) return
  emit('apply', result.value)
}

onMounted(run)
</script>
