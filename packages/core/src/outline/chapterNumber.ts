/**
 * 章节编号：统一「第 N 章」的编号风格，可在应用设置里选择中文数字或阿拉伯数字。
 * 只负责生成新章节的默认标题，不会自动改写用户已命名/已修改的章节。
 */
import type { ChapterNumberStyle } from '../types.js'

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
const CN_UNITS = ['', '十', '百', '千']

/** 1..9999 的中文读法（用于章节序号）。 */
function sectionToChinese(n: number): string {
  let out = ''
  let unit = 0
  let zero = false
  while (n > 0) {
    const d = n % 10
    if (d === 0) {
      if (out && !zero) {
        out = '零' + out
        zero = true
      }
    } else {
      out = CN_DIGITS[d] + CN_UNITS[unit] + out
      zero = false
    }
    n = Math.floor(n / 10)
    unit++
  }
  return out
}

/** 正整数 → 中文数字：1→一，10→十，11→十一，20→二十，101→一百零一，10000→一万。 */
export function intToChinese(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '一'
  const v = Math.floor(n)
  if (v >= 100000) return String(v)
  if (v < 10) return CN_DIGITS[v]
  if (v < 20) return '十' + (v % 10 === 0 ? '' : CN_DIGITS[v % 10])
  if (v < 10000) return sectionToChinese(v)
  const high = Math.floor(v / 10000)
  const low = v % 10000
  if (low === 0) return `${sectionToChinese(high)}万`
  return `${sectionToChinese(high)}万${low < 1000 ? '零' : ''}${sectionToChinese(low)}`
}

/** 新章节的默认标题：中文「第一章」或阿拉伯「第1章」。 */
export function formatChapterTitle(index: number, style: ChapterNumberStyle = 'cn'): string {
  const n = Math.max(1, Math.floor(index || 1))
  return style === 'arabic' ? `第${n}章` : `第${intToChinese(n)}章`
}
