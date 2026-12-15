import assert from 'node:assert/strict'
import test from 'node:test'
import {
  detectKeyPointMatches,
  extractKeywords,
  keyPointKeywords,
  nodeProgress,
  nodeStatus,
} from './storyNodes.js'
import type { StoryNodeKeyPoint } from '../types.js'

test('nodeProgress 按重要内容清单派生完成度，可全部勾选或取消', () => {
  const kps: StoryNodeKeyPoint[] = [
    { id: 'k1', text: '退婚', done: true },
    { id: 'k2', text: '觉醒金手指', done: false },
    { id: 'k3', text: '离开家族出门历练', done: false },
  ]
  assert.deepEqual(nodeProgress({ keyPoints: kps }), { total: 3, done: 1, pct: 33, completed: false })
  kps.forEach((k) => (k.done = true))
  assert.deepEqual(nodeProgress({ keyPoints: kps }), { total: 3, done: 3, pct: 100, completed: true })
  kps[0].done = false
  assert.equal(nodeProgress({ keyPoints: kps }).completed, false)
  // 无重要内容时用手动完成
  assert.equal(nodeProgress({ keyPoints: [], manualDone: true }).completed, true)
  assert.equal(nodeProgress({ keyPoints: [] }).completed, false)
})

test('extractKeywords 切分重要内容并去掉常见动词前缀', () => {
  assert.deepEqual(extractKeywords('退婚、觉醒金手指、离开家族出门历练'), ['退婚', '觉醒金手指', '金手指', '离开家族出门历练', '家族出门历练'])
  assert.equal(keyPointKeywords({ text: '退婚', keywords: ['退婚', '休妻'] }).join('|'), '退婚|休妻')
  // 显式关键词优先，空数组回退自动提取
  assert.deepEqual(keyPointKeywords({ text: '宗门大比', keywords: [] }), ['宗门大比'])
})

test('detectKeyPointMatches 按关键词命中正文', () => {
  const kps: StoryNodeKeyPoint[] = [
    { id: 'k1', text: '退婚', done: false },
    { id: 'k2', text: '觉醒金手指', keywords: ['金手指', '老爷爷'], done: false },
    { id: 'k3', text: '离开家族', keywords: ['离开家族'], done: false },
  ]
  const text = '萧炎被纳兰嫣然退婚，洞中他觉醒了老爷爷戒指。'
  const r = detectKeyPointMatches(text, kps)
  assert.equal(r[0].matched, true)
  assert.deepEqual(r[0].hits, ['退婚'])
  assert.equal(r[1].matched, true)
  assert.deepEqual(r[1].hits, ['老爷爷'])
  assert.equal(r[2].matched, false)
})

test('nodeStatus 派生状态', () => {
  assert.equal(nodeStatus({ keyPoints: [], summary: '' }), 'todo')
  assert.equal(nodeStatus({ keyPoints: [], summary: '有细纲' }), 'doing')
  assert.equal(
    nodeStatus({ keyPoints: [{ id: 'k', text: 'x', done: true }], summary: '' }),
    'done'
  )
})
