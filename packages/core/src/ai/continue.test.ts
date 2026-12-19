import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONTINUE_CONTEXT_MAX,
  buildContinueMessages,
  clampContinueTarget,
  cleanContinueOutput,
  pickContinueContext,
} from './continue.js'

test('clampContinueTarget 规范到允许范围并回落默认值', () => {
  assert.equal(clampContinueTarget(undefined), 600)
  assert.equal(clampContinueTarget(NaN), 600)
  assert.equal(clampContinueTarget(10), 150)
  assert.equal(clampContinueTarget(9999), 2000)
  assert.equal(clampContinueTarget(802.4), 802)
})

test('pickContinueContext 短文本全保留，超长只取末尾并统一换行', () => {
  assert.equal(pickContinueContext('  第一段。\r\n第二段。  '), '第一段。\n第二段。')
  const long = '开头标记' + '甲'.repeat(300) + '结尾标记'
  const ctx = pickContinueContext(long, 200)
  assert.equal(ctx.length, 200)
  assert.ok(ctx.endsWith('结尾标记'))
  assert.ok(!ctx.includes('开头标记'))
  assert.equal(pickContinueContext('短文本', 5), '短文本'.slice(-5))
  const veryLong = '甲'.repeat(CONTINUE_CONTEXT_MAX + 500)
  assert.equal(pickContinueContext(veryLong).length, CONTINUE_CONTEXT_MAX)
  assert.ok(pickContinueContext(veryLong).startsWith('甲'))
})

test('buildContinueMessages 传递原文、参考信息、篇幅与安全约束', () => {
  const msgs = buildContinueMessages('他推开门，屋里一片寂静。', {
    bookTitle: '长夜行',
    volumeTitle: '第一卷 初入青州',
    chapterTitle: '第三章 夜探旧宅',
    nodeHint: '节点「旧宅遇袭」；细纲：主角潜入旧宅发现密道',
    characterHint: '沈青（主角）、老周（向导）',
    targetChars: 800,
  })
  assert.equal(msgs.length, 2)
  assert.equal(msgs[0].role, 'system')
  const sys = msgs[0].content
  assert.ok(sys.includes('只输出新增的续写正文'))
  assert.ok(sys.includes('绝对不要重复、改写、概括'))
  assert.ok(sys.includes('约 800 字'))
  assert.ok(sys.includes('不要出现章节标题'))
  assert.ok(sys.includes('只输出续写正文本身'))
  const user = msgs[1].content
  assert.ok(user.includes('书名：长夜行'))
  assert.ok(user.includes('当前章节：第三章 夜探旧宅'))
  assert.ok(user.includes('沈青（主角）、老周（向导）'))
  assert.ok(user.includes('主角潜入旧宅发现密道'))
  assert.ok(user.includes('他推开门，屋里一片寂静。'))
  assert.ok(user.includes('共 12 字'))
  assert.ok(!user.includes('前文已省略'))
  assert.ok(user.includes('约 800 字'))
})

test('buildContinueMessages 超长原文只发送末尾节选并标注省略', () => {
  const original = '开篇密语' + '长'.repeat(500) + '真正结尾。'
  const msgs = buildContinueMessages(original, { maxContextChars: 120, targetChars: 300 })
  const user = msgs[1].content
  assert.ok(!user.includes('开篇密语'))
  assert.ok(user.includes('真正结尾。'))
  assert.ok(user.includes('末尾节选（前文已省略'))
  assert.ok(user.includes('约 300 字'))
})

test('cleanContinueOutput 去代码围栏、常见前缀并统一换行', () => {
  assert.equal(cleanContinueOutput('```text\n他缓缓抬头。\n门外传来脚步声。\n```'), '他缓缓抬头。\n门外传来脚步声。')
  assert.equal(cleanContinueOutput('续写：\n他缓缓抬头。'), '他缓缓抬头。')
  assert.equal(cleanContinueOutput('以下是续写正文：他缓缓抬头。'), '他缓缓抬头。')
  assert.equal(cleanContinueOutput('后续内容：\r\n第一段\r\n第二段'), '第一段\n第二段')
  assert.equal(cleanContinueOutput('   \n```\n```  '), '')
})

test('cleanContinueOutput 剥离模型重复输出的原文末尾', () => {
  const original = '第一段很长的内容，用来测试重复剥离逻辑。\n他推开门，屋里一片寂静，只有烛火轻轻摇晃。'
  const tail = '他推开门，屋里一片寂静，只有烛火轻轻摇晃。'
  const raw = `${tail}他下意识屏住呼吸，缓步走入屋内。`
  const cleaned = cleanContinueOutput(raw, original)
  assert.ok(!cleaned.includes(tail))
  assert.ok(cleaned.startsWith('他下意识屏住呼吸'))
  // 正常续写（不以原文末尾开头）不被误删
  const normal = '他下意识屏住呼吸，缓步走入屋内。'
  assert.equal(cleanContinueOutput(normal, original), normal)
  // 短于 12 字的末尾片段不做剥离，避免误伤
  assert.equal(cleanContinueOutput('室内安静。后续内容。', '前文。室内安静。'), '室内安静。后续内容。')
})
