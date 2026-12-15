<template>
  <div class="char-window">
    <div class="char-main">
      <div class="graph-toolbar">
        <div class="row" style="gap:4px">
          <button class="btn sm" :class="{ active: mode === 'connect' }" @click="mode = 'connect'">连线模式</button>
          <button class="btn sm" :class="{ active: mode === 'move' }" @click="mode = 'move'">移动节点</button>
        </div>
        <label class="hint">关系</label>
        <select v-model="newKind" class="mini-select">
          <option v-for="k in relationKinds" :key="k" :value="k">{{ k }}</option>
        </select>
        <input v-model="newLabel" class="mini-input" placeholder="关系说明（可选）" />
        <span class="hint">
          {{ mode === 'connect' ? '从一个节点拖到另一个节点即可连线' : '拖动节点调整位置' }} · 空白拖动平移 · 滚轮缩放
        </span>
        <div class="spacer"></div>
        <button class="btn sm" @click="zoomBy(1.2)">＋</button>
        <button class="btn sm" @click="zoomBy(0.83)">－</button>
        <button class="btn sm" @click="resetView">重置视图</button>
        <button class="btn sm" @click="reflow">自动排布</button>
      </div>

      <div class="graph-stage">
        <svg
          ref="svgEl"
          class="graph-svg"
          viewBox="0 0 1000 680"
          preserveAspectRatio="xMidYMid meet"
          @wheel.prevent="onWheel"
          @pointerdown="onStageDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <g ref="gEl" :transform="`translate(${view.tx} ${view.ty}) scale(${view.k})`">
            <path
              v-for="e in layout.edges"
              :key="e.id"
              :d="edgePath(e)"
              class="graph-edge"
              :class="{ selected: selectedEdge === e.id }"
              @pointerdown.stop="selectedEdge = e.id"
            />
            <text
              v-for="e in layout.edges"
              :key="e.id + '-label'"
              :x="edgeMid(e).x"
              :y="edgeMid(e).y - 6"
              text-anchor="middle"
              class="graph-edge-label"
            >{{ e.label || e.kind }}</text>

            <line
              v-if="linking.active"
              :x1="linkOrigin.x"
              :y1="linkOrigin.y"
              :x2="linking.x"
              :y2="linking.y"
              stroke="var(--accent)"
              stroke-width="2"
              stroke-dasharray="6 5"
            />

            <g
              v-for="n in layout.nodes"
              :key="n.id"
              class="graph-node"
              :class="{ dragging: dragging === n.id }"
              :transform="`translate(${n.x}, ${n.y})`"
              @pointerdown.stop="onNodeDown($event, n)"
            >
              <circle
                :r="n.radius"
                :fill="n.color"
                :stroke="selectedChar === n.id ? 'var(--accent)' : 'var(--panel)'"
                :stroke-width="selectedChar === n.id ? 3.5 : 2"
              />
              <text y="4" text-anchor="middle" :font-size="n.radius >= 27 ? 12 : 10" fill="#fff" style="pointer-events:none">
                {{ n.name.slice(0, n.importance === '龙套' ? 1 : 2) }}
              </text>
              <text :y="n.radius + 16" text-anchor="middle" font-size="11" fill="var(--text)" style="pointer-events:none">
                {{ n.name }}
              </text>
              <text
                v-if="n.importance"
                :y="n.radius + 30"
                text-anchor="middle"
                font-size="10"
                class="graph-node-imp"
                style="pointer-events:none"
              >{{ n.importance }}</text>
            </g>
          </g>
        </svg>
        <div v-if="!store.bookCharacters.length" class="graph-empty hint">
          还没有人物。先在右侧添加人物，再在画布上从一个节点拖到另一个节点连线。
        </div>
        <div class="graph-legend hint">
          缩放 {{ Math.round(view.k * 100) }}% · {{ store.bookCharacters.length }} 人 · {{ store.bookRelations.length }} 条关系
        </div>
      </div>
    </div>

    <aside class="char-side">
      <div class="row" style="margin-bottom:8px">
        <input
          v-model="newName"
          class="btn"
          style="flex:1;min-width:0;color:var(--text);text-align:left"
          placeholder="输入人物名，回车添加"
          @keyup.enter="addChar"
        />
        <button class="btn primary sm" @click="addChar">+ 人物</button>
      </div>

      <div class="sec-title">人物卡片（{{ store.bookCharacters.length }}，按重要性排序）</div>
      <div
        v-for="c in sortedCharacters"
        :key="c.id"
        class="card char-card"
        :class="{ selected: selectedChar === c.id }"
      >
        <div class="row" @click="selectedChar = c.id">
          <span class="dot" :style="{ background: c.color }"></span>
          <b>{{ c.name }}</b>
          <span v-if="c.importance" class="chip imp-chip" :class="`imp-${importanceLevel(c.importance)}`">
            {{ c.importance }}
          </span>
          <span class="chip" v-if="c.role">{{ c.role }}</span>
          <span class="chip" v-if="c.faction">{{ c.faction }}</span>
          <div class="spacer" style="flex:1"></div>
          <button class="btn sm" @click.stop="selectedChar = c.id">编辑</button>
          <button class="btn sm danger" title="删除人物" @click.stop="confirmRemoveCharacter(c)">×</button>
        </div>
        <div v-if="selectedChar === c.id" :key="'detail-' + c.id" class="col" style="margin-top:8px">
          <div class="row">
            <div class="field" style="flex:1">
              <label>姓名</label>
              <input :value="c.name" @input="upd(c.id, { name: val($event) })" />
            </div>
            <div class="field" style="width:84px">
              <label>性别</label>
              <select :value="c.gender || ''" @change="onGender(c.id, $event)">
                <option value="">未设</option>
                <option value="男">男</option>
                <option value="女">女</option>
                <option value="未知">未知</option>
              </select>
            </div>
            <div class="field" style="width:78px">
              <label>年龄</label>
              <input :value="c.age ?? ''" type="number" min="0" @change="onAge(c.id, $event)" />
            </div>
          </div>
          <div class="row">
            <div class="field" style="flex:1">
              <label>身份 / 角色</label>
              <input :value="c.role || ''" @input="upd(c.id, { role: val($event) })" />
            </div>
            <div class="field" style="width:112px">
              <label>角色重要性</label>
              <select :value="c.importance || ''" @change="onImportance(c.id, $event)">
                <option value="">未设</option>
                <option v-for="k in CHARACTER_IMPORTANCES" :key="k" :value="k">{{ k }}</option>
              </select>
            </div>
            <div class="field" style="flex:1">
              <label>阵营 / 势力</label>
              <input :value="c.faction || ''" @input="upd(c.id, { faction: val($event) })" />
            </div>
          </div>
          <div class="field">
            <label>外貌</label>
            <input :value="c.appearance || ''" @input="upd(c.id, { appearance: val($event) })" />
          </div>
          <div class="field">
            <label>性格</label>
            <input :value="c.personality || ''" @input="upd(c.id, { personality: val($event) })" />
          </div>
          <div class="field">
            <label>背景</label>
            <textarea :value="c.background || ''" @input="upd(c.id, { background: val($event) })"></textarea>
          </div>
          <div class="field">
            <label>简介</label>
            <textarea :value="c.description || ''" @input="upd(c.id, { description: val($event) })"></textarea>
          </div>
          <div class="field">
            <label>别名（逗号分隔）</label>
            <input :value="c.aliases.join(',')" @change="onAliases(c.id, $event)" />
          </div>
        </div>
      </div>
      <div v-if="!store.bookCharacters.length" class="hint">输入人物名后点击「+ 人物」或按回车。</div>

      <div class="sec-title">关系列表（{{ store.bookRelations.length }}）</div>
      <div class="rel-form">
        <select v-model="relFrom" class="mini-select">
          <option value="">起点人物</option>
          <option v-for="c in store.bookCharacters" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <select v-model="relTo" class="mini-select">
          <option value="">终点人物</option>
          <option v-for="c in store.bookCharacters" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <select v-model="newKind" class="mini-select">
          <option v-for="k in relationKinds" :key="k" :value="k">{{ k }}</option>
        </select>
        <input v-model="newLabel" class="mini-input" placeholder="说明" />
        <button class="btn sm primary" @click="addFromForm">添加关系</button>
      </div>
      <div
        v-for="r in store.bookRelations"
        :key="r.id"
        class="rel-row rel-edit"
        :class="{ selected: selectedEdge === r.id }"
        @click="selectedEdge = r.id"
      >
        <div class="rel-pair">
          <b>{{ nameOf(r.from) }}</b>
          <span class="rel-kind">{{ r.kind }}</span>
          <b>{{ nameOf(r.to) }}</b>
        </div>
        <div class="rel-tools">
          <select class="mini-select" :value="r.kind" title="修改关系类型" @change="onRelKind(r.id, $event)">
            <option v-for="k in relationKinds" :key="k" :value="k">{{ k }}</option>
          </select>
          <input
            class="mini-input"
            placeholder="关系说明"
            title="修改关系说明"
            :value="r.label"
            @input="onRelLabel(r.id, $event)"
          />
          <button class="btn sm danger" @click.stop="confirmRemoveRelation(r)">删除</button>
        </div>
      </div>
      <div v-if="!store.bookRelations.length" class="hint">
        暂无关系。可用画布拖拽连线，或在上面选择起点、终点、关系类型后添加。
      </div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue'
