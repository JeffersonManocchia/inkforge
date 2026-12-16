<template>
  <div class="editor-window">
    <div class="win-tabs">
      <button class="btn sm" :class="{ active: mode === 'outline' }" @click="mode = 'outline'">大纲</button>
      <button class="btn sm" :class="{ active: mode === 'mindmap' }" @click="mode = 'mindmap'">思维导图</button>
      <span class="hint" style="margin-left:8px">
        {{ mode === 'outline' ? '幕布式折叠大纲：点击标题编辑，展开节点查看/填写细纲' : '点击导图节点查看并编辑，同一棵树与大纲实时互通' }}
      </span>
    </div>

    <template v-if="mode === 'outline'">
      <div class="win-toolbar">
        <button class="btn primary sm" @click="addRoot">+ 根节点</button>
        <span class="hint">共 {{ store.bookOutlines.length }} 个节点</span>
      </div>
      <div class="ol-layout">
        <div class="ol-list">
          <div
            v-for="row in flatRows"
            :key="row.node.id"
            class="ol-row"
            :class="{ selected: selectedId === row.node.id }"
            :style="{ paddingLeft: `${10 + row.depth * 22}px` }"
          >
            <span
              class="caret"
              :class="{ clickable: row.hasChildren }"
              @click="toggle(row.node)"
            >{{ row.hasChildren ? (row.node.collapsed ? '▸' : '▾') : '·' }}</span>
            <input
              class="ol-title-input"
              :value="row.node.title"
              placeholder="节点标题"
              @focus="selectedId = row.node.id"
              @change="onTitle(row.node.id, $event)"
            />
            <button class="btn sm" @click="addChild(row.node.id)">+ 子节点</button>
            <button class="btn sm" @click="selectedId = row.node.id">详情</button>
            <button class="btn sm danger" @click="removeNode(row.node.id)">×</button>
          </div>
          <div v-if="!flatRows.length" class="hint" style="padding:18px">
            还没有大纲。点击「+ 根节点」开始搭建卷纲/章纲，或直接在本窗口切换思维导图视图。
          </div>
        </div>
        <div class="ol-detail" v-if="selectedNode">
          <div class="sec-title" style="margin-top:0">节点详情</div>
          <div class="field">
            <label>节点标题</label>
            <input :value="selectedNode.title" @input="onTitleInput(selectedNode.id, $event)" />
          </div>
          <div class="field">
            <label>补充内容 / 细纲</label>
            <textarea
              style="min-height:220px"
              :value="selectedNode.content"
              placeholder="记录这段剧情的起因、冲突、转折、伏笔……"
              @input="onContentInput(selectedNode.id, $event)"
            ></textarea>
          </div>
          <div class="row wrap">
            <button class="btn sm" @click="addChild(selectedNode.id)">+ 添加子节点</button>
            <button
              class="btn sm"
              :class="{ primary: !convertedToStory(selectedNode.id) }"
              data-action="outline-to-story"
              title="把该大纲节点的标题与补充内容转为小说节点（细纲带入、默认未分卷）；已转换过的不会重复创建"
              @click="convertToStory(selectedNode)"
            >{{ convertedToStory(selectedNode.id) ? '已转为小说节点' : '转为小说节点' }}</button>
            <button class="btn sm danger" @click="removeNode(selectedNode.id)">删除此节点</button>
          </div>
          <div
            v-if="convertMsg && convertMsg.id === selectedNode.id"
            class="ol-convert-msg"
            :class="{ ok: convertMsg.ok }"
            data-role="convert-msg"
          >{{ convertMsg.text }}</div>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="win-toolbar">
        <button class="btn primary sm" @click="addRoot">+ 根节点</button>
        <button class="btn sm" :disabled="!selectedNode" @click="selectedId && addChild(selectedId)">+ 子节点</button>
        <button class="btn sm danger" :disabled="!selectedNode" @click="selectedId && removeNode(selectedId)">删除节点</button>
        <span class="hint">单击选中 · 双击改名 · Delete 删除选中 · 拖动节点排序（跨分支会二次确认）</span>
        <div class="spacer"></div>
        <button class="btn sm" @click="store.setAllOutlineCollapsed(false)">全部展开</button>
        <button class="btn sm" @click="store.setAllOutlineCollapsed(true)">全部收起</button>
      </div>
      <div class="mm-layout">
        <div class="mm-canvas">
          <div
            v-if="layout.nodes.length"
            ref="mmStage"
            class="mm-stage"
            :style="{ width: svgW + 'px', height: svgH + 'px' }"
          >
            <svg
              class="mm-svg"
              :width="svgW"
              :height="svgH"
              :viewBox="`0 0 ${svgW} ${svgH}`"
              @click="onStageClick"
              @pointermove="onDragMove"
              @pointerup="onDragUp"
              @pointercancel="onDragUp"
            >
              <path
                v-for="(e, i) in layout.edges"
                :key="'e' + i"
                :d="edgePath(e.from, e.to)"
                fill="none"
                :stroke="branchColor(posOf(e.from).colorIndex)"
                stroke-width="1.8"
                opacity="0.65"
              />
              <g
                v-for="n in layout.nodes"
                :key="n.id"
                class="mm-node"
                :class="{
                  selected: selectedId === n.id,
                  collapsed: n.collapsed,
                  dragging: dragState.active && dragState.id === n.id,
                  'drag-over': dragState.active && dragState.overId === n.id,
                }"
                :transform="`translate(${n.x}, ${n.y - 20})`"
                @click.stop="onNodeClick(n)"
                @dblclick.stop="startRename(n)"
                @pointerdown="onNodePointerDown($event, n)"
              >
                <rect
                  :width="nodeW(n.title)"
                  height="40"
                  rx="9"
                  :fill="branchColor(n.colorIndex)"
                  :fill-opacity="selectedId === n.id ? 0.24 : 0.12"
                  :stroke="branchColor(n.colorIndex)"
                  :stroke-width="selectedId === n.id ? 2.4 : 1.2"
                />
                <text :x="12" y="25" font-size="13" fill="var(--text)">{{ trimTitle(n.title) }}</text>
                <g
                  v-if="n.hasChildren"
                  class="mm-toggle"
                  @click.stop="toggleNode(n.id)"
                  @dblclick.stop
                  @pointerdown.stop
                >
                  <title>{{ n.collapsed ? `展开 ${n.childCount} 个子节点` : '收起子节点' }}</title>
                  <rect
                    :x="nodeW(n.title) - (n.collapsed ? 6 : 4)"
                    y="9"
                    :width="n.collapsed ? 32 : 22"
                    height="22"
                    rx="11"
                    fill="var(--panel)"
                    :stroke="branchColor(n.colorIndex)"
                    stroke-width="1.4"
                  />
                  <text
                    :x="nodeW(n.title) + (n.collapsed ? 10 : 7)"
                    y="24"
                    text-anchor="middle"
                    font-size="11"
                    fill="var(--text)"
                    style="pointer-events: none"
                  >{{ n.collapsed ? `+${n.childCount}` : '−' }}</text>
                </g>
              </g>
            </svg>
            <input
              v-if="renameNode"
              ref="renameInput"
              v-model="renameText"
              class="mm-rename-input"
              :style="renameStyle"
              placeholder="节点标题"
              @click.stop
              @dblclick.stop
              @keydown.enter.prevent="commitRename"
              @keydown.esc.prevent="cancelRename"
              @blur="commitRename"
            />
            <div
              v-if="dragState.active"
              class="mm-drag-ghost"
              :style="{ left: dragState.x + 'px', top: dragState.y + 'px' }"
            >
              {{ dragTitle }}
            </div>
          </div>
          <div v-else class="hint" style="padding:24px">还没有大纲节点，点击「+ 根节点」开始。</div>
        </div>
        <div class="mm-detail" v-if="selectedNode">
          <div class="sec-title" style="margin-top:0">节点详情</div>
          <div class="field">
            <label>节点标题</label>
            <input :value="selectedNode.title" @input="onTitleInput(selectedNode.id, $event)" />
          </div>
          <div class="field">
            <label>补充内容 / 细纲</label>
            <textarea
              style="min-height:260px"
              :value="selectedNode.content"
              placeholder="记录剧情要点、人物动机、伏笔与转折……"
              @input="onContentInput(selectedNode.id, $event)"
            ></textarea>
          </div>
          <div class="row wrap">
            <button class="btn sm" @click="addChild(selectedNode.id)">+ 添加子节点</button>
            <button
              class="btn sm"
              :class="{ primary: !convertedToStory(selectedNode.id) }"
              data-action="outline-to-story"
              title="把该大纲节点的标题与补充内容转为小说节点（细纲带入、默认未分卷）；已转换过的不会重复创建"
              @click="convertToStory(selectedNode)"
            >{{ convertedToStory(selectedNode.id) ? '已转为小说节点' : '转为小说节点' }}</button>
            <button class="btn sm danger" @click="removeNode(selectedNode.id)">删除此节点</button>
          </div>
          <div
            v-if="convertMsg && convertMsg.id === selectedNode.id"
            class="ol-convert-msg"
            :class="{ ok: convertMsg.ok }"
            data-role="convert-msg"
          >{{ convertMsg.text }}</div>
        </div>
        <div v-else class="mm-detail hint" style="padding:20px">
          选择左侧任意节点后，可在此编辑标题与细纲；大纲与思维导图共用同一份数据。
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { buildTree, layoutMindmap, type OutlineNode, type MindmapNode } from '@inkforge/core'
import { useStore } from '../store'

