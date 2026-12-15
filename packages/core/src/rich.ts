/**
 * 富文本工具：桌面端编辑器保存的 HTML 片段 ⇄ 纯文本、Word 文本运行。
 * 只支持行内格式：粗体、斜体、下划线、字体颜色、字体族（不用正则解析任意嵌套 HTML，
 * 而是用轻量 tokenizer + 栈，足以覆盖 contenteditable 产生的结构）。
 */

export interface RichRun {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  color?: string
  font?: string
}

export interface RichLine {
  runs: RichRun[]
}

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  gray: '#808080',
  grey: '#808080',
  brown: '#a52a2a',
  pink: '#ffc0cb',
}

/** 将 rgb()/颜色名统一为 #rrggbb（无法识别时返回 undefined）。 */
export function normalizeColor(input: string | undefined): string | undefined {
  if (!input) return undefined
  let c = input.trim().toLowerCase()
  if (!c) return undefined
  if (NAMED_COLORS[c]) return NAMED_COLORS[c]
  if (/^#[0-9a-f]{3}$/.test(c)) {
    c = '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3]
  }
  if (/^#[0-9a-f]{6}$/.test(c)) return c
  const m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(c)
  if (m) {
    return (
      '#' +
      [m[1], m[2], m[3]]
        .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
        .join('')
    )
  }
  return undefined
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, entity: string) => {
    if (entity[0] === '#') {
      const hex = entity[1] === 'x' || entity[1] === 'X'
      const code = hex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
      if (!Number.isNaN(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return whole
        }
      }
      return whole
    }
    return ENTITY_MAP[entity] ?? whole
  })
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 纯文本 → 编辑器初始 HTML：转义并用 <br> 保留换行。 */
export function plainToHtml(text: string): string {
  return escapeHtml(text.replace(/\r\n/g, '\n')).replace(/\n/g, '<br>')
}

interface StyleFrame {
  tag: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  color?: string
  font?: string
}

function parseStyleAttr(attrs: string, tag: string): StyleFrame {
  const frame: StyleFrame = { tag }
  // 语义标签本身携带格式（contenteditable 的 execCommand 会输出 <b>/<i>/<u>）
  if (tag === 'b' || tag === 'strong') frame.bold = true
  if (tag === 'i' || tag === 'em') frame.italic = true
  if (tag === 'u') frame.underline = true
  const styleMatch = /style\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs)
  const style = styleMatch ? (styleMatch[2] ?? styleMatch[3] ?? '') : ''
  if (style) {
    if (/font-weight\s*:\s*(bold|[6-9]00)\b/i.test(style)) frame.bold = true
    if (/font-style\s*:\s*italic\b/i.test(style)) frame.italic = true
    if (/text-decoration[^;]*underline/i.test(style)) frame.underline = true
    const colorMatch = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)
    if (colorMatch) {
      const c = normalizeColor(colorMatch[1])
      if (c) frame.color = c
    }
    const fontMatch = /font-family\s*:\s*([^;]+)/i.exec(style)
    if (fontMatch) {
      const f = fontMatch[1].trim().replace(/^['"]|['"]$/g, '').split(',')[0].trim().replace(/^['"]|['"]$/g, '')
      if (f) frame.font = f
    }
  }
  const faceMatch = /face\s*=\s*"([^"]*)"/i.exec(attrs)
  if (faceMatch && faceMatch[1].trim()) frame.font = faceMatch[1].trim()
  const colorMatch = /\bcolor\s*=\s*"([^"]*)"/i.exec(attrs)
  if (colorMatch) {
    const c = normalizeColor(colorMatch[1])
    if (c) frame.color = c
  }
  return frame
}

/**
 * HTML → 按行分组的文本运行数组。
 * 识别 <br>/<div>/<p>/<li> 作为换行；<b>/<strong>/<i>/<em>/<u> 与带 style 的 span/font 提供行内格式。
 */