import {
  layoutGraph,
  sortCharactersByImportance,
  importanceLevel,
  CHARACTER_IMPORTANCES,
  type GraphNode,
  type GraphEdge,
  type CharacterRelation,
} from '@inkforge/core'
import { useStore } from '../store'

const store = useStore()
const relationKinds: CharacterRelation['kind'][] = ['亲属', '师徒', '盟友', '敌对', '爱慕', '君臣', '其他']
const sortedCharacters = computed(() => sortCharactersByImportance(store.bookCharacters))

const svgEl = ref<SVGSVGElement | null>(null)
const gEl = ref<SVGGElement | null>(null)
const mode = ref<'connect' | 'move'>('connect')
const view = reactive({ k: 1, tx: 0, ty: 0 })

const selectedChar = ref('')
const selectedEdge = ref('')
const newName = ref('')
const newKind = ref<CharacterRelation['kind']>('盟友')
const newLabel = ref('')
const relFrom = ref('')
const relTo = ref('')

const linking = reactive({ active: false, from: '', x: 0, y: 0 })
const dragging = ref('')

const layout = computed(() =>
  layoutGraph(store.bookCharacters, store.bookRelations, { cx: 500, cy: 340, radius: 220, iterations: 60 })
)

let dragNode: { id: string; offX: number; offY: number } | null = null
let panStart: { clientX: number; clientY: number; tx: number; ty: number } | null = null