const props = defineProps<{ initialMode?: 'outline' | 'mindmap' }>()
const store = useStore()
const mode = ref<'outline' | 'mindmap'>(props.initialMode === 'mindmap' ? 'mindmap' : 'outline')
const selectedId = ref('')

const branchColors = ['#4f7cff', '#e05a5a', '#3aa675', '#b06ad4', '#d99a2b', '#2c9bb5']
function branchColor(i: number) {
  return branchColors[i % branchColors.length]
}

interface FlatRow {
  node: OutlineNode
  depth: number
  hasChildren: boolean
}

const flatRows = computed<FlatRow[]>(() => {
  const out: FlatRow[] = []
  const roots = buildTree(store.bookOutlines)
  const walk = (nodes: OutlineNode[], depth: number) => {
    const sorted = [...nodes].sort((a, b) => a.order - b.order)
    for (const n of sorted) {
      const children = n.children ?? []
      out.push({ node: n, depth, hasChildren: children.length > 0 })
      if (!n.collapsed && children.length) walk(children, depth + 1)
    }
  }
  walk(roots, 0)
  return out
})

const layout = computed(() => layoutMindmap(store.bookOutlines, { colWidth: 230, rowHeight: 56, originX: 40, originY: 50 }))
const svgW = computed(() => Math.max(layout.value.width, 640))
const svgH = computed(() => Math.max(layout.value.height, 420))
const selectedNode = computed(() => store.bookOutlines.find((n) => n.id === selectedId.value) ?? null)

