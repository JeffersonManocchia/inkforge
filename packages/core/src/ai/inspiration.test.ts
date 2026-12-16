import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AI_INSPIRATION_DIGEST_TAG,
  AI_INSPIRATION_TAG,
  DIGEST_CHUNK_TOKEN_LIMIT,
  DIGEST_DIRECT_TOKEN_LIMIT,
  DIGEST_MAX_CHUNKS,
  buildInspirationDigestMessages,
  buildInspirationDigestPlan,
  buildInspirationMapMessages,
  buildInspirationReduceMessages,
  estimateDigestTokens,
  formatInspirationDigestNote,
  inspirationDigestStats,
  parseInspirationDigestResponse,
  parseInspirationMapResponse,
  type InspirationDigestInput,
  type InspirationSource,
} from './inspiration.js'

function sampleInput(scope: InspirationDigestInput['scope'] = 'book'): InspirationDigestInput {
  return {
    bookTitle: '星火纪元',
    scope,
    inspirations: [
      { id: 'n1', title: '退婚名场面', content: '萧炎在大殿被退婚，立下三年之约。', tags: ['高潮', '主线'] },
      { id: 'n2', title: '金瞳伏笔', content: '金瞳能推演世界生灭，与结局有关。', tags: ['伏笔'] },
    ],
    selectedIds: ['n2'],
    outlines: [
      { id: 'o1', parentId: null, title: '第一卷 退婚', content: '开篇冲突与觉醒' },
      { id: 'o2', parentId: 'o1', title: '退婚', content: '纳兰嫣然上门退婚' },
    ],
    characters: [
      {
        id: 'ch1',
        name: '萧炎',
        gender: '男',
        role: '主角',
        importance: '男一',
        faction: '萧家',
        aliases: ['炎帝'],
        personality: '坚韧',
      },
      { id: 'ch2', name: '纳兰嫣然', gender: '女', role: '重要配角', faction: '云岚宗' },
    ],
    relations: [{ id: 'r1', from: 'ch1', to: 'ch2', kind: '敌对', label: '三年之约', note: '退婚结怨' }],
    storyNodes: [
      {
        id: 's1',
        volumeId: 'v1',
        title: '退婚与觉醒',
        summary: '萧炎被退婚，觉醒金瞳。',
        keyPoints: [
          { text: '退婚', done: true },
          { text: '觉醒金瞳', done: false },
        ],
        links: [{ kind: 'foreshadow', name: '三年之约', resolved: false }],
        tags: ['开篇'],
        order: 0,
      },
    ],
    volumes: [
      {
        id: 'v1',
        title: '第一卷 初入',
        chapters: [
          { id: 'c1', title: '第一章 退婚' },
          { id: 'c2', title: '第二章 觉醒' },
        ],
      },
    ],
  }
}

