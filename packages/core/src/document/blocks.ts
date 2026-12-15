/** 分块文档模型：正文按段落切块，统计与导出只走块，避免整章字符串反复扫描。 */

export interface TextBlock {
  id: string
  text: string
  kind: 'paragraph' | 'heading' | 'quote' | 'divider'
}

/** 中文码字语境下的字数：汉字、字母、数字各计 1，标点/空白不计。 */
export function countChineseWords(text: string): number {
  let n = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    if (
      (c >= 0x4e00 && c <= 0x9fff) ||
      (c >= 0x3400 && c <= 0x4dbf) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0x20000 && c <= 0x2ffff) ||
      (c >= 0x30 && c <= 0x39) ||
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x61 && c <= 0x7a)
    ) {
      n++
    }
  }
  return n
}

export function splitIntoBlocks(content: string): TextBlock[] {
  return content.split(/\r?\n/).map((line, i) => ({
    id: `b${i}`,
    text: line,
    kind: line.trim() === '' ? 'divider' : 'paragraph',
  }))
}

export function joinBlocks(blocks: TextBlock[]): string {
  return blocks.map((b) => b.text).join('\n')
}

/** FNV-1a 32bit，轻量内容哈希，足够做同步冲突检测。 */
export function contentHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** 段落聚焦：返回光标所在段落的起止偏移。 */
export function paragraphRange(text: string, cursor: number): { start: number; end: number } {
  const start = text.lastIndexOf('\n', cursor - 1) + 1
  const nl = text.indexOf('\n', cursor)
  return { start, end: nl === -1 ? text.length : nl }
}

/** 一键排版：首行缩进 N 字、段间空行可选、去行尾空白。 */
export interface IndentOptions {
  indentChars: number
  blankBetweenParagraphs: boolean
  trimTrailingSpace: boolean
}

export function applyLayout(content: string, opt: IndentOptions): string {
  const indent = '　'.repeat(Math.max(0, opt.indentChars))
  const lines = content.split(/\r?\n/)
  const out: string[] = []
  for (let line of lines) {
    line = line.replace(/\s+$/, opt.trimTrailingSpace ? '' : line)
    line = line.replace(/^[　 ]+/, '')
    if (line.trim() === '') continue
    if (out.length > 0 && opt.blankBetweenParagraphs) out.push('')
    out.push(indent + line)
  }
  return out.join('\n')
}

/** 自动分章：按字数把超长正文切成多章。 */
export function autoSplitChapter(content: string, maxChars: number): string[] {
  const blocks = splitIntoBlocks(content)
  const chunks: string[] = []
  let cur: TextBlock[] = []
  let count = 0
  for (const b of blocks) {
    const n = countChineseWords(b.text)
    if (count + n > maxChars && cur.length > 0) {
      chunks.push(joinBlocks(cur))
      cur = []
      count = 0
    }
    cur.push(b)
    count += n
  }
  if (cur.length) chunks.push(joinBlocks(cur))
  return chunks
}
