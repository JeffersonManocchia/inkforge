/**
 * Word 导出：基于 docx 库生成标准 .docx。
 * 渲染进程调用 buildBookDocx / buildChapterDocx 得到 Uint8Array，
 * 经 preload IPC 交给主进程落盘。桌面端与移动端共用同一套排版逻辑。
 *
 * 注意：浏览器/Electron 渲染进程没有 Node Buffer，必须用 Packer.toArrayBuffer
 * （旧实现用 Packer.toBuffer 在渲染进程直接抛 ReferenceError，导致导出无反应）。
 */
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  UnderlineType,
  type ISectionOptions,
} from 'docx'
import type { Book, Chapter, FormatPreset, StoryNode } from '../types.js'
import { splitIntoBlocks } from '../document/blocks.js'
import { parseRichLines, type RichRun } from '../rich.js'
import { linkKindLabel, nodeProgress } from '../outline/storyNodes.js'
import { DEFAULT_PRESET } from './presets.js'

function alignmentOf(a: FormatPreset['alignment']) {
  if (a === 'center') return AlignmentType.CENTER
  if (a === 'justify') return AlignmentType.JUSTIFIED
  return AlignmentType.LEFT
}

function richRunToTextRun(r: RichRun, preset: FormatPreset): TextRun {
  const color = r.color ? r.color.replace('#', '').toUpperCase() : undefined
  return new TextRun({
    text: r.text,
    bold: r.bold || undefined,
    italics: r.italic || undefined,
    underline: r.underline ? { type: UnderlineType.SINGLE } : undefined,
    color,
    font: r.font || preset.fontFamily,
    size: preset.fontSize,
  })
}

/** 有 contentHtml 时按富文本生成段落（保留粗体/斜体/下划线/颜色/字体），否则按纯文本。 */
function richChapterParagraphs(chapter: Chapter, preset: FormatPreset): Paragraph[] {
  const lines = parseRichLines(chapter.contentHtml || '')
  const out: Paragraph[] = []
  for (const line of lines) {
    const runs = line.runs.filter((r) => r.text.length > 0)
    const hasText = runs.some((r) => r.text.trim() !== '')
    if (!hasText) {
      if (preset.paragraphSpacing > 0 && out.length > 0) out.push(new Paragraph({ text: '' }))
      continue
    }
    out.push(
      new Paragraph({
        alignment: alignmentOf(preset.alignment),
        indent: { firstLine: preset.firstLineIndent * preset.fontSize },
        spacing: {
          line: Math.round(preset.lineSpacing * 240),
          after: preset.paragraphSpacing * 120,
        },
        children: runs.map((r) => richRunToTextRun(r, preset)),
      })
    )
  }
  return out
}

function chapterParagraphs(chapter: Chapter, preset: FormatPreset): Paragraph[] {
  const out: Paragraph[] = []
  out.push(
    new Paragraph({
      text: chapter.title,
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
    })
  )
  if (chapter.contentHtml && chapter.contentHtml.trim()) {
    out.push(...richChapterParagraphs(chapter, preset))
    return out
  }
  const blocks = splitIntoBlocks(chapter.content)
  for (const b of blocks) {
    if (b.text.trim() === '') {
      if (preset.paragraphSpacing > 0) out.push(new Paragraph({ text: '' }))
      continue
    }
    out.push(
      new Paragraph({
        alignment: alignmentOf(preset.alignment),
        indent: { firstLine: preset.firstLineIndent * preset.fontSize },
        spacing: {
          line: Math.round(preset.lineSpacing * 240),
          after: preset.paragraphSpacing * 120,
        },
        children: [new TextRun({ text: b.text, font: preset.fontFamily, size: preset.fontSize })],
      })
    )
  }
  return out
}

function buildDocument(title: string, paragraphs: Paragraph[]): Document {
  const sect: ISectionOptions = { children: paragraphs }
  return new Document({ title, sections: [sect] })
}

/** docx → Uint8Array，兼容 Node 与浏览器/渲染进程。 */
async function packDoc(doc: Document): Promise<Uint8Array> {
  const buf = await Packer.toArrayBuffer(doc)
  return new Uint8Array(buf)
}

/** 单章导出。 */
export async function buildChapterDocx(
  chapter: Chapter,
  preset: FormatPreset = DEFAULT_PRESET
): Promise<Uint8Array> {
  const doc = buildDocument(chapter.title, chapterParagraphs(chapter, preset))
  return packDoc(doc)
}

/** 整书导出：封面页 + 目录占位 + 按卷章顺序展开。 */
export async function buildBookDocx(
  book: Book,
  preset: FormatPreset = DEFAULT_PRESET
): Promise<Uint8Array> {
  const paragraphs: Paragraph[] = []
  paragraphs.push(
    new Paragraph({
      children: [new TextRun({ text: book.title, bold: true, size: 48, font: preset.fontFamily })],
      alignment: AlignmentType.CENTER,
      spacing: { before: 1200, after: 240 },
    }),
    new Paragraph({
      children: [new TextRun({ text: `作者：${book.author}`, size: 28 })],
      alignment: AlignmentType.CENTER,
    }),
    new Paragraph({ children: [new TextRun({ text: '' })], pageBreakBefore: true })
  )
  for (const volume of [...book.volumes].sort((a, b) => a.order - b.order)) {
    paragraphs.push(
      new Paragraph({
        text: volume.title,
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        pageBreakBefore: true,
      })
    )
    for (const chapter of [...volume.chapters].sort((a, b) => a.order - b.order)) {
      paragraphs.push(...chapterParagraphs(chapter, preset))
    }
  }
  const doc = buildDocument(book.title, paragraphs)
  return packDoc(doc)
}