test('buildInspirationDigestPlan：小素材走单次模式，各范围只包含对应来源', () => {
  const inspPlan = buildInspirationDigestPlan({ ...sampleInput(), scope: 'inspirations' })
  assert.equal(inspPlan.mode, 'direct')
  assert.equal(inspPlan.scopeLabel, '全书灵感随笔')
  assert.deepEqual(
    inspPlan.sources.map((s) => s.kind),
    ['inspiration', 'inspiration']
  )
  assert.equal(inspPlan.counts.total, 2)
  assert.ok(inspPlan.material.includes('[insp:n1] 灵感《退婚名场面》'))
  assert.ok(!inspPlan.material.includes('[char:ch1]'))
  assert.ok(!inspPlan.material.includes('人物设定'))

  const selPlan = buildInspirationDigestPlan({ ...sampleInput(), scope: 'selected' })
  assert.equal(selPlan.counts.total, 1)
  assert.deepEqual(
    selPlan.sources.map((s) => s.key),
    ['insp:n2']
  )
  assert.ok(selPlan.material.includes('金瞳伏笔'))
  assert.ok(!selPlan.material.includes('退婚名场面'))

  const bookPlan = buildInspirationDigestPlan({ ...sampleInput(), scope: 'book' })
  assert.equal(bookPlan.mode, 'direct')
  assert.equal(bookPlan.scopeLabel, '全书设定总览')
  assert.deepEqual(bookPlan.counts, {
    inspirations: 2,
    outlines: 2,
    characters: 2,
    relations: 1,
    storyNodes: 1,
    chapters: 2,
    total: 10,
  })
  const kinds = new Set(bookPlan.sources.map((s) => s.kind))
  assert.deepEqual([...kinds].sort(), ['chapter', 'character', 'inspiration', 'outline', 'relation', 'storyNode'])
  // 大纲带层级路径；章节只含标题
  assert.ok(bookPlan.material.includes('[outline:o2] 大纲 · 第一卷 退婚 › 退婚：纳兰嫣然上门退婚'))
  assert.ok(bookPlan.material.includes('[chap:c1] 章节 · 第一章 退婚'))
  assert.ok(bookPlan.material.includes('[char:ch1] 人物 · 萧炎｜性别：男｜身份：主角｜重要性：男一｜阵营：萧家｜别名：炎帝｜性格：坚韧'))
  assert.ok(bookPlan.material.includes('[rel:r1] 关系 · 萧炎 → 纳兰嫣然［敌对］｜三年之约；退婚结怨'))
  assert.ok(bookPlan.material.includes('[node:s1] 节点《退婚与觉醒》｜细纲：萧炎被退婚，觉醒金瞳。｜重要内容：退婚[已写]；觉醒金瞳[未写]'))
  assert.ok(bookPlan.material.includes('伏笔·三年之约[未回收]'))
  const labels = Object.fromEntries(bookPlan.sources.map((s) => [s.key, s.label]))
  assert.equal(labels['insp:n1'], '灵感·退婚名场面')
  assert.equal(labels['char:ch1'], '人物·萧炎')
  assert.equal(labels['node:s1'], '节点·退婚与觉醒')
  assert.equal(labels['chap:c2'], '章节·第二章 觉醒')
})

test('buildInspirationDigestPlan：素材小于阈值时不截断，空范围返回空计划', () => {
  const plan = buildInspirationDigestPlan({ ...sampleInput(), scope: 'book' })
  assert.ok(plan.estimatedTokens <= DIGEST_DIRECT_TOKEN_LIMIT)
  assert.equal(plan.truncated, false)
  assert.equal(plan.omitted, 0)
  assert.equal(plan.chunks.length, 0)

  const empty = buildInspirationDigestPlan({ ...sampleInput(), scope: 'selected', selectedIds: [] })
  assert.equal(empty.sources.length, 0)
  assert.equal(empty.material, '')
  assert.equal(empty.counts.total, 0)
  assert.equal(empty.estimatedTokens, 0)
})

test('buildInspirationDigestPlan：大素材按模块自动分块，覆盖全部来源且单块不超限', () => {
  const input = sampleInput()
  // 40 条灵感 × 约 160 字 + 40 条节点细纲，使估算超过 4000 tokens
  input.inspirations = Array.from({ length: 40 }, (_, i) => ({
    id: `n${i}`,
    title: `灵感标题${i}`,
    content: `第${i}条灵感内容，`.repeat(14),
    tags: ['批量'],
  }))
  input.storyNodes = Array.from({ length: 40 }, (_, i) => ({
    id: `s${i}`,
    volumeId: 'v1',
    title: `节点${i}`,
    summary: `节点细纲第${i}条，描写剧情推进与人物抉择。`.repeat(6),
    keyPoints: [{ text: `关键事件${i}`, done: i % 2 === 0 }],
    links: [],
    order: i,
  }))
  const plan = buildInspirationDigestPlan(input)
  assert.equal(plan.mode, 'chunked')
  assert.ok(plan.material === '')
  assert.ok(plan.chunks.length >= 2)
  assert.equal(plan.truncated, false)
  assert.equal(plan.omitted, 0)
  assert.equal(plan.sources.length, plan.counts.total)
  assert.equal(plan.sources.length, 40 + 2 + 2 + 1 + 40 + 2)
  const maxChars = Math.floor(DIGEST_CHUNK_TOKEN_LIMIT / 0.8)
  const seenKeys = new Set<string>()
  for (const c of plan.chunks) {
    assert.ok(c.chars <= maxChars, `块 ${c.index} 超出字符上限：${c.chars}`)
    assert.ok(c.estimatedTokens <= DIGEST_CHUNK_TOKEN_LIMIT)
    assert.equal(c.estimatedTokens, estimateDigestTokens(c.chars))
    for (const k of c.sourceKeys) {
      assert.ok(!seenKeys.has(k), `来源键重复：${k}`)
      seenKeys.add(k)
      assert.ok(c.text.includes(`[${k}]`), `块文本缺少来源 ${k}`)
    }
    assert.ok(c.text.includes('【'))
    assert.ok(c.title.length > 0)
  }
  assert.deepEqual([...seenKeys].sort(), plan.sources.map((s) => s.key).sort())
  assert.equal(plan.chunks.reduce((n, c) => n + c.sourceKeys.length, 0), plan.sources.length)
  assert.equal(plan.chunks[0].index, 1)
  assert.equal(plan.chunks[plan.chunks.length - 1].index, plan.chunks.length)
})

