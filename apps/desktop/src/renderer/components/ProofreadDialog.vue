<template>
  <div class="modal-mask" @click.self="$emit('close')">
    <div class="modal proof-modal" data-role="proofread-dialog">
      <div class="row">
        <h3 style="margin: 0">错字与人物纠错</h3>
        <span class="hint">仅检查当前章节 · 正文中红色波浪线=常见错别字，橙色波浪线=人物名疑似误写</span>
        <div class="spacer"></div>
        <button class="btn sm" data-action="proof-close" @click="$emit('close')">关闭</button>
      </div>

      <div class="proof-summary" :class="{ ok: items.length === 0 }" data-role="proof-summary">
        <template v-if="items.length === 0">
          未发现疑似错别字或人物名误写 ✓
        </template>
        <template v-else>
          共 <b>{{ items.length }}</b> 处疑似问题：人物名疑似误写 <b>{{ characterItems.length }}</b> 处，常见错别字
          <b>{{ typoItems.length }}</b> 处；待确认 <b data-role="proof-pending">{{ visibleItems.length }}</b> 处
          <template v-if="ignoredCount">（已忽略 {{ ignoredCount }} 处）</template>
        </template>
        <button
          v-if="ignoredCount"
          class="btn sm"
          data-action="proof-restore"
          title="恢复本窗口中被忽略的条目"
          @click="restoreIgnored"
        >恢复已忽略</button>
      </div>

      <div class="proof-body">
        <div v-if="!text.trim()" class="hint proof-empty">当前章节还没有正文，写点内容后再来检测。</div>
        <template v-else>
          <section class="proof-group" data-proof-group="character">
            <div class="proof-group-head">
              <b>人物纠错</b>
              <span class="hint">依据人物卡姓名 / 别名：与姓名同长度且仅差 1 个形近或同音字时提示</span>
              <span class="proof-count" data-role="proof-count-character">{{ visibleCharacter.length }}</span>
            </div>
            <div v-if="!visibleCharacter.length" class="hint proof-empty">
              {{ characterItems.length ? '本组已全部处理或忽略' : '未发现与人物卡姓名相近的误写' }}
            </div>
            <div
              v-for="it in visibleCharacter"
              :key="it.key"
              class="proof-row"
              data-proof-kind="character"
              :data-proof-wrong="it.wrong"
              :data-proof-expected="it.expected"
            >
              <div class="proof-text">
                <span class="proof-ctx">{{ it.before }}</span><mark class="proof-wrong character">{{ it.wrong }}</mark><span class="proof-ctx">{{ it.after }}</span>
              </div>
              <div class="proof-fix">
                <span class="proof-arrow">→</span>
                <b class="proof-expected">{{ it.expected }}</b>
                <span class="proof-tag character">人物卡「{{ it.character }}」</span>
                <span class="hint proof-reason">{{ it.reason }}</span>
              </div>
              <div class="proof-btns">
                <button
                  class="btn sm primary proof-accept"
                  data-action="proof-accept"
                  :title="`确认把「${it.wrong}」改成「${it.expected}」`"
                  @click="$emit('fix', it)"
                >√ 修改</button>
                <button
                  class="btn sm proof-dismiss"
                  data-action="proof-dismiss"
                  title="忽略本条，保留原文"
                  @click="dismiss(it)"
                >× 忽略</button>
              </div>
            </div>
          </section>

          <section class="proof-group" data-proof-group="typo">
            <div class="proof-group-head">
              <b>错字提示</b>
              <span class="hint">常见错别字词表匹配（如「长用→常用」「按装→安装」），只收几乎总是写错的词组</span>
              <span class="proof-count" data-role="proof-count-typo">{{ visibleTypo.length }}</span>
            </div>
            <div v-if="!visibleTypo.length" class="hint proof-empty">
              {{ typoItems.length ? '本组已全部处理或忽略' : '未发现常见错别字' }}
            </div>
            <div
              v-for="it in visibleTypo"
              :key="it.key"
              class="proof-row"
              data-proof-kind="typo"
              :data-proof-wrong="it.wrong"
              :data-proof-expected="it.expected"
            >
              <div class="proof-text">
                <span class="proof-ctx">{{ it.before }}</span><mark class="proof-wrong typo">{{ it.wrong }}</mark><span class="proof-ctx">{{ it.after }}</span>
              </div>
              <div class="proof-fix">
                <span class="proof-arrow">→</span>
                <b class="proof-expected">{{ it.expected }}</b>
                <span class="proof-tag typo">常见错别字</span>
                <span class="hint proof-reason">{{ it.reason }}</span>
              </div>
              <div class="proof-btns">
                <button
                  class="btn sm primary proof-accept"
                  data-action="proof-accept"
                  :title="`确认把「${it.wrong}」改成「${it.expected}」`"
                  @click="$emit('fix', it)"
                >√ 修改</button>
                <button
                  class="btn sm proof-dismiss"
                  data-action="proof-dismiss"
                  title="忽略本条，保留原文"
                  @click="dismiss(it)"
                >× 忽略</button>
              </div>
            </div>
          </section>
        </template>
      </div>

      <div class="proof-foot hint">
        只有点击「√ 修改」才会替换正文中的对应文字；「× 忽略」只在本窗口隐藏该条，不改动正文。修改前不会自动替换，请逐条确认。
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { proofreadText, type ProofHit } from '@inkforge/core'
import { useStore } from '../store'

