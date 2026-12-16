import assert from 'node:assert/strict'
import test from 'node:test'
import type { Book, StoryNode } from '../types.js'
import { buildStoryNodesDocx } from './exporter.js'

function mkBook(): Book {
  return {
    id: 'b1',
    title: '测试书',
    author: '作者',
    createdAt: 0,
    updatedAt: 0,
    volumes: [
      {
        id: 'v1',
        bookId: 'b1',
        title: '第一卷 初遇',
        order: 0,
        chapters: [
          { id: 'c1', volumeId: 'v1', title: '第一章 起点', content: '正文', order: 0, createdAt: 0, updatedAt: 0, rev: 1, hash: '' },
        ],
      },
      { id: 'v2', bookId: 'b1', title: '第二卷 远行', order: 1, chapters: [] },
    ],
  }
}

function mkNode(patch: Partial<StoryNode>): StoryNode {
  return {
    id: 'n1',
    bookId: 'b1',
    title: '节点',
    summary: '细纲',
    keyPoints: [],
    links: [],
    order: 0,
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  }
}

test('buildStoryNodesDocx 生成有效的 docx（PK 头、跨卷与未分卷、空节点也能导出）', async () => {
  const nodes: StoryNode[] = [
    mkNode({
      id: 'n1',
      volumeId: 'v1',
      title: '退婚与觉醒',
      summary: '第一行细纲\n第二行细纲',
      keyPoints: [{ id: 'k1', text: '退婚', done: true }],
      chapterIds: ['c1'],
      dueDate: '2026-12-31',
      plannedWords: 8000,
      links: [{ id: 'l1', kind: 'foreshadow', name: '婚约玉简', note: '开局伏笔', resolved: false }],
    }),
    mkNode({ id: 'n2', volumeId: 'v2', title: '异乡风波', order: 0 }),
    mkNode({ id: 'n3', title: '未分卷节点', summary: '', order: 0 }),
    mkNode({ id: 'n4', bookId: 'other', title: '别的书节点' }),
  ]
  const bytes = await buildStoryNodesDocx(mkBook(), nodes, { generatedAt: 0 })
  assert.ok(bytes instanceof Uint8Array)
  assert.ok(bytes.length > 500)
  assert.equal(bytes[0], 0x50)
  assert.equal(bytes[1], 0x4b)

  // 没有节点也能生成文档
  const empty = await buildStoryNodesDocx(mkBook(), [])
  assert.ok(empty.length > 500)
  assert.equal(empty[0], 0x50)
})
