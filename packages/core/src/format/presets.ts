import type { FormatPreset } from '../types.js'

/**
 * 内置排版预设。
 * 数值约定：fontSize 为 Word 半磅（24 = 12pt ≈ 小四），lineSpacing 为倍数，
 * bodyIndentChars 为首行缩进字符数（2 即中文小说传统缩进两格）。
 */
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
  blankBetweenParagraphs: true,
}

/** 番茄小说：移动端阅读为主，行距更舒展，段间留白。 */
export const FANQIE_PRESET: FormatPreset = {
  id: 'fanqie',
  name: '番茄小说',
  firstLineIndent: 2,
  paragraphSpacing: 0,
  lineSpacing: 1.75,
  fontSize: 24,
  fontFamily: '宋体',
  alignment: 'left',
  bodyIndentChars: 2,
  blankBetweenParagraphs: true,
}

/** 纵横中文网：传统网文排版，首行缩进两字、段间不空行、两端对齐。 */
export const ZONGHENG_PRESET: FormatPreset = {
  id: 'zongheng',
  name: '纵横中文网',
  firstLineIndent: 2,
  paragraphSpacing: 0,
  lineSpacing: 1.5,
  fontSize: 24,
  fontFamily: '宋体',
  alignment: 'justify',
  bodyIndentChars: 2,
  blankBetweenParagraphs: false,
}

export const BUILTIN_PRESETS: FormatPreset[] = [
  DEFAULT_PRESET,
  FANQIE_PRESET,
  ZONGHENG_PRESET,
]
