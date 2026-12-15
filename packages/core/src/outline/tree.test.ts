import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutMindmap, type MindmapLayout } from './tree.js'
import type { OutlineNode } from '../types.js'

function n(id: string, parentId: string | null, order: number, collapsed = false): OutlineNode {
  return {
    id,
    bookId: 'b',
    parentId,
    title: id,
    content: '',
    order,
    collapsed,
    colorIndex: 0,
    children: [],
  }
}

test('思维导图：折叠节点隐藏其子树，并保留子节点数量', () => {
  const nodes = [n('root', null, 0, true), n('a', 'root', 0), n('b', 'root', 1), n('a1', 'a', 0)]
  const collapsed: MindmapLayout = layoutMindmap(nodes)
  assert.equal(collapsed.nodes.length, 1)
  assert.equal(collapsed.nodes[0].hasChildren, true)
  assert.equal(collapsed.nodes[0].childCount, 2)
  assert.equal(collapsed.nodes[0].collapsed, true)
  assert.equal(collapsed.edges.length, 0)

  const expanded = layoutMindmap([n('root', null, 0, false), n('a', 'root', 0), n('b', 'root', 1), n('a1', 'a', 0)])
  assert.equal(expanded.nodes.length, 4)
  assert.equal(expanded.edges.length, 3)
  const a = expanded.nodes.find((x) => x.id === 'a')!
  assert.equal(a.hasChildren, true)
  assert.equal(a.childCount, 1)
  const b = expanded.nodes.find((x) => x.id === 'b')!
  assert.equal(b.hasChildren, false)
})

test('思维导图：叶子节点折叠标记不影响布局', () => {
  const nodes = [n('root', null, 0, true)]
  const l = layoutMindmap(nodes)
  assert.equal(l.nodes.length, 1)
  assert.equal(l.nodes[0].hasChildren, false)
  assert.equal(l.nodes[0].childCount, 0)
})
