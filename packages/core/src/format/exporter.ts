/**
 * Word 导出：基于 docx 库生成标准 .docx。
 * 渲染进程调用 buildBookDocx / buildChapterDocx 得到 Uint8Array，
 * 经 preload IPC 交给主进程落盘。桌面端与移动端共用同一套排版逻辑。
 */
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  type ISectionOptions,
} from 'docx'
import type { Book, Chapter, FormatPreset } from '../types.js'
import { splitIntoBlocks } from '../document/blocks.js'

export const DEFAULT_PRESET: FormatPreset = {
  id: 'default',
  name: '起点标准',
  firstLineIndent: 2,
  paragraphSpacing: 0,
  lineSpacing: 1.5,
  fontSize: 24,
  fontFamily: '宋体',
  alignment: 'left',
  bodyIndentChars: 2,
}

function alignmentOf(a: FormatPreset['alignment']) {
  if (a === 'center') return AlignmentType.CENTER
  if (a === 'justify') return AlignmentType.JUSTIFIED
  return AlignmentType.LEFT
}

function chapterParagraphs(chapter: Chapter, preset: FormatPreset): Paragraph[] {
  const blocks = splitIntoBlocks(chapter.content)
  const out: Paragraph[] = []
  out.push(
    new Paragraph({
      text: chapter.title,
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
    })
  )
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

/** 单章导出。 */
export async function buildChapterDocx(
  chapter: Chapter,
  preset: FormatPreset = DEFAULT_PRESET
): Promise<Uint8Array> {
  const doc = buildDocument(chapter.title, chapterParagraphs(chapter, preset))
  return Packer.toBuffer(doc)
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
  return Packer.toBuffer(doc)
}