// ---- 大纲节点 → 小说节点（一键互转） ----
const convertMsg = ref<{ id: string; ok: boolean; text: string } | null>(null)
function convertedToStory(id: string): boolean {
  return store.bookStoryNodes.some((n) => n.sourceOutlineId === id)
}
function convertToStory(n: OutlineNode) {
  const r = store.convertOutlineToStoryNode(n.id)
  if (r.ok) {
    convertMsg.value = {
      id: n.id,
      ok: true,
      text: `已生成小说节点「${r.node?.title || n.title}」：细纲已带入、默认未分卷；可在「小说节点」窗口继续补充重要内容、选择分卷与关联章节。`,
    }
  } else if (r.existed) {
    convertMsg.value = {
      id: n.id,
      ok: false,
      text: `已存在由该大纲节点生成的小说节点「${r.node?.title || ''}」，未重复创建。可在「小说节点」窗口查看编辑。`,
    }
  } else {
    convertMsg.value = { id: n.id, ok: false, text: r.error || '转换失败' }
  }
}

// ---- 思维导图节点内联改名 ----
const renamingId = ref('')
const renameText = ref('')
const renameInput = ref<HTMLInputElement | null>(null)
const renameNode = computed(() => layout.value.nodes.find((n) => n.id === renamingId.value) ?? null)
const renameStyle = computed(() => {
  const n = renameNode.value
  if (!n) return {}
  return {
    left: `${n.x}px`,
    top: `${n.y - 20}px`,
    width: `${nodeW(renameText.value || n.title)}px`,
  }
})
function startRename(n: MindmapNode) {
  selectedId.value = n.id
  renamingId.value = n.id
  renameText.value = n.title
  void nextTick(() => {
    renameInput.value?.focus()
    renameInput.value?.select()
  })
}
function commitRename() {
  if (!renamingId.value) return
  const id = renamingId.value
  const v = renameText.value.trim()
  renamingId.value = ''
  if (v) store.updateOutline(id, { title: v })
}
function cancelRename() {
  renamingId.value = ''
}
function toggleNode(id: string) {
  store.toggleOutline(id)
}

