import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildInlineLexicon,
  extractInlineTail,
  matchInlineLexicon,
  normalizeProperName,
  type InlineLexicon,
} from './inline.js'

test('normalizeProperName 去掉首尾标点并拒绝不合格名称', () => {
  assert.equal(normalizeProperName('  《秦浩》 '), '秦浩')
  assert.equal(normalizeProperName('「青冥宗」'), '青冥宗')
  assert.equal(normalizeProperName('A-12'), 'A-12')
  assert.equal(normalizeProperName('秦'), '')
  assert.equal(normalizeProperName(''), '')
  assert.equal(normalizeProperName('12345'), '')
  assert.equal(normalizeProperName('秦 浩'), '')
  assert.equal(normalizeProperName('一二三四五六七八九十十一十二'), '')
  assert.equal(normalizeProperName(null), '')
})

test('extractInlineTail 只取光标前连续汉字或英文词，遇到标点空白停止', () => {
  assert.equal(extractInlineTail('院子里秦'), '院子里秦')
  assert.equal(extractInlineTail('院子里秦', 2), '里秦')
  assert.equal(extractInlineTail('他看向远方。'), '')
  assert.equal(extractInlineTail('他看向远方 '), '')
  assert.equal(extractInlineTail('使用GLM-4'), 'GLM-4')
  assert.equal(extractInlineTail('使用GLM-4模型'), '模型')
  assert.equal(extractInlineTail('他说：hello_world'), 'hello_world')
  assert.equal(extractInlineTail('秦\u200b'), '秦')
  assert.equal(extractInlineTail('abc123'), 'abc123')
  assert.equal(extractInlineTail('中文abc'), 'abc')
})

test('buildInlineLexicon 收集人物卡、节点专名并标注来源与优先级', () => {
  const lex = buildInlineLexicon({
    characters: [
      { name: '秦浩', aliases: ['小浩', '浩哥'], faction: '青冥宗' },
      { name: '秦浩' },
    ],
    storyNodes: [
      {
        title: '退婚',
        links: [
          { name: '青冥宗', note: '宗门' },
          { name: '生死眼', note: '金手指' },
        ],
        keyPoints: [{ text: '觉醒生死眼', keywords: ['生死眼', '聚灵阵'] }],
      },
    ],
    chapters: [],
  })
  const byWord = new Map(lex.entries.map((e) => [e.word, e]))
  assert.equal(byWord.get('秦浩')?.source, 'character')
  assert.equal(byWord.get('秦浩')?.proper, true)
  assert.equal(byWord.get('小浩')?.source, 'alias')
  assert.equal(byWord.get('浩哥')?.source, 'alias')
  // 青冥宗同时出现在人物势力和节点关联里，保留权重更高的 faction
  assert.equal(byWord.get('青冥宗')?.source, 'faction')
  assert.equal(byWord.get('生死眼')?.source, 'node-link')
  assert.equal(byWord.get('聚灵阵')?.source, 'node-keyword')
  assert.ok((byWord.get('秦浩')?.weight || 0) > (byWord.get('生死眼')?.weight || 0))
  assert.ok((byWord.get('生死眼')?.weight || 0) > (byWord.get('聚灵阵')?.weight || 0))
})

test('buildInlineLexicon 统计正文高频短语，过滤停用字、短于两次与 AI 副本', () => {
  const lex = buildInlineLexicon({
    chapters: [
      {
        title: '第一章  rebirth',
        // 「生死眼」3 次；「缓缓」3 次；「生死」由生死眼带出 3 次；「的确」被首字过滤；「看着」尾字过滤
        content: '他睁开生死眼，生死眼转动，生死眼发光。他缓缓走来，缓缓抬手，缓缓说道。的确如此，看着。生死之间。',
      },
      { title: '第一章（AI续写）', content: 'AI副本里的独特词组，独特词组，独特词组。生死眼，生死眼。' },
    ],
  })
  const byWord = new Map(lex.entries.map((e) => [e.word, e]))
  assert.equal(byWord.get('生死眼')?.source, 'phrase')
  assert.equal(byWord.get('生死眼')?.freq, 3)
  assert.equal(byWord.get('生死')?.freq, 4)
  assert.equal(byWord.get('缓缓')?.freq, 3)
  assert.equal(byWord.get('的确'), undefined)
  assert.equal(byWord.get('看着'), undefined) // 仅出现 1 次，不到频次门槛
  // AI 副本不参与统计
  assert.equal(byWord.get('独特词组'), undefined)
  assert.equal(byWord.get('生死眼')?.freq, 3)
  assert.equal(byWord.get('的'), undefined)
})

