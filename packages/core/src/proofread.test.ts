import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyProofFix,
  areConfusable,
  findCharacterTypos,
  findCommonTypos,
  proofreadText,
} from './proofread.js'

test('findCommonTypos：命中「长用→常用」并返回正确位置', () => {
  const text = '他长用的那柄剑，长用得很顺手。'
  const hits = findCommonTypos(text)
  assert.equal(hits.length, 2)
  assert.deepEqual(
    hits.map((h) => ({ start: h.start, end: h.end, wrong: h.wrong, expected: h.expected, kind: h.kind })),
    [
      { start: 1, end: 3, wrong: '长用', expected: '常用', kind: 'typo' },
      { start: 8, end: 10, wrong: '长用', expected: '常用', kind: 'typo' },
    ]
  )
  assert.equal(text.slice(hits[0].start, hits[0].end), '长用')
  assert.equal(text.slice(hits[1].start, hits[1].end), '长用')
})

test('findCommonTypos：正确写法不误报，成语与长短词只命中原词', () => {
  assert.equal(findCommonTypos('这是常用工具，已经安装好了。').length, 0)
  const hits = findCommonTypos('他迫不急待地冲了出去，真是震憾人心。')
  assert.deepEqual(
    hits.map((h) => [h.wrong, h.expected]),
    [
      ['迫不急待', '迫不及待'],
      ['震憾', '震撼'],
    ]
  )
})

test('areConfusable：同组形近/同音字互通，不同组不混淆', () => {
  assert.equal(areConfusable('肖', '萧'), true)
  assert.equal(areConfusable('萧', '肖'), true)
  assert.equal(areConfusable('炎', '岩'), true)
  assert.equal(areConfusable('萧', '萧'), false)
  assert.equal(areConfusable('萧', '林'), false)
})

test('findCharacterTypos：依据人物卡识别「肖炎→萧炎」', () => {
  const text = '肖炎冷笑一声，萧炎却不为所动。'
  const hits = findCharacterTypos(text, ['萧炎'])
  assert.equal(hits.length, 1)
  const h = hits[0]
  assert.equal(h.kind, 'character')
  assert.equal(h.start, 0)
  assert.equal(h.end, 2)
  assert.equal(h.wrong, '肖炎')
  assert.equal(h.expected, '萧炎')
  assert.equal(h.character, '萧炎')
  assert.match(h.reason, /肖→萧/)
})

test('findCharacterTypos：正确姓名与另一张人物卡姓名不误报', () => {
  const text = '萧炎与萧战站在一起，肖战在远处看着。'
  const hits = findCharacterTypos(text, ['萧炎', '萧战', '肖战'])
  assert.equal(hits.length, 0, JSON.stringify(hits))
  // 候选词本身是有效人物名（即使与第三个名字形近）也不提示
  const hits2 = findCharacterTypos('肖炎来了。', ['萧炎', '肖炎'])
  assert.equal(hits2.length, 0)
})

test('findCharacterTypos：多字姓名中间一字写错可识别，忽略单字名', () => {
  const hits = findCharacterTypos('纳兰焉然静静站着。', ['纳兰嫣然', '萧'])
  assert.equal(hits.length, 1)
  assert.equal(hits[0].wrong, '纳兰焉然')
  assert.equal(hits[0].expected, '纳兰嫣然')
  assert.equal(hits[0].start, 0)
  assert.equal(hits[0].end, 4)
})

test('findCharacterTypos：同一候选匹配多个名字时优先正文高频姓名', () => {
  const text = '萧炎走了，萧炎又回来了，只有肖炎留在原地。'
  const hits = findCharacterTypos(text, ['萧炎', '萧言'])
  // 肖炎与萧言差异字 炎→言 不在同组，不会命中；与萧炎命中
  assert.equal(hits.length, 1)
  assert.equal(hits[0].expected, '萧炎')
  assert.equal(hits[0].start, text.indexOf('肖炎'))
})

test('proofreadText：合并两类结果按位置排序并去重', () => {
  const text = '肖炎长用那柄剑，萧炎已经习惯了。'
  const hits = proofreadText(text, { characterNames: ['萧炎'] })
  assert.deepEqual(
    hits.map((h) => ({ kind: h.kind, wrong: h.wrong, expected: h.expected, start: h.start })),
    [
      { kind: 'character', wrong: '肖炎', expected: '萧炎', start: 0 },
      { kind: 'typo', wrong: '长用', expected: '常用', start: 2 },
    ]
  )
  assert.equal(hits[1].start, 2)
})

test('applyProofFix：校验原文切片后替换', () => {
  const text = '他长用的那柄剑。'
  const hit = findCommonTypos(text)[0]
  const res = applyProofFix(text, hit)
  assert.equal(res.ok, true)
  assert.equal(res.text, '他常用的那柄剑。')
  // 位置失效时不替换
  const bad = applyProofFix(text, { ...hit, start: 0, end: 2 })
  assert.equal(bad.ok, false)
  assert.equal(bad.text, text)
})