function posOf(id: string) {
  return layout.value.nodes.find((n) => n.id === id) ?? { x: 0, y: 0, colorIndex: 0, title: '' }
}
function nodeW(title: string) {
  return Math.max(96, Math.min(210, title.length * 14 + 28))
}
function trimTitle(title: string) {
  const max = 12
  return title.length > max ? title.slice(0, max) + '…' : title || '未命名节点'
}
function edgePath(fromId: string, toId: string) {
  const a = posOf(fromId)
  const b = posOf(toId)
  const x1 = a.x + nodeW(a.title)
  const y1 = a.y
  const x2 = b.x
  const y2 = b.y
  const c = Math.max(30, (x2 - x1) / 2)
  return `M ${x1} ${y1} C ${x1 + c} ${y1}, ${x2 - c} ${y2}, ${x2} ${y2}`
}
function toggle(node: OutlineNode) {
  if (!store.bookOutlines.some((x) => x.parentId === node.id)) return
  store.toggleOutline(node.id)
}
function addRoot() {
  const n = store.addOutline(null, '新节点')
  selectedId.value = n.id
}
function addChild(parentId: string) {
  const parent = store.bookOutlines.find((x) => x.id === parentId)
  if (parent && parent.collapsed) store.updateOutline(parentId, { collapsed: false })
  const n = store.addOutline(parentId, '子节点')
  selectedId.value = n.id
}
function removeNode(id: string) {
  store.removeOutline(id)
  if (selectedId.value === id || !store.bookOutlines.some((n) => n.id === selectedId.value)) {
    selectedId.value = store.bookOutlines[0]?.id ?? ''
  }
}
function onTitle(id: string, e: Event) {
  const v = (e.target as HTMLInputElement).value.trim()
  if (v) store.updateOutline(id, { title: v })
  else (e.target as HTMLInputElement).value = store.bookOutlines.find((n) => n.id === id)?.title ?? ''
}
function onTitleInput(id: string, e: Event) {
  store.updateOutline(id, { title: (e.target as HTMLInputElement).value })
}
function onContentInput(id: string, e: Event) {
  store.updateOutline(id, { content: (e.target as HTMLTextAreaElement).value })
}

