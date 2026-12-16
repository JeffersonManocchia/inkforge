import assert from 'node:assert/strict'
import test from 'node:test'
import { formatChapterTitle, intToChinese } from './chapterNumber.js'

test('intToChinese 常见章节序号', () => {
  assert.equal(intToChinese(1), '一')
  assert.equal(intToChinese(9), '九')
  assert.equal(intToChinese(10), '十')
  assert.equal(intToChinese(11), '十一')
  assert.equal(intToChinese(19), '十九')
  assert.equal(intToChinese(20), '二十')
  assert.equal(intToChinese(21), '二十一')
  assert.equal(intToChinese(99), '九十九')
  assert.equal(intToChinese(100), '一百')
  assert.equal(intToChinese(101), '一百零一')
  assert.equal(intToChinese(110), '一百一十')
  assert.equal(intToChinese(1001), '一千零一')
  assert.equal(intToChinese(1234), '一千二百三十四')
  assert.equal(intToChinese(10000), '一万')
  assert.equal(intToChinese(10001), '一万零一')
  assert.equal(intToChinese(10010), '一万零一十')
  assert.equal(intToChinese(12000), '一万二千')
})

test('formatChapterTitle 支持中文/阿拉伯风格并夹紧非法序号', () => {
  assert.equal(formatChapterTitle(1), '第一章')
  assert.equal(formatChapterTitle(1, 'cn'), '第一章')
  assert.equal(formatChapterTitle(12, 'cn'), '第十二章')
  assert.equal(formatChapterTitle(1, 'arabic'), '第1章')
  assert.equal(formatChapterTitle(12, 'arabic'), '第12章')
  assert.equal(formatChapterTitle(0, 'arabic'), '第1章')
  assert.equal(formatChapterTitle(-3, 'cn'), '第一章')
})