/** 小说节点细纲导出的选项。 */
export interface StoryOutlineExportOptions {
  /** 固定导出时间戳（测试用；默认当前时间） */
  generatedAt?: number
}

/**
 * 导出小说节点细纲为 Word：按卷分组（含未分卷），每个节点含状态/完成度、预计完成日期、
 * 关联章节、重要内容清单、细纲与关联设定。
 */
export async function buildStoryNodesDocx(
  book: Book,
  nodes: StoryNode[],
  options: StoryOutlineExportOptions = {}
): Promise<Uint8Array> {
  const font = DEFAULT_PRESET.fontFamily
  const paragraphs: Paragraph[] = []
  const title = `${book.title} · 细纲`
  paragraphs.push(
    new Paragraph({
      children: [new TextRun({ text: title, bold: true, size: 44, font })],
      alignment: AlignmentType.CENTER,
      spacing: { before: 600, after: 160 },
    }),
    new Paragraph({
      children: [new TextRun({ text: `作者：${book.author || '未署名'}`, size: 24, font })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
    })
  )

  const bookNodes = nodes.filter((n) => n.bookId === book.id)
  const at = new Date(options.generatedAt ?? Date.now())
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
  paragraphs.push(
    new Paragraph({
      children: [
        new TextRun({
          text: `导出时间：${stamp} · 共 ${bookNodes.length} 个节点`,
          size: 18,
          color: '888888',
          font,
        }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
    })
  )

  const chapterTitles = new Map<string, string>()
  const volumes = [...book.volumes].sort((a, b) => a.order - b.order)
  for (const v of volumes) for (const c of v.chapters) chapterTitles.set(c.id, c.title)

  const groups: Array<{ title: string; list: StoryNode[] }> = []
  for (const v of volumes) {
    const list = bookNodes
      .filter((n) => n.volumeId === v.id)
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    if (list.length) groups.push({ title: v.title, list })
  }
  const unassigned = bookNodes
    .filter((n) => !n.volumeId || !volumes.some((v) => v.id === n.volumeId))
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
  if (unassigned.length) groups.push({ title: '未分卷', list: unassigned })

  for (const g of groups) {
    paragraphs.push(
      new Paragraph({
        text: g.title,
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 320, after: 140 },
      })
    )
    for (const n of g.list) {
      const p = nodeProgress(n)
      const status = p.completed ? '已完成' : p.done > 0 || (n.summary || '').trim() ? '进行中' : '未开始'
      paragraphs.push(
        new Paragraph({
          text: n.title || '未命名节点',
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 220, after: 80 },
        })
      )

      const meta: string[] = [`状态：${status}（完成度 ${p.pct}%）`]
      if (p.total) meta.push(`重要内容 ${p.done}/${p.total}`)
      if (n.dueDate) meta.push(`预计完成：${n.dueDate}`)
      const linkedTitles = (n.chapterIds ?? [])
        .map((id) => chapterTitles.get(id))
        .filter((t): t is string => !!t)
      if (linkedTitles.length) meta.push(`关联章节：${linkedTitles.join('、')}`)
      if (n.plannedWords && n.plannedWords > 0) meta.push(`预计字数：${n.plannedWords}`)
      paragraphs.push(
        new Paragraph({
          children: [new TextRun({ text: meta.join(' · '), size: 18, color: '666666', font })],
          spacing: { after: 100 },
        })
      )

      if (n.keyPoints?.length) {
        paragraphs.push(
          new Paragraph({
            children: [new TextRun({ text: '重要内容', bold: true, size: 22, font })],
            spacing: { before: 80, after: 40 },
          })
        )
        n.keyPoints.forEach((kp, i) => {
          paragraphs.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: `${i + 1}. ${kp.done ? '[已写]' : '[未写]'} ${kp.text}`,
                  size: 22,
                  font,
                }),
              ],
              indent: { left: 240 },
              spacing: { after: 30 },
            })
          )
        })
      }

      paragraphs.push(
        new Paragraph({
          children: [new TextRun({ text: '细纲', bold: true, size: 22, font })],
          spacing: { before: 100, after: 40 },
        })
      )
      const summaryLines = (n.summary || '')
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      if (summaryLines.length) {
        for (const line of summaryLines) {
          paragraphs.push(
            new Paragraph({
              children: [new TextRun({ text: line, size: 22, font })],
              spacing: { line: 300, after: 40 },
            })
          )
        }
      } else {
        paragraphs.push(
          new Paragraph({
            children: [new TextRun({ text: '（暂无细纲）', size: 20, color: '999999', font })],
          })
        )
      }

      if (n.links?.length) {
        paragraphs.push(
          new Paragraph({
            children: [new TextRun({ text: '关联设定', bold: true, size: 22, font })],
            spacing: { before: 100, after: 40 },
          })
        )
        for (const l of n.links) {
          const label = linkKindLabel(l.kind)
          const extra = [l.note, l.kind === 'foreshadow' ? (l.resolved ? '已回收' : '未回收') : '']
            .filter(Boolean)
            .join(' · ')
          paragraphs.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: `· ${label}：${l.name}${extra ? `（${extra}）` : ''}`,
                  size: 20,
                  font,
                }),
              ],
              indent: { left: 240 },
              spacing: { after: 30 },
            })
          )
        }
      }
    }
  }

  const doc = buildDocument(title, paragraphs)
  return packDoc(doc)
}