// ---- 思维导图节点拖拽排序 / 键盘快捷键 ----
const mmStage = ref<HTMLDivElement | null>(null)
const dragState = reactive({ id: '', active: false, startX: 0, startY: 0, x: 0, y: 0, overId: '' })
let suppressClickUntil = 0
const dragTitle = computed(() => {
  const n = store.bookOutlines.find((x) => x.id === dragState.id)
  return n ? trimTitle(n.title) : ''
})

function nodeWidthOf(n: MindmapNode) {
  return nodeW(n.title) + (n.hasChildren ? 26 : 0)
}
function hitNodeAt(px: number, py: number, ignoreId: string): MindmapNode | null {
  const ns = layout.value.nodes
  for (let i = ns.length - 1; i >= 0; i--) {
    const n = ns[i]
    if (n.id === ignoreId) continue
    if (px >= n.x - 4 && px <= n.x + nodeWidthOf(n) && py >= n.y - 24 && py <= n.y + 24) return n
  }
  return null
}
function stagePoint(e: PointerEvent): { x: number; y: number } | null {
  const el = mmStage.value
  if (!el) return null
  const rect = el.getBoundingClientRect()
  return { x: e.clientX - rect.left, y: e.clientY - rect.top }
}
function onNodeClick(n: MindmapNode) {
  if (Date.now() < suppressClickUntil) return
  selectedId.value = n.id
}
function onStageClick() {
  if (Date.now() < suppressClickUntil) return
  selectedId.value = ''
}
function onNodePointerDown(e: PointerEvent, n: MindmapNode) {
  if (e.button !== 0) return
  dragState.id = n.id
  dragState.active = false
  dragState.startX = e.clientX
  dragState.startY = e.clientY
  dragState.overId = ''
}
function onDragMove(e: PointerEvent) {
  if (!dragState.id) return
  if (!dragState.active) {
    if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) < 5) return
    dragState.active = true
    try {
      mmStage.value?.setPointerCapture?.(e.pointerId)
    } catch {
      /* 忽略 */
    }
  }
  const p = stagePoint(e)
  if (!p) return
  dragState.x = p.x
  dragState.y = p.y
  const hit = hitNodeAt(p.x, p.y, dragState.id)
  dragState.overId = hit ? hit.id : ''
}
function onDragUp(e: PointerEvent) {
  if (!dragState.id) return
  const wasActive = dragState.active
  const dragId = dragState.id
  try {
    if (mmStage.value?.hasPointerCapture?.(e.pointerId)) mmStage.value.releasePointerCapture(e.pointerId)
  } catch {
    /* 忽略 */
  }
  if (wasActive) {
    suppressClickUntil = Date.now() + 350
    const p = stagePoint(e)
    const hit = p ? hitNodeAt(p.x, p.y, dragId) : null
    const drag = store.bookOutlines.find((n) => n.id === dragId)
    if (hit && drag) {
      if (drag.parentId === hit.parentId) {
        const pos: 'before' | 'after' = p && p.y < hit.y ? 'before' : 'after'
        store.reorderOutline(dragId, hit.id, pos)
      } else {
        const ok = window.confirm(
          `跨分支移动确认\n\n将「${drag.title || '未命名节点'}」移动到「${hit.title || '未命名节点'}」下作为最后一个子节点？`
        )
        if (ok) {
          const done = store.reparentOutline(dragId, hit.id)
          if (!done) window.alert('无法移动：不能把节点移动到它自己的子孙节点下。')
        }
      }
    }
  }
  dragState.id = ''
  dragState.active = false
  dragState.overId = ''
}
function onKeyDown(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  if (renamingId.value) return
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId.value) {
    e.preventDefault()
    removeNode(selectedId.value)
  } else if (e.key === 'Escape') {
    selectedId.value = ''
    cancelRename()
  }
}

onMounted(() => {
  if (!store.bookOutlines.length) {
    // 首次打开且无节点时给一个示例根，便于直接上手
    store.addOutline(null, '主线剧情')
  }
  selectedId.value = store.bookOutlines[0]?.id ?? ''
  window.addEventListener('keydown', onKeyDown)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
})
</script>
