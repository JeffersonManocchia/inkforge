import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countChineseWords, applyLayout, contentHash, paragraphRange, autoSplitChapter } from './blocks.js'

test('中文字数统计：汉字计、标点不计', () => {
  assert.equal(countChineseWords('你好，世界！'), 4)
  assert.equal(countChineseWords('abc 123'), 6)
})

test('一键排版：缩进与段间空行', () => {
  const src = '第一段内容。\n第二段内容。'
  const out = applyLayout(src, { indentChars: 2, blankBetweenParagraphs: true, trimTrailingSpace: true })
  assert.equal(out, '　　第一段内容。\n\n　　第二段内容。')
})

test('内容哈希稳定', () => {
  assert.equal(contentHash('abc'), contentHash('abc'))
  assert.notEqual(contentHash('abc'), contentHash('abd'))
})

test('段落范围定位', () => {
  const t = '第一段\n第二段\n第三段'
  assert.deepEqual(paragraphRange(t, 1), { start: 0, end: 3 })
  assert.deepEqual(paragraphRange(t, 5), { start: 4, end: 7 })
})

test('自动分章', () => {
  const chunks = autoSplitChapter('甲甲甲\n乙乙乙', 3)
  assert.equal(chunks.length, 2)
})
