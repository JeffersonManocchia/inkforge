import assert from 'node:assert/strict'
import test from 'node:test'
import { htmlToPlain, normalizeColor, parseRichLines, plainToHtml } from './rich.js'
import { buildChapterDocx } from './format/exporter.js'
import { forecastFee } from './stats/forecast.js'
import { parseSensitiveWordList, scanSensitive } from './sensitive.js'
import type { Chapter } from './types.js'

test('plainToHtml 转义 HTML 并保留换行', () => {
  assert.equal(plainToHtml('a<b>&c\nd'), 'a&lt;b&gt;&amp;c<br>d')
})

test('parseRichLines 解析粗体/斜体/下划线/颜色/字体', () => {
  const html =
    '<span style="font-weight: bold; color: rgb(255, 0, 0);">红字粗体</span>普通<u>下划线</u><i>斜体</i>'
  const lines = parseRichLines(html)
  assert.equal(lines.length, 1)
  const runs = lines[0].runs
  assert.equal(runs[0].text, '红字粗体')
  assert.equal(runs[0].bold, true)
  assert.equal(runs[0].color, '#ff0000')
  assert.equal(runs[1].text, '普通')
  assert.equal(runs[1].bold, undefined)
  assert.equal(runs[2].text, '下划线')
  assert.equal(runs[2].underline, true)
  assert.equal(runs[3].text, '斜体')
  assert.equal(runs[3].italic, true)
})

test('parseRichLines 处理 <br> 换行与 font 标签', () => {
  const lines = parseRichLines('第一行<br>第二行<font face="楷体">楷体字</font>')
  assert.equal(lines.length, 2)
  assert.equal(lines[0].runs[0].text, '第一行')
  assert.equal(lines[1].runs[0].text, '第二行')
  assert.equal(lines[1].runs[1].font, '楷体')
})

test('htmlToPlain 与纯文本互转', () => {
  assert.equal(htmlToPlain('你好<br>世界'), '你好\n世界')
  // contenteditable 的 div 段落：不应多出末尾换行
  assert.equal(htmlToPlain('<div>第一段</div><div>第二段</div>'), '第一段\n第二段')
  assert.equal(htmlToPlain('<div>第一段</div><div><br></div><div>第三段</div>'), '第一段\n\n第三段')
  assert.equal(normalizeColor('rgb(0, 128, 255)'), '#0080ff')
  assert.equal(normalizeColor('red'), '#ff0000')
  assert.equal(normalizeColor('not-a-color'), undefined)
})

test('buildChapterDocx 支持富文本章节（无 Buffer 环境也能导出）', async () => {
  const chapter: Chapter = {
    id: 'c1',
    volumeId: 'v1',
    title: '第一章 测试',
    content: '正文第一段\n正文第二段',
    contentHtml: '<b>正文</b>第一段<br>正文第二段',
    order: 0,
    createdAt: 0,
    updatedAt: 0,
    rev: 1,
    hash: '',
  }
  const bytes = await buildChapterDocx(chapter)
  assert.ok(bytes instanceof Uint8Array)
  assert.ok(bytes.length > 500)
  // docx 是 zip，开头应为 PK
  assert.equal(bytes[0], 0x50)
  assert.equal(bytes[1], 0x4b)
})

test('forecastFee 计算稿费与目标差额', () => {
  const r = forecastFee({ words: 50000, targetWords: 100000, pricePerK: 30, dailyWords: 4000, daysPerMonth: 30 })
  assert.equal(r.currentFee, 1500)
  assert.equal(r.dailyFee, 120)
  assert.equal(r.monthlyFee, 3600)
  assert.equal(r.remainingWords, 50000)
  assert.equal(r.daysToTarget, 13)
  assert.equal(r.finalFee, 3000)
})

test('敏感词扫描与词库解析', () => {
  const words = parseSensitiveWordList('加微信\n刷单,代写\n# 注释行')
  assert.deepEqual(words, ['加微信', '刷单', '代写'])
  const jsonWords = parseSensitiveWordList('{"words":["测试词","测试词",""]}')
  assert.deepEqual(jsonWords, ['测试词'])
  const r = scanSensitive('请加微信联系，加微信有惊喜', words)
  assert.equal(r.total, 2)
  assert.equal(r.wordCount, 1)
  assert.ok(r.hits[0].context.includes('加微信'))
})
