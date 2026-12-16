import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildNodeEvalBatches,
  mergeNodeEvalResults,
  nodeEvalProgress,
  parseNodeEvalResponse,
  splitChapterContent,
} from './nodeEval.js'

test('splitChapterContent 按段落切片且超长段落硬切', () => {
  assert.deepEqual(splitChapterContent('   ', 500), [])
  assert.deepEqual(splitChapterContent('第一段\n第二段', 500), ['第一段\n第二段'])
  const chunks = splitChapterContent(['a'.repeat(120), 'b'.repeat(120), 'c'.repeat(120)].join('\n'), 250)
  assert.deepEqual(chunks, ['a'.repeat(120) + '\n' + 'b'.repeat(120), 'c'.repeat(120)])
  const hard = splitChapterContent('x'.repeat(450), 200)
  assert.equal(hard.length, 3)
  assert.equal(hard.join(''), 'x'.repeat(450))
})

test('buildNodeEvalBatches 多章节按章数/字数分批并跳过空章', () => {
  const chapters = Array.from({ length: 12 }, (_, i) => ({
    id: 'c' + (i + 1),
    title: '第' + (i + 1) + '章',
    volumeTitle: i < 6 ? '第一卷' : '第二卷',
    content: `正文${i + 1}：` + '字'.repeat(80),
  }))
  chapters[4].content = '   ' // 空章跳过
  const batches = buildNodeEvalBatches(chapters, { maxCharsPerBatch: 6500, maxChaptersPerBatch: 6 })
  assert.equal(batches.length, 2)
  assert.equal(batches[0].index, 1)
  assert.equal(batches[0].chapters.length, 6)
  assert.equal(batches[1].chapters.length, 5)
  assert.ok(batches[0].text.includes('【第1段｜第一卷 / 第1章】'))
  assert.ok(batches[0].text.includes('【第6段｜第二卷 / 第7章】'))
  assert.ok(batches[0].sourceText.includes('正文1：'))
  assert.ok(!batches[0].sourceText.includes('正文5：'))
  assert.ok(!batches[0].sourceText.includes('正文8：'))
  assert.ok(batches[1].sourceText.includes('正文8：'))
  assert.ok(batches[1].text.includes('【第1段｜第二卷 / 第8章】'))
  // 字数上限：每章 100 字左右，maxChars=350 时每批不超过 350 字
  const small = buildNodeEvalBatches(chapters.filter((c) => c.content.trim()).slice(0, 6), { maxCharsPerBatch: 350, maxChaptersPerBatch: 6 })
  assert.equal(small.length, 2)
  assert.ok(small.every((b) => b.chars <= 350))
})

test('buildNodeEvalBatches 单章超长时切成多个片段', () => {
  const content = Array.from({ length: 10 }, (_, i) => `这是第${i + 1}段，` + '内容'.repeat(60)).join('\n')
  const batches = buildNodeEvalBatches([{ id: 'c1', title: '长章', content }], { maxCharsPerBatch: 500 })
  assert.ok(batches.length >= 3)
  assert.ok(batches[0].chapters[0].parts === batches.length)
  assert.ok(batches[0].text.includes('（片段 1/'))
  assert.equal(
    batches.map((b) => b.chapters[0].content).join('\n'),
    content // 只在段落边界切分，去掉换行再拼回即还原原文
  )
})

