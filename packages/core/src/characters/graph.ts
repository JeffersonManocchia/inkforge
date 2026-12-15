/**
 * 人物关系图：人物卡片 + 关系网络的共享逻辑。
 * 提供力导向布局的简化实现（纯数据），桌面端用 SVG 渲染。
 */
import type { Character, CharacterRelation, ID } from '../types.js'
import { importanceRadius } from './importance.js'

export interface GraphNode {
  id: ID
  name: string
  color: string
  x: number
  y: number
  /** 角色重要性（可空），用于图上的档位徽标。 */
  importance?: string
  /** 节点半径：由角色重要性换算，主角更大。 */
  radius: number
}

export interface GraphEdge {
  id: ID
  from: ID
  to: ID
  kind: string
  label: string
}

export interface GraphLayout {
  nodes: GraphNode[]
  edges: GraphEdge[]
}

/** 环形初始布局 + 若干次斥力迭代，足够中小规模人物关系图使用。 */
export function layoutGraph(
  characters: Character[],
  relations: CharacterRelation[],
  opts: { cx?: number; cy?: number; radius?: number; iterations?: number } = {}
): GraphLayout {
  const cx = opts.cx ?? 320
  const cy = opts.cy ?? 260
  const radius = opts.radius ?? 180
  const n = characters.length
  const nodes: GraphNode[] = characters.map((c, i) => {
    if (typeof c.x === 'number' && typeof c.y === 'number') {
      return {
        id: c.id,
        name: c.name,
        color: c.color || '#4f7cff',
        x: c.x,
        y: c.y,
        importance: c.importance,
        radius: importanceRadius(c.importance),
      }
    }
    const angle = (i / Math.max(1, n)) * Math.PI * 2 - Math.PI / 2
    return {
      id: c.id,
      name: c.name,
      color: c.color || '#4f7cff',
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      importance: c.importance,
      radius: importanceRadius(c.importance),
    }
  })
  const pinned = new Set(
    characters
      .filter((c) => typeof c.x === 'number' && typeof c.y === 'number')
      .map((c) => c.id)
  )
  const pos = new Map(nodes.map((node) => [node.id, node]))
  const edges: GraphEdge[] = relations
    .filter((r) => pos.has(r.from) && pos.has(r.to))
    .map((r) => ({ id: r.id, from: r.from, to: r.to, kind: r.kind, label: r.label }))

  const iterations = opts.iterations ?? 60
  for (let it = 0; it < iterations; it++) {
    // 节点间斥力（手动固定坐标的节点不参与位移）
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        let dx = a.x - b.x
        let dy = a.y - b.y
        let d2 = dx * dx + dy * dy
        if (d2 < 1) {
          dx = Math.random() - 0.5
          dy = Math.random() - 0.5
          d2 = 1
        }
        const force = 1200 / d2
        const d = Math.sqrt(d2)
        const fx = (dx / d) * force
        const fy = (dy / d) * force
        if (!pinned.has(a.id)) {
          a.x += fx
          a.y += fy
        }
        if (!pinned.has(b.id)) {
          b.x -= fx
          b.y -= fy
        }
      }
    }
    // 边的引力
    for (const e of edges) {
      const a = pos.get(e.from)!
      const b = pos.get(e.to)!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const d = Math.max(1, Math.hypot(dx, dy))
      const force = (d - 140) * 0.02
      if (!pinned.has(a.id)) {
        a.x += (dx / d) * force
        a.y += (dy / d) * force
      }
      if (!pinned.has(b.id)) {
        b.x -= (dx / d) * force
        b.y -= (dy / d) * force
      }
    }
    // 向中心的弱回拉，避免整体漂移
    for (const node of nodes) {
      if (pinned.has(node.id)) continue
      node.x += (cx - node.x) * 0.01
      node.y += (cy - node.y) * 0.01
    }
  }
  return { nodes, edges }
}

/** 正文人物高亮：找出文本中出现的所有人物名（含别名）。 */
export function highlightCharacters(text: string, characters: Character[]) {
  const hits: Array<{ start: number; end: number; name: string; characterId: ID }> = []
  for (const c of characters) {
    for (const name of [c.name, ...c.aliases]) {
      if (!name) continue
      let from = 0
      while (true) {
        const i = text.indexOf(name, from)
        if (i === -1) break
        hits.push({ start: i, end: i + name.length, name, characterId: c.id })
        from = i + name.length
      }
    }
  }
  return hits.sort((a, b) => a.start - b.start)
}
