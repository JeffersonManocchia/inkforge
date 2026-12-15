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
        <span class="hint">共 {{ store.outlines.length }} 个节点</span>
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
            <button class="btn sm danger" @click="removeNode(selectedNode.id)">删除此节点</button>
          </div>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="win-toolbar">
        <button class="btn primary sm" @click="addRoot">+ 根节点</button>
        <button class="btn sm" :disabled="!selectedNode" @click="selectedId && addChild(selectedId)">+ 子节点</button>
        <button class="btn sm danger" :disabled="!selectedNode" @click="selectedId && removeNode(selectedId)">删除节点</button>
        <span class="hint">点击节点选中，在右侧编辑标题与细纲</span>
      </div>
      <div class="mm-layout">
        <div class="mm-canvas">
          <svg
            v-if="layout.nodes.length"
            class="mm-svg"
            :width="Math.max(layout.width, 640)"
            :height="Math.max(layout.height, 420)"
            :viewBox="`0 0 ${Math.max(layout.width, 640)} ${Math.max(layout.height, 420)}`"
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
              :transform="`translate(${n.x}, ${n.y - 20})`"
              @click="selectedId = n.id"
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
            </g>
          </svg>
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
            <button class="btn sm danger" @click="removeNode(selectedNode.id)">删除此节点</button>
          </div>
        </div>
        <div v-else class="mm-detail hint" style="padding:20px">
          选择左侧任意节点后，可在此编辑标题与细纲；大纲与思维导图共用同一份数据。
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { buildTree, layoutMindmap, type OutlineNode } from '@inkforge/core'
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
  const roots = buildTree(store.outlines)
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

const layout = computed(() => layoutMindmap(store.outlines, { colWidth: 230, rowHeight: 56, originX: 40, originY: 50 }))
const selectedNode = computed(() => store.outlines.find((n) => n.id === selectedId.value) ?? null)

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
  if (!store.outlines.some((x) => x.parentId === node.id)) return
  store.toggleOutline(node.id)
}
function addRoot() {
  const n = store.addOutline(null, '新节点')
  selectedId.value = n.id
}
function addChild(parentId: string) {
  const parent = store.outlines.find((x) => x.id === parentId)
  if (parent && parent.collapsed) store.updateOutline(parentId, { collapsed: false })
  const n = store.addOutline(parentId, '子节点')
  selectedId.value = n.id
}
function removeNode(id: string) {
  store.removeOutline(id)
  if (selectedId.value === id || !store.outlines.some((n) => n.id === selectedId.value)) {
    selectedId.value = store.outlines[0]?.id ?? ''
  }
}
function onTitle(id: string, e: Event) {
  const v = (e.target as HTMLInputElement).value.trim()
  if (v) store.updateOutline(id, { title: v })
  else (e.target as HTMLInputElement).value = store.outlines.find((n) => n.id === id)?.title ?? ''
}
function onTitleInput(id: string, e: Event) {
  store.updateOutline(id, { title: (e.target as HTMLInputElement).value })
}
function onContentInput(id: string, e: Event) {
  store.updateOutline(id, { content: (e.target as HTMLTextAreaElement).value })
}

onMounted(() => {
  if (!store.outlines.length) {
    // 首次打开且无节点时给一个示例根，便于直接上手
    store.addOutline(null, '主线剧情')
  }
  selectedId.value = store.outlines[0]?.id ?? ''
})
</script>