defineEmits<{ close: []; fix: [hit: ProofHit] }>()
const store = useStore()

interface ProofItem extends ProofHit {
  key: string
  before: string
  after: string
}

const text = computed(() => store.currentChapter?.content || '')
const characterNames = computed(() => {
  const names: string[] = []
  for (const c of store.bookCharacters) {
    if (c.name) names.push(c.name)
    const aliases = c.aliases
    if (aliases) for (const a of aliases) if (a) names.push(a)
  }
  return names
})

const ignored = reactive<Record<string, boolean>>({})

function contextOf(raw: string, start: number, end: number): { before: string; after: string } {
  const radius = 16
  const bStart = Math.max(0, start - radius)
  const aEnd = Math.min(raw.length, end + radius)
  const before = (bStart > 0 ? '…' : '') + raw.slice(bStart, start).replace(/[\r\n]+/g, ' ')
  const after = raw.slice(end, aEnd).replace(/[\r\n]+/g, ' ') + (aEnd < raw.length ? '…' : '')
  return { before, after }
}

const items = computed<ProofItem[]>(() => {
  const raw = text.value
  if (!raw) return []
  const hits = proofreadText(raw, { characterNames: characterNames.value })
  const occ = new Map<string, number>()
  return hits.map((h) => {
    const base = `${h.kind}|${h.wrong}|${h.expected}`
    const n = (occ.get(base) || 0) + 1
    occ.set(base, n)
    const { before, after } = contextOf(raw, h.start, h.end)
    return { ...h, key: `${base}|${n}`, before, after }
  })
})
const characterItems = computed(() => items.value.filter((i) => i.kind === 'character'))
const typoItems = computed(() => items.value.filter((i) => i.kind === 'typo'))
const visibleItems = computed(() => items.value.filter((i) => !ignored[i.key]))
const visibleCharacter = computed(() => visibleItems.value.filter((i) => i.kind === 'character'))
const visibleTypo = computed(() => visibleItems.value.filter((i) => i.kind === 'typo'))
const ignoredCount = computed(() => items.value.filter((i) => ignored[i.key]).length)

function dismiss(it: ProofItem) {
  ignored[it.key] = true
}
function restoreIgnored() {
  for (const k of Object.keys(ignored)) delete ignored[k]
}

watch(
  () => store.currentChapterId,
  () => {
    restoreIgnored()
  }
)
</script>