function nameOf(id: string) {
  return store.bookCharacters.find((c) => c.id === id)?.name ?? '未知'
}
function val(e: Event) {
  return (e.target as HTMLInputElement | HTMLTextAreaElement).value
}
function upd(id: string, patch: Parameters<typeof store.updateCharacter>[1]) {
  store.updateCharacter(id, patch)
}
function onGender(id: string, e: Event) {
  const v = (e.target as HTMLSelectElement).value
  store.updateCharacter(id, { gender: v ? (v as '男' | '女' | '未知') : undefined })
}
function onAge(id: string, e: Event) {
  const v = (e.target as HTMLInputElement).value
  store.updateCharacter(id, { age: v ? Number(v) : undefined })
}
function confirmRemoveCharacter(c: import('@inkforge/core').Character) {
  const ok = window.confirm(`确定删除人物「${c.name}」吗？\n与TA相关的关系连线会一并删除，此操作不可撤销。`)
  if (!ok) return
  if (selectedChar.value === c.id) selectedChar.value = ''
  if (selectedEdge.value && !store.bookRelations.some((r) => r.id === selectedEdge.value && r.from !== c.id && r.to !== c.id)) {
    selectedEdge.value = ''
  }
  store.removeCharacter(c.id)
}
/** 人物被其它窗口删除/切换书籍后，自动收起已选中的失效卡片，避免选中态串到别的人物。 */
watch(
  () => store.bookCharacters.map((c) => c.id).join(','),
  (ids) => {
    if (selectedChar.value && !ids.split(',').includes(selectedChar.value)) selectedChar.value = ''
    if (selectedEdge.value && !store.bookRelations.some((r) => r.id === selectedEdge.value)) selectedEdge.value = ''
  }
)
function onRelKind(id: string, e: Event) {
  const v = (e.target as HTMLSelectElement).value as CharacterRelation['kind']
  store.updateRelation(id, { kind: v })
}
function onRelLabel(id: string, e: Event) {
  store.updateRelation(id, { label: (e.target as HTMLInputElement).value })
}
function confirmRemoveRelation(r: CharacterRelation) {
  if (window.confirm(`确定删除关系「${nameOf(r.from)} — ${r.kind} — ${nameOf(r.to)}」吗？`)) {
    store.removeRelation(r.id)
  }
}
function onImportance(id: string, e: Event) {
  const v = (e.target as HTMLSelectElement).value
  store.updateCharacter(id, { importance: v ? (v as import('@inkforge/core').CharacterImportance) : undefined })
}
function onAliases(id: string, e: Event) {
  const arr = (e.target as HTMLInputElement).value.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
  store.updateCharacter(id, { aliases: arr })
}
function addChar() {
  const n = newName.value.trim()
  if (!n) return
  const c = store.addCharacter(n)
  if (c) selectedChar.value = c.id
  newName.value = ''
}