test('buildInspirationDigestPlan：超长素材触发上限与分块上限，并如实标记省略', () => {
  const input = sampleInput()
  input.inspirations = Array.from({ length: 230 }, (_, i) => ({
    id: `n${i}`,
    title: `灵感${i}`,
    content: `这是一条很长的灵感内容，用于撑大素材规模。`.repeat(16),
  }))
  const plan = buildInspirationDigestPlan(input)
  assert.equal(plan.mode, 'chunked')
  assert.equal(plan.chunks.length, DIGEST_MAX_CHUNKS)
  assert.equal(plan.truncated, true)
  assert.ok(plan.omitted > 0)
  assert.ok(plan.sources.length < 230)
  assert.equal(plan.sources.length, plan.counts.total)
  assert.equal(plan.sources.length, plan.chunks.reduce((n, c) => n + c.sourceKeys.length, 0))
})

test('提示词：单次 / 分块提取 / 汇总都带范围、来源 ID 约束与 JSON 格式', () => {
  const plan = buildInspirationDigestPlan(sampleInput())
  const direct = buildInspirationDigestMessages(plan)
  assert.equal(direct.length, 2)
  assert.equal(direct[0].role, 'system')
  assert.ok(direct[0].content.includes('"overview"'))
  assert.ok(direct[0].content.includes('"insights"'))
  assert.ok(direct[0].content.includes('sourceIds'))
  assert.ok(direct[0].content.includes('"gaps"'))
  assert.ok(direct[0].content.includes('不得编造'))
  assert.ok(direct[1].content.includes('书名：《星火纪元》'))
  assert.ok(direct[1].content.includes('归纳范围：全书设定总览'))
  assert.ok(direct[1].content.includes('[insp:n1]'))

  const mapMsgs = buildInspirationMapMessages(plan, { index: 2, text: '【人物设定】\n[char:ch1] 人物 · 萧炎' }, 3)
  assert.ok(mapMsgs[0].content.includes('"points"'))
  assert.ok(mapMsgs[0].content.includes('本批素材') === false)
  assert.ok(mapMsgs[1].content.includes('第 2 块 / 共 3 块'))
  assert.ok(mapMsgs[1].content.includes('[char:ch1] 人物 · 萧炎'))

  const reduceMsgs = buildInspirationReduceMessages(plan, [
    { chunk: { index: 1, title: '灵感随笔' }, points: [{ text: '退婚是开篇核心冲突', sourceIds: ['insp:n1'] }] },
    { chunk: { index: 2, title: '人物设定' }, points: [{ text: '萧炎性格坚韧', sourceIds: ['char:ch1'] }] },
    { chunk: { index: 3, title: '小说节点' }, points: [] },
  ])
  assert.ok(reduceMsgs[0].content.includes('分块提取'))
  assert.ok(reduceMsgs[0].content.includes('"overview"'))
  assert.ok(reduceMsgs[1].content.includes('第 1 块 · 灵感随笔'))
  assert.ok(reduceMsgs[1].content.includes('- [insp:n1] 退婚是开篇核心冲突'))
  assert.ok(reduceMsgs[1].content.includes('- [char:ch1] 萧炎性格坚韧'))
  assert.ok(reduceMsgs[1].content.includes('本块没有提取到要点'))
})

