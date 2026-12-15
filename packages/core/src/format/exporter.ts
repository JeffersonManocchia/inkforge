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
import type { Book, Chapter, FormatPreset } from '../types.js'
import { splitIntoBlocks } from '../document/blocks.js'
import { parseRichLines, type RichRun } from '../rich.js'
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