function edgePath(e: GraphEdge) {
  const a = layout.value.nodes.find((n) => n.id === e.from)
  const b = layout.value.nodes.find((n) => n.id === e.to)
  if (!a || !b) return ''
  return `M ${a.x} ${a.y} L ${b.x} ${b.y}`
}
function edgeMid(e: GraphEdge) {
  const a = layout.value.nodes.find((n) => n.id === e.from)
  const b = layout.value.nodes.find((n) => n.id === e.to)
  if (!a || !b) return { x: 0, y: 0 }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
const linkOrigin = computed(() => {
  const n = layout.value.nodes.find((x) => x.id === linking.from)
  return n ? { x: n.x, y: n.y } : { x: 0, y: 0 }
})

function clientToWorld(clientX: number, clientY: number): { x: number; y: number } {
  const g = gEl.value
  if (g) {
    const ctm = g.getScreenCTM()
    if (ctm) {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
      return { x: pt.x, y: pt.y }
    }
  }
  return { x: 0, y: 0 }
}

function onNodeDown(e: PointerEvent, node: GraphNode) {
  if (e.button !== 0) return
  e.stopPropagation()
  svgEl.value?.setPointerCapture(e.pointerId)
  selectedChar.value = node.id
  selectedEdge.value = ''
  const w = clientToWorld(e.clientX, e.clientY)
  if (mode.value === 'move') {
    dragNode = { id: node.id, offX: node.x - w.x, offY: node.y - w.y }
    dragging.value = node.id
  } else {
    linking.active = true
    linking.from = node.id
    linking.x = w.x
    linking.y = w.y
  }
}
function onStageDown(e: PointerEvent) {
  if (e.button !== 0) return
  selectedEdge.value = ''
  svgEl.value?.setPointerCapture(e.pointerId)
  panStart = { clientX: e.clientX, clientY: e.clientY, tx: view.tx, ty: view.ty }
}
function onPointerMove(e: PointerEvent) {
  if (linking.active) {
    const w = clientToWorld(e.clientX, e.clientY)
    linking.x = w.x
    linking.y = w.y
    return
  }
  if (dragNode) {
    const w = clientToWorld(e.clientX, e.clientY)
    store.updateCharacter(dragNode.id, { x: w.x + dragNode.offX, y: w.y + dragNode.offY })
    return
  }
  if (panStart && svgEl.value) {
    const rect = svgEl.value.getBoundingClientRect()
    const scale = Math.min(rect.width / 1000, rect.height / 680) || 1
    view.tx = panStart.tx + (e.clientX - panStart.clientX) / scale
    view.ty = panStart.ty + (e.clientY - panStart.clientY) / scale
  }
}
function onPointerUp(e: PointerEvent) {
  try {
    if (svgEl.value?.hasPointerCapture(e.pointerId)) svgEl.value.releasePointerCapture(e.pointerId)
  } catch {
    /* 忽略 */
  }
  if (linking.active) {
    const w = clientToWorld(e.clientX, e.clientY)
    const target = layout.value.nodes
      .slice()
      .reverse()
      .find((n) => n.id !== linking.from && Math.hypot(n.x - w.x, n.y - w.y) <= 36)
    if (target) {
      const r = store.addRelation(linking.from, target.id, newKind.value, newLabel.value.trim())
      if (r) selectedEdge.value = r.id
      newLabel.value = ''
    }
    linking.active = false
    linking.from = ''
  }
  dragNode = null
  dragging.value = ''
  panStart = null
}

function zoomAt(factor: number, clientX?: number, clientY?: number) {
  const oldK = view.k
  const newK = Math.min(3, Math.max(0.35, oldK * factor))
  if (newK === oldK) return
  if (clientX != null && clientY != null) {
    const p = clientToWorld(clientX, clientY)
    view.tx = view.tx + p.x * (oldK - newK)
    view.ty = view.ty + p.y * (oldK - newK)
  } else {
    const px = (500 - view.tx) / oldK
    const py = (340 - view.ty) / oldK
    view.tx = 500 - px * newK
    view.ty = 340 - py * newK
  }
  view.k = newK
}
function zoomBy(factor: number) {
  zoomAt(factor)
}
function onWheel(e: WheelEvent) {
  zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY)
}
function resetView() {
  view.k = 1
  view.tx = 0
  view.ty = 0
}
function reflow() {
  const list = store.bookCharacters
  const n = list.length
  list.forEach((c, i) => {
    const angle = (i / Math.max(1, n)) * Math.PI * 2 - Math.PI / 2
    store.updateCharacter(c.id, { x: 500 + Math.cos(angle) * 220, y: 340 + Math.sin(angle) * 220 })
  })
}
function addFromForm() {
  if (!relFrom.value || !relTo.value || relFrom.value === relTo.value) return
  const r = store.addRelation(relFrom.value, relTo.value, newKind.value, newLabel.value.trim())
  if (r) selectedEdge.value = r.id
  relFrom.value = ''
  relTo.value = ''
  newLabel.value = ''
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && linking.active) {
    linking.active = false
    linking.from = ''
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  // 给尚未定位的人物写入初始坐标，保证两个窗口看到的关系图布局一致
  const list = store.bookCharacters.filter((c) => typeof c.x !== 'number' || typeof c.y !== 'number')
  if (list.length) {
    const l = layoutGraph(store.bookCharacters, store.bookRelations, { cx: 500, cy: 340, radius: 220, iterations: 60 })
    for (const c of list) {
      const node = l.nodes.find((n) => n.id === c.id)
      if (node) store.updateCharacter(c.id, { x: node.x, y: node.y })
    }
  }
})
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))
</script>