test('parseNodeEvalResponse 校验证据为正文原文子串（忽略空白），并兼容字段别名', () => {
  const kps = [
    { id: 'k1', text: '退婚' },
    { id: 'k2', text: '觉醒金手指' },
    { id: 'k3', text: '离开家族' },
  ]
  const source = '萧炎被纳兰嫣然退婚。\n洞中他觉醒了老爷爷戒指，从此有了金手指。'
  const raw = '```json\n' + JSON.stringify({
    results: [
      { keyPointId: 'k1', matched: true, confidence: 0.92, evidence: '被纳兰嫣然退婚', reason: '正文直接写出' },
      { id: 'k2', matched: 'true', confidence: 85, evidence: '觉醒了老爷爷戒指，从此有了金手指', reason: '觉醒' },
      // k3 模型乱编证据
      { index: 3, matched: true, confidence: 0.9, evidence: '萧炎离开萧家', reason: '想离开' },
      { keyPointId: 'unknown', matched: true, evidence: 'x' },
    ],
  }) + '\n```'
  const r = parseNodeEvalResponse(raw, kps, source)
  assert.equal(r.length, 3)
  assert.equal(r[0].matched, true)
  assert.equal(r[0].confidence, 0.92)
  assert.equal(r[0].evidence, '被纳兰嫣然退婚')
  assert.equal(r[1].matched, true)
  assert.equal(r[1].confidence, 0.85)
  assert.equal(r[2].matched, false)
  assert.equal(r[2].invalidEvidence, true)
  assert.ok(r[2].reason.includes('未在正文中找到'))
  // 多段/换行证据按忽略空白匹配
  const r2 = parseNodeEvalResponse(
    JSON.stringify({ results: [{ keyPointId: 'k1', matched: true, confidence: 0.7, evidence: '退婚。 洞中他觉醒了老爷爷戒指' }] }),
    kps,
    source
  )
  assert.equal(r2[0].matched, true)
  // 漏项补未命中
  assert.equal(r2[1].matched, false)
  assert.ok(r2[1].reason.includes('未返回'))
  // 空证据作废
  const r3 = parseNodeEvalResponse(JSON.stringify([{ keyPointId: 'k1', matched: true, evidence: '' }]), kps, source)
  assert.equal(r3[0].matched, false)
  assert.equal(r3[0].invalidEvidence, true)
  assert.throws(() => parseNodeEvalResponse('不知道', kps, source), /合法 JSON/)
})

test('mergeNodeEvalResults 按重要内容跨批 OR 合并（批1命中k1，批2命中k2 → 2/3）', () => {
  const kps = [
    { id: 'k1', text: '退婚' },
    { id: 'k2', text: '觉醒金手指' },
    { id: 'k3', text: '离开家族' },
  ]
  const outcomes = [
    {
      batchIndex: 1,
      results: [
        { keyPointId: 'k1', matched: true, confidence: 0.9, evidence: '退婚', reason: '批1命中' },
        { keyPointId: 'k2', matched: false, confidence: 0.2, evidence: '', reason: '批1未写到' },
        { keyPointId: 'k3', matched: false, confidence: 0.1, evidence: '', reason: '批1未写到' },
      ],
    },
    {
      batchIndex: 2,
      results: [
        { keyPointId: 'k1', matched: false, confidence: 0, evidence: '', reason: '批2未写到' },
        { keyPointId: 'k2', matched: true, confidence: 0.86, evidence: '觉醒了老爷爷戒指', reason: '批2命中' },
        { keyPointId: 'k3', matched: false, confidence: 0.3, evidence: '', reason: '批2未写到' },
      ],
    },
  ]
  const merged = mergeNodeEvalResults(kps, outcomes)
  assert.equal(merged[0].matched, true)
  assert.deepEqual(merged[0].batchIndexes, [1])
  assert.equal(merged[1].matched, true)
  assert.equal(merged[1].evidence, '觉醒了老爷爷戒指')
  assert.deepEqual(merged[1].batchIndexes, [2])
  assert.equal(merged[2].matched, false)
  assert.equal(merged[2].evaluatedBatches, 2)
  assert.deepEqual(nodeEvalProgress(merged), { done: 2, total: 3, pct: 67 })
})

test('mergeNodeEvalResults 无效证据不产生命中', () => {
  const kps = [{ id: 'k1', text: '退婚' }]
  const merged = mergeNodeEvalResults(kps, [
    { batchIndex: 1, results: [{ keyPointId: 'k1', matched: false, confidence: 0.8, evidence: '编造', reason: '证据无效', invalidEvidence: true }] },
  ])
  assert.equal(merged[0].matched, false)
  assert.equal(merged[0].invalidEvidence, true)
})