test('parseInspirationMapResponse：兼容别名、过滤非法来源、去重与截断', () => {
  const allowed = new Set(['insp:n1', 'char:ch1', 'char:ch2'])
  const raw =
    '```json\n' +
    JSON.stringify({
      points: [
        { text: '  退婚是开篇冲突  ', sourceIds: 'insp:n1, char:ch1；bogus:x' },
        { point: '萧炎性格坚韧', sources: ['char:ch2'] },
        { text: '退化是开篇冲突', sourceIds: ['char:ch2'] },
        '字符串要点',
        { text: '', sourceIds: ['insp:n1'] },
      ],
    }) +
    '\n```'
  const points = parseInspirationMapResponse(raw, allowed)
  assert.deepEqual(points, [
    { text: '退婚是开篇冲突', sourceIds: ['insp:n1', 'char:ch1'] },
    { text: '萧炎性格坚韧', sourceIds: ['char:ch2'] },
    { text: '退化是开篇冲突', sourceIds: ['char:ch2'] },
    { text: '字符串要点', sourceIds: [] },
  ])
  // 数组顶层形态
  assert.deepEqual(parseInspirationMapResponse('[{"text":"要点","sourceIds":"char:ch1"}]'), [
    { text: '要点', sourceIds: ['char:ch1'] },
  ])
  assert.throws(() => parseInspirationMapResponse('not json'), /JSON/)
  assert.throws(() => parseInspirationMapResponse('{"foo":1}'), /points/)
})

test('parseInspirationDigestResponse：解析结果并校验来源（非法 / 别名 / 原始 ID / 无来源）', () => {
  const plan = buildInspirationDigestPlan(sampleInput())
  const raw =
    '```json\n' +
    JSON.stringify({
      overview: '全书围绕退婚与金瞳展开。',
      insights: [
        {
          title: '退婚开篇',
          summary: '退婚是核心冲突，结怨三年之约。',
          sourceIds: ['insp:n1', 'char:ch1', 'character:ch2', 's1', 'char:ghost'],
          tags: ['主线', '#人物', '主线', '   '],
        },
        { name: '金瞳伏笔', content: '金瞳与结局挂钩。', refs: 'insp:n2, node:missing' },
        { summary: '没有来源的推测。' },
        { title: '空内容会被跳过', summary: '   ' },
      ],
      gaps: ['补充三年之约的兑现时间点', { text: '金瞳来历可再铺垫' }],
    }) +
    '\n```'
  const parsed = parseInspirationDigestResponse(raw, plan.sources)
  assert.equal(parsed.overview, '全书围绕退婚与金瞳展开。')
  assert.equal(parsed.insights.length, 3)
  const first = parsed.insights[0]
  assert.equal(first.title, '退婚开篇')
  assert.equal(first.summary, '退婚是核心冲突，结怨三年之约。')
  assert.deepEqual(
    first.sources.map((s) => s.label),
    ['灵感·退婚名场面', '人物·萧炎', '人物·纳兰嫣然', '节点·退婚与觉醒']
  )
  assert.equal(first.unresolvedSourceCount, 1)
  assert.deepEqual(first.tags, ['主线', '人物'])
  const second = parsed.insights[1]
  assert.deepEqual(
    second.sources.map((s) => s.key),
    ['insp:n2']
  )
  assert.equal(second.unresolvedSourceCount, 1)
  const third = parsed.insights[2]
  assert.deepEqual(third.sources, [])
  assert.equal(third.title, '没有来源的推测。')
  assert.equal(third.unresolvedSourceCount, 0)
  assert.deepEqual(parsed.gaps, ['补充三年之约的兑现时间点', '金瞳来历可再铺垫'])
  assert.equal(parsed.unresolvedSourceCount, 2)
  assert.deepEqual(inspirationDigestStats(parsed), {
    insightCount: 3,
    citedSourceCount: 5,
    unresolvedSourceCount: 2,
  })
})

