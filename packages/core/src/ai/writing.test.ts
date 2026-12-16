import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildAiNamingMessages,
  buildNodeEvalMessages,
  buildPolishMessages,
  cleanPolishOutput,
  parseAiNames,
} from './writing.js'
import { buildNodeEvalBatches } from '../outline/nodeEval.js'

test('buildNodeEvalMessages 含重要内容 ID 与片段标识', () => {
  const batches = buildNodeEvalBatches([{ id: 'c1', title: '第一章', content: '萧炎被退婚了。' }])
  const msgs = buildNodeEvalMessages(
    { title: '退婚', summary: '开篇冲突', keyPoints: [{ id: 'k1', text: '退婚', done: false }] },
    batches[0],
    1
  )
  assert.equal(msgs.length, 2)
  assert.equal(msgs[0].role, 'system')
  assert.ok(msgs[0].content.includes('evidence'))
  assert.ok(msgs[1].content.includes('[k1] 退婚'))
  assert.ok(msgs[1].content.includes('萧炎被退婚了。'))
  assert.ok(msgs[1].content.includes('第 1 批 / 共 1 批'))
})

test('buildPolishMessages 整章与选区模式不同，并带上下文', () => {
  const ch = buildPolishMessages('他走进房间。', { mode: 'chapter' })
  assert.ok(ch[1].content.includes('整章正文'))
  assert.ok(ch[1].content.includes('他走进房间。'))
  const sel = buildPolishMessages('他很生气。', { mode: 'selection', context: '前文气氛紧张。' })
  assert.ok(sel[1].content.includes('前文气氛紧张。'))
  assert.ok(sel[1].content.includes('只润色下面的【选中文字】'))
  assert.ok(!sel[1].content.includes('整章正文'))
})

test('cleanPolishOutput 去掉代码围栏与提示前缀', () => {
  assert.equal(cleanPolishOutput('```text\n润色后的段落\n第二段\n```'), '润色后的段落\n第二段')
  assert.equal(cleanPolishOutput('润色后：\n他缓缓推开门。'), '他缓缓推开门。')
  assert.equal(cleanPolishOutput('正文😀  \r\n第二行'), '正文😀  \n第二行')
})

test('buildAiNamingMessages 传递分类、规则、数量、已有名字', () => {
  const msgs = buildAiNamingMessages({
    category: 'person',
    subCategory: 'f',
    count: 6,
    existing: ['林晚', '苏清'],
    examples: ['林晚'],
  })
  assert.ok(msgs[0].content.includes('只使用中文汉字'))
  assert.ok(msgs[0].content.includes('分类规则'))
  assert.ok(msgs[0].content.includes('女名'))
  assert.ok(msgs[0].content.includes('恰好生成 6 个'))
  assert.ok(msgs[1].content.includes('已有名字（不要重复）：林晚、苏清'))
  assert.ok(msgs[1].content.includes('人物取名'))
  assert.ok(msgs[1].content.includes('林晚'))
})

test('parseAiNames 解析 JSON、去重、过滤非法名字并构建 GeneratedName', () => {
  const raw =
    '```json\n' +
    JSON.stringify({
      names: [
        { name: '沈清梧', summary: '清雅有梧桐之意', parts: [{ text: '沈', role: '姓氏', note: '源自沈水' }, { text: '清梧', role: '名', note: '清雅梧桐' }] },
        { name: '沈清梧', summary: '重复' },
        { name: '林晚', summary: '已有' },
        { name: 'A123', summary: '含英文数字' },
        { name: '苏月 明', summary: '含空格' },
        { name: '陆知微', meaning: '见微知著' },
      ],
    }) +
    '\n```'
  const names = parseAiNames(raw, { category: 'person', subCategory: 'f', existing: ['林晚'], count: 6 })
  assert.equal(names.length, 2)
  assert.equal(names[0].full, '沈清梧')
  assert.equal(names[0].category, 'person')
  assert.equal(names[0].subCategoryLabel, '女名')
  assert.equal(names[0].gender, 'f')
  assert.equal(names[0].parts.length, 2)
  assert.equal(names[0].summary, '清雅有梧桐之意')
  assert.ok(names[0].tags.includes('AI'))
  assert.equal(names[1].full, '陆知微')
  assert.equal(names[1].meaning, '见微知著')
  assert.deepEqual(parseAiNames(JSON.stringify(['短名', '另一个']), { category: 'art', count: 1 }).map((n) => n.full), ['短名'])
  assert.throws(() => parseAiNames('{"names":[]}', { category: 'person' }), /没有可用的名字/)
  assert.throws(() => parseAiNames('not json', { category: 'person' }), /合法 JSON/)
})