test('buildInlineLexicon 支持英文词、字数上限截断', () => {
  const lex = buildInlineLexicon({
    chapters: ['使用System和System进行同步，GLM模型与GLM模型。', '单独一次Token不计数。'],
  })
  const byWord = new Map(lex.entries.map((e) => [e.word, e]))
  assert.equal(byWord.get('System')?.freq, 2)
  assert.equal(byWord.get('System')?.source, 'english')
  assert.equal(byWord.get('glm'), undefined)
  assert.equal(byWord.get('GLM')?.freq, 2)
  assert.equal(byWord.get('Token'), undefined)

  const short = buildInlineLexicon({ chapters: ['甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸'] }, { maxTextChars: 10 })
  assert.equal(short.scannedChars, 10)
  assert.equal(short.truncated, true)
  assert.equal(short.entries.length, 0)
})

test('matchInlineLexicon 专名单字前缀可触发并返回剩余补全', () => {
  const lex = buildInlineLexicon({
    characters: [
      { name: '秦浩', aliases: ['小浩'] },
      { faction: '秦家' },
    ],
    chapters: ['秦浩走进了秦家的院落。'],
  })
  const m = matchInlineLexicon('院子里秦', lex)
  assert.equal(m.length, 2)
  assert.equal(m[0].prefix, '秦')
  assert.equal(m[0].word, '秦浩')
  assert.equal(m[0].insert, '浩')
  assert.equal(m[0].proper, true)
  assert.equal(m[1].word, '秦家')
  assert.equal(m[1].insert, '家')
})

test('matchInlineLexicon 双字前缀补全长词组；回退单字只允许专名或高频实词', () => {
  const lex = buildInlineLexicon({
    chapters: [
      '他运转聚灵阵，聚灵阵亮起。聚灵阵很强。他看向生死眼，生死眼睁开，生死眼转动。',
      '生死之间有大恐怖。生死一线。生死由命。',
      '微风吹过，微风拂面，微风渐起，微风不燥。',
    ],
  })
  // 两字前缀：「生死」本身是词条，同时有更长候选「生死眼」
  const two = matchInlineLexicon('他睁开生死', lex)
  assert.equal(two[0].prefix, '生死')
  assert.equal(two[0].word, '生死眼')
  assert.equal(two[0].insert, '眼')

  // 单字前缀「生」→ 命中的「生死」出现 ≥4 次，允许触发
  const one = matchInlineLexicon('他睁开生', lex)
  assert.equal(one[0].prefix, '生')
  assert.ok(one.some((x) => x.word === '生死'))
  // 「微」→「微风」出现 4 次，允许触发
  const wei = matchInlineLexicon('一阵微', lex)
  assert.ok(wei.some((x) => x.word === '微风'))

  // 频率不足 4 的普通短语不从单字触发（「聚灵阵」3 次、以「聚」开头）
  const ju = matchInlineLexicon('他运转聚', lex)
  assert.equal(ju.length, 0)
  // 两字前缀「聚灵」→ 聚灵阵
  const jl = matchInlineLexicon('他运转聚灵', lex)
  assert.equal(jl[0].word, '聚灵阵')
  assert.equal(jl[0].insert, '阵')
})