test('parseInspirationDigestResponse：兼容顶层数组与 results 别名，非法结果报错', () => {
  const sources: InspirationSource[] = [
    { key: 'insp:n1', kind: 'inspiration', id: 'n1', label: '灵感·退婚' },
    { key: 'char:ch1', kind: 'character', id: 'ch1', label: '人物·萧炎' },
  ]
  const arr = parseInspirationDigestResponse('[{"text":"只有一条要点","sourceIds":["insp:n1"]}]', sources)
  assert.equal(arr.overview, '')
  assert.equal(arr.insights.length, 1)
  assert.equal(arr.insights[0].sources[0].label, '灵感·退婚')

  const aliased = parseInspirationDigestResponse(
    JSON.stringify({ summary: '总体说明', results: [{ title: '人物线', summary: '萧炎为主角', sources: ['char:ch1'] }] }),
    sources
  )
  assert.equal(aliased.overview, '总体说明')
  assert.equal(aliased.insights[0].sources[0].label, '人物·萧炎')

  assert.throws(() => parseInspirationDigestResponse('not-json', sources), /JSON/)
  assert.throws(() => parseInspirationDigestResponse('{"overview":"","insights":[]}', sources), /没有可用的归纳结果/)
  assert.throws(() => parseInspirationDigestResponse('{"foo":1}', sources), /没有可用的归纳结果/)
})

test('formatInspirationDigestNote：生成带「AI 生成」标签、逐条来源与元信息的新副本', () => {
  const plan = buildInspirationDigestPlan(sampleInput())
  const parsed = parseInspirationDigestResponse(
    JSON.stringify({
      overview: '全书围绕退婚与金瞳展开。',
      insights: [
        {
          title: '退婚开篇',
          summary: '退婚是核心冲突。',
          sourceIds: ['insp:n1', 'char:ch1', 'char:ghost'],
          tags: ['主线'],
        },
        { title: '无来源要点', summary: '缺少明确来源的推断。', sourceIds: [] },
      ],
      gaps: ['补充三年之约的兑现时间点'],
    }),
    plan.sources
  )
  const note = formatInspirationDigestNote(parsed, {
    scopeLabel: plan.scopeLabel,
    bookTitle: plan.bookTitle,
    providerName: '智谱',
    model: 'glm-4-flash',
    totalTokens: 1234,
    chunkCount: 2,
    mode: 'chunked',
    sourceCount: plan.sources.length,
    createdAt: new Date(2026, 11, 17, 1, 40).getTime(),
    truncated: true,
  })
  assert.equal(note.title, 'AI 归纳 · 全书设定总览｜星火纪元')
  assert.deepEqual(note.tags, [AI_INSPIRATION_TAG, AI_INSPIRATION_DIGEST_TAG])
  assert.equal(AI_INSPIRATION_TAG, 'AI 生成')
  assert.equal(note.content.includes('生成时间：2026-12-17 01:40'), true)
  assert.ok(note.content.includes('模型：智谱 · glm-4-flash'))
  assert.ok(note.content.includes('分块 2 块提取后汇总 · tokens 1234 · 提供素材 10 条 · 引用来源 2 个 · 部分超长内容已截断或省略'))
  assert.ok(note.content.includes('一、总体归纳'))
  assert.ok(note.content.includes('二、归纳与串联（2 条）'))
  assert.ok(note.content.includes('1. 退婚开篇'))
  assert.ok(note.content.includes('来源：灵感·退婚名场面；人物·萧炎（另有 1 个来源无效已忽略）'))
  assert.ok(note.content.includes('2. 无来源要点'))
  assert.ok(note.content.includes('来源：（未标注来源，请人工核对）'))
  assert.ok(note.content.includes('三、可补充 / 待完善'))
  assert.ok(note.content.includes('- 补充三年之约的兑现时间点'))
  assert.ok(note.content.includes('未改动原始灵感、人物、大纲或节点'))
})