export function parseRichLines(html: string): RichLine[] {
  const lines: RichLine[] = []
  let current: RichRun[] = []
  const stack: StyleFrame[] = []

  const effective = (): Omit<RichRun, 'text'> => {
    const out: Omit<RichRun, 'text'> = {}
    for (const f of stack) {
      if (f.bold) out.bold = true
      if (f.italic) out.italic = true
      if (f.underline) out.underline = true
      if (f.color) out.color = f.color
      if (f.font) out.font = f.font
    }
    return out
  }
  const pushText = (text: string) => {
    if (!text) return
    const parts = text.split('\n')
    parts.forEach((part, idx) => {
      if (idx > 0) flushLine()
      if (part) current.push({ text: part, ...effective() })
    })
  }
  const flushLine = () => {
    lines.push({ runs: current })
    current = []
  }

  if (!html) return lines

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(html))) {
    if (m[4] !== undefined) {
      pushText(decodeEntities(m[4]))
      continue
    }
    const closing = m[1] === '/'
    const tag = m[2].toLowerCase()
    const attrs = m[3] || ''
    if (tag === 'br') {
      flushLine()
      continue
    }
    if (tag === 'div' || tag === 'p' || tag === 'li' || tag === 'blockquote' || tag === 'h1' || tag === 'h2' || tag === 'h3') {
      // 块级标签：开始与结束都作为换行边界
      if (current.length) flushLine()
      continue
    }
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack.splice(i, 1)
          break
        }
      }
    } else if (tag === 'b' || tag === 'strong' || tag === 'i' || tag === 'em' || tag === 'u' || tag === 'span' || tag === 'font') {
      stack.push(parseStyleAttr(attrs, tag))
    }
  }
  // 末尾不追加空行：contenteditable 用 <div>/<p> 包段落时，闭合标签已产生行边界，
  // 再无条件 flush 会凭空多出一个换行符，导致纯文本与编辑器内容不一致。
  if (current.length) flushLine()
  return lines
}

/** HTML → 纯文本（按行 \n 连接），用于与正文 content 对比或统计。 */
export function htmlToPlain(html: string): string {
  return parseRichLines(html)
    .map((line) => line.runs.map((r) => r.text).join(''))
    .join('\n')
}

/** 是否含行内富文本格式（粗体/斜体/下划线/颜色/字体）；仅 <div>/<br> 换行的 HTML 不算。 */
export function hasInlineFormat(html: string): boolean {
  return /<(b|strong|i|em|u|font)\b/i.test(html) || /<span\b[^>]*\bstyle\s*=/i.test(html)
}

function runToHtml(run: RichRun): string {
  const text = escapeHtml(run.text)
  if (!run.bold && !run.italic && !run.underline && !run.color && !run.font) return text
  const styles: string[] = []
  if (run.bold) styles.push('font-weight:bold')
  if (run.italic) styles.push('font-style:italic')
  if (run.underline) styles.push('text-decoration:underline')
  if (run.color) styles.push(`color:${run.color}`)
  if (run.font) styles.push(`font-family:'${run.font.replace(/['"]/g, '')}'`)
  return `<span style="${styles.join(';')}">${text}</span>`
}

export interface RichLayoutOptions {
  indentChars: number
  blankBetweenParagraphs: boolean
  trimTrailingSpace: boolean
}

/**
 * 保留行内富文本格式的一键排版：按行重排首行缩进与段间空行，加粗/斜体/下划线/颜色/字体随文字保留。
 * 返回的 content（纯文本）与 contentHtml（<br> 分行）互相对应。
 */
export function applyLayoutRich(html: string, opt: RichLayoutOptions): { content: string; contentHtml: string } {
  const indent = '　'.repeat(Math.max(0, opt.indentChars))
  const parsed = parseRichLines(html)
  const paragraphs: RichRun[][] = []
  for (const line of parsed) {
    const runs = line.runs.map((r) => ({ ...r })).filter((r) => r.text !== '')
    if (!runs.length) continue
    if (opt.trimTrailingSpace) {
      for (let i = runs.length - 1; i >= 0; i--) {
        const t = runs[i].text.replace(/[\s　]+$/, '')
        if (t === '') runs.splice(i, 1)
        else {
          runs[i].text = t
          break
        }
      }
    }
    while (runs.length) {
      const t = runs[0].text.replace(/^[　 ]+/, '')
      if (t === '') runs.shift()
      else {
        runs[0].text = t
        break
      }
    }
    if (!runs.length) continue
    const plain = runs.map((r) => r.text).join('')
    if (plain.trim() === '') continue
    paragraphs.push(runs)
  }
  const contentLines: string[] = []
  const htmlLines: string[] = []
  paragraphs.forEach((runs, i) => {
    if (i > 0 && opt.blankBetweenParagraphs) {
      contentLines.push('')
      htmlLines.push('')
    }
    contentLines.push(indent + runs.map((r) => r.text).join(''))
    htmlLines.push(escapeHtml(indent) + runs.map(runToHtml).join(''))
  })
  return {
    content: contentLines.join('\n'),
    contentHtml: htmlLines.join('<br>'),
  }
}