test('matchInlineLexicon 不在已写完的词上回退拼接', () => {
  const lex = buildInlineLexicon({
    chapters: [
      // 「生命」出现 3 次成为词条；后续字各不相同，避免形成更长的重复短语；「命运」出现 5 次
      '生命无常。生命可贵。生命诚宝贵。',
      '命运弄人，命运无常，命运坎坷，命运难测，命运如此。',
    ],
  })
  assert.ok(lex.entries.some((e) => e.word === '生命'))
  // 输入「生命」：命中词条本身，不应回退到「命」再提示「命运」
  assert.deepEqual(matchInlineLexicon('他感叹生命', lex), [])
  // 输入「他感」：后缀「他感」不在词库，但回退到「感」也无候选（不误接「命运」）
  assert.deepEqual(matchInlineLexicon('他感', lex), [])
  // 输入「命」时「命运」出现 5 次，可单字触发
  const ming = matchInlineLexicon('这就是命', lex)
  assert.equal(ming[0].prefix, '命')
  assert.equal(ming[0].word, '命运')
  assert.equal(ming[0].insert, '运')
})

test('matchInlineLexicon 标点空白结尾无候选，完整专名不重复提示', () => {
  const lex = buildInlineLexicon({
    characters: [{ name: '秦浩', aliases: ['小浩'] }],
    chapters: ['秦浩点头。'],
  })
  assert.deepEqual(matchInlineLexicon('秦浩', lex), [])
  assert.deepEqual(matchInlineLexicon('秦浩。', lex), [])
  assert.deepEqual(matchInlineLexicon('秦浩 ', lex), [])
  assert.deepEqual(matchInlineLexicon('', lex), [])
  assert.deepEqual(matchInlineLexicon('小浩', lex), [])
  // 别名「小浩」：输入「小」触发
  const xiao = matchInlineLexicon('他喊小', lex)
  assert.equal(xiao[0].word, '小浩')
  assert.equal(xiao[0].insert, '浩')
})

test('matchInlineLexicon 英文前缀不区分大小写，受专名与频次规则约束', () => {
  const lex = buildInlineLexicon({
    characters: [{ name: 'Glm', aliases: ['GLM-4'] }],
    chapters: ['使用System同步，System很快，system稳定。'],
  })
  const g = matchInlineLexicon('使用gl', lex)
  assert.equal(g[0].prefix, 'gl')
  assert.equal(g[0].word, 'Glm')
  assert.equal(g[0].insert, 'm')
  const sys = matchInlineLexicon('这是sys', lex)
  assert.equal(sys[0].prefix, 'sys')
  assert.equal(sys[0].word, 'System')
  assert.equal(sys[0].insert, 'tem')
  // 单字符 s 不是专名开头，但 System 频率 3 < 4 → 不触发
  assert.deepEqual(matchInlineLexicon('这是S', lex), [])
})

test('matchInlineLexicon 支持候选上限与空词库', () => {
  const lex: InlineLexicon = buildInlineLexicon({
    characters: [
      { name: '秦浩然' },
      { name: '秦山' },
      { name: '秦月' },
      { name: '秦风' },
    ],
  })
  const m = matchInlineLexicon('秦', lex, { maxResults: 2 })
  assert.equal(m.length, 2)
  assert.deepEqual(matchInlineLexicon('秦', null), [])
  assert.deepEqual(matchInlineLexicon('秦', { entries: [], scannedChars: 0, truncated: false }), [])
  // 超过 maxPrefixLen 的连续汉字只取末尾片段：仍可回退到单字专名
  const m2 = matchInlineLexicon('一二三四五六七八九秦', lex, { maxPrefixLen: 4 })
  assert.equal(m2.length, 4)
  assert.ok(m2.every((x) => x.prefix === '秦'))
  // maxPrefixLen=4 时「呜呼哀哉秦浩然」末尾 4 字是「哉秦浩然」，命中完整词条即停止
  assert.deepEqual(matchInlineLexicon('呜呼哀哉秦浩然', lex, { maxPrefixLen: 4 }), [])
})

test('buildInlineLexicon 自定义短语频次与长度选项生效', () => {
  const lex = buildInlineLexicon(
    { chapters: ['聚灵阵亮起。聚灵阵发光。'] },
    { minPhraseCount: 1, maxPhraseLen: 3 },
  )
  assert.ok(lex.entries.some((e) => e.word === '聚灵阵'))
  assert.ok(lex.entries.some((e) => e.word === '聚灵'))
  const onlyLong = buildInlineLexicon({ chapters: ['聚灵阵亮起。聚灵阵发光。'] }, { minPhraseLen: 3 })
  assert.ok(onlyLong.entries.every((e) => e.word.length === 3))
})
