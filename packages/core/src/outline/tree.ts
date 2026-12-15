/**
 * 大纲树：同一份树数据驱动「幕布式折叠大纲」与「思维导图」双视图。
 * 提供树的增删、排序、折叠、以及 mindmap 布局计算（纯数据，不含渲染）。
 */
import type { ID, OutlineNode } from '../types.js'

export function buildTree(nodes: OutlineNode[]): OutlineNode[] {
  const map = new Map<ID, OutlineNode>()
  const roots: OutlineNode[] = []
  for (const n of nodes) map.set(n.id, { ...n, children: [] })
  for (const n of map.values()) {
    if (n.parentId && map.has(n.parentId)) map.get(n.parentId)!.children.push(n)
    else roots.push(n)
  }
  return roots.sort((a, b) => a.order - b.order)
}

export function insertNode(
  nodes: OutlineNode[],
  parentId: ID | null,
  title: string,
  id: ID,
  bookId: ID
): OutlineNode[] {
  const siblings = nodes.filter((n) => n.parentId === parentId)
  return [
    ...nodes,
    {
      id,
      bookId,
      parentId,
      title,
      content: '',
      order: siblings.length,
      collapsed: false,
      colorIndex: depthOf(nodes, parentId) % 6,
      children: [],
    },
  ]
}

function depthOf(nodes: OutlineNode[], id: ID | null): number {
  let d = 0
  let cur = id
  while (cur) {
    const n = nodes.find((x) => x.id === cur)
    if (!n) break
    d++
    cur = n.parentId
  }
  return d
}

export function removeSubtree(nodes: OutlineNode[], id: ID): OutlineNode[] {
  const remove = new Set<ID>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const n of nodes) {
      if (n.parentId && remove.has(n.parentId) && !remove.has(n.id)) {
        remove.add(n.id)
        grew = true
      }
    }
  }
  return nodes.filter((n) => !remove.has(n.id))
}

/** 思维导图布局：横向树，返回每个节点的坐标（供 SVG 渲染）。 */
export interface MindmapLayout {
  nodes: Array<{ id: ID; title: string; x: number; y: number; colorIndex: number }>
  edges: Array<{ from: ID; to: ID }>
  width: number
  height: number
}

export function layoutMindmap(
  nodes: OutlineNode[],
  opts: { colWidth?: number; rowHeight?: number; originX?: number; originY?: number } = {}
): MindmapLayout {
  const colWidth = opts.colWidth ?? 220
  const rowHeight = opts.rowHeight ?? 48
  const originX = opts.originX ?? 60
  const originY = opts.originY ?? 60
  const roots = buildTree(nodes)
  const out: MindmapLayout = { nodes: [], edges: [], width: 0, height: 0 }
  let leafCursor = 0

  const walk = (node: OutlineNode, depth: number) => {
    const children = (node.children ?? []).sort((a, b) => a.order - b.order)
    let y: number
    if (children.length === 0) {
      y = originY + leafCursor * rowHeight
      leafCursor++
    } else {
      const childYs = children.map((c) => walk(c, depth + 1))
      y = (childYs[0] + childYs[childYs.length - 1]) / 2
    }
    if (depth > 0) out.edges.push({ from: node.parentId!, to: node.id })
    out.nodes.push({
      id: node.id,
      title: node.title,
      x: originX + depth * colWidth,
      y,
      colorIndex: node.colorIndex,
    })
    return y
  }
  roots.forEach((r) => walk(r, 0))
  out.width = originX * 2 + Math.max(1, Math.max(...out.nodes.map((n) => n.x), 0)) + colWidth
  out.height = Math.max(rowHeight * 2, leafCursor * rowHeight) + originY
  return out
}
