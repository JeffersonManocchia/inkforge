<template>
  <div class="outline-panel">
    <template v-if="mode === 'outline'">
      <div class="row" style="margin-bottom:10px">
        <button class="btn sm" @click="store.addOutline(null, '新大纲节点')">+ 根节点</button>
        <span class="hint">点击展开/折叠，双击文字可编辑</span>
      </div>
      <div v-for="n in roots" :key="n.id">
        <TreeNode :node="n" :depth="0" />
      </div>
      <div v-if="!roots.length" class="hint">还没有大纲。点击「+ 根节点」开始，或双击编辑。</div>
    </template>

    <template v-else>
      <div class="row" style="margin-bottom:6px">
        <button class="btn sm" @click="store.addOutline(null, '新节点')">+ 节点</button>
        <span class="hint">大纲与思维导图共享同一棵树，切换无损</span>
      </div>
      <svg class="relation-svg" :viewBox="`0 0 ${layout.width} ${layout.height}`" preserveAspectRatio="xMinYMin meet">
        <line
          v-for="(e,i) in layout.edges" :key="i"
          :x1="pos(e.from).x" :y1="pos(e.from).y"
          :x2="pos(e.to).x" :y2="pos(e.to).y"
          :stroke="branchColor(pos(e.to).colorIndex)" stroke-width="1.5"
        />
        <g v-for="n in layout.nodes" :key="n.id" @click="promptDetail(n.id)">
          <rect
            :x="n.x" :y="n.y - 18" :width="nodeWidth(n.title)" height="36" rx="8"
            :fill="branchColor(n.colorIndex)" opacity="0.12"
            :stroke="branchColor(n.colorIndex)" stroke-width="1"
          />
          <text :x="n.x + 10" :y="n.y + 4" :fill="branchColor(n.colorIndex)" font-size="12">{{ trim(n.title) }}</text>
        </g>
      </svg>
    </template>
  </div>
</template>

<script setup lang="ts">
import { defineComponent, h, computed, type VNodeChild } from 'vue'
import { buildTree, layoutMindmap } from '@inkforge/core'
import { useStore } from '../store'
import type { OutlineNode } from '@inkforge/core'

const props = defineProps<{ mode: 'outline' | 'mindmap' }>()
const store = useStore()
const roots = computed(() => buildTree(store.outlines))
const layout = computed(() => layoutMindmap(store.outlines, { colWidth: 180, rowHeight: 46 }))

const colors = ['#4f7cff', '#e05a5a', '#3aa675', '#b06ad4', '#d99a2b', '#2c9bb5']
function branchColor(i: number) { return colors[i % colors.length] }
function nodeWidth(t: string) { return Math.max(90, Math.min(160, t.length * 13 + 20)) }
function trim(t: string) { return t.length > 10 ? t.slice(0, 10) + '…' : t }
function pos(id: string) {
  const n = layout.value.nodes.find((x) => x.id === id)
  return n ?? { x: 0, y: 0, colorIndex: 0 }
}
function promptDetail(id: string) {
  const node = store.outlines.find((x) => x.id === id)
  if (!node) return
  const v = window.prompt(`节点：${node.title}\n补充内容`, node.content || '')
  if (v !== null) store.updateOutline(id, { content: v })
}

const TreeNode: ReturnType<typeof defineComponent> = defineComponent({
  name: 'TreeNode',
  props: { node: { type: Object as () => OutlineNode, required: true }, depth: { type: Number, default: 0 } },
  setup(p): () => VNodeChild {
    const node = computed(() => store.outlines.find((x) => x.id === p.node.id) ?? p.node)
    const hasChildren = computed(() => store.outlines.some((x) => x.parentId === node.value.id))
    const children = computed(() => buildTree(store.outlines).find((r) => r.id === node.value.id)?.children ?? [])
    return (): VNodeChild => h('div', [
      h('div', {
        class: 'outline-node-row',
        style: { paddingLeft: `${6 + p.depth * 16}px` },
      }, [
        h('span', {
          class: 'caret',
          onClick: () => hasChildren.value && store.toggleOutline(node.value.id),
        }, hasChildren.value ? (node.value.collapsed ? '▸' : '▾') : '·'),
        h('input', {
          value: node.value.title,
          onChange: (e: Event) => store.updateOutline(node.value.id, { title: (e.target as HTMLInputElement).value }),
        }),
        h('button', { class: 'btn sm', onClick: () => store.addOutline(node.value.id, '子节点') }, '+'),
        h('button', { class: 'btn sm danger', onClick: () => store.removeOutline(node.value.id) }, '×'),
      ]),
      !node.value.collapsed && children.value.map((c) =>
        h(TreeNode, { key: c.id, node: c, depth: p.depth + 1 })
      ),
    ])
  },
})
</script>

<style scoped>
.outline-panel { min-height: 100%; }
</style>
