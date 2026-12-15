/** 墨铸领域模型：全书唯一的数据契约，桌面端与移动端共享。 */

export type ID = string

export interface Book {
  id: ID
  title: string
  author: string
  genre?: string
  description?: string
  coverPath?: string
  createdAt: number
  updatedAt: number
  volumes: Volume[]
}

export interface Volume {
  id: ID
  bookId: ID
  title: string
  order: number
  chapters: Chapter[]
}

export interface Chapter {
  id: ID
  volumeId: ID
  title: string
  /** 正文，段落间以 \n 分隔；块级编辑由 document/blocks.ts 负责。 */
  content: string
  order: number
  createdAt: number
  updatedAt: number
  /** 同步用：逻辑时钟版本号。 */
  rev: number
  /** 内容哈希，用于冲突检测。 */
  hash: string
}

/** 角色重要性：用于人物列表排序与关系图节点大小区分。 */
export type CharacterImportance =
  | '男一'
  | '女一'
  | '男二'
  | '女二'
  | '男三'
  | '女三'
  | '重要配角'
  | '配角'
  | '反派'
  | '龙套'

export interface Character {
  id: ID
  bookId: ID
  name: string
  gender?: '男' | '女' | '未知'
  age?: number
  role?: string
  /** 角色重要性（男一/女一/重要配角/配角…），可空。 */
  importance?: CharacterImportance
  faction?: string
  appearance?: string
  personality?: string
  background?: string
  description?: string
  color: string
  aliases: string[]
  /** 人物关系图中的手动坐标（独立窗口拖动节点后写回，未设置时自动环形布局）。 */
  x?: number
  y?: number
}

export type RelationKind = '亲属' | '师徒' | '盟友' | '敌对' | '爱慕' | '君臣' | '其他'

export interface CharacterRelation {
  id: ID
  bookId: ID
  from: ID
  to: ID
  kind: RelationKind
  label: string
  note?: string
}

/** 大纲树节点：同一棵树既渲染为折叠大纲，也渲染为思维导图。 */
export interface OutlineNode {
  id: ID
  bookId: ID
  parentId: ID | null
  title: string
  content: string
  order: number
  /** 幕布式折叠状态。 */
  collapsed: boolean
  /** 思维导图分支配色索引。 */
  colorIndex: number
  /** 运行时由 buildTree 填充的子节点；序列化时可忽略。 */
  children: OutlineNode[]
}

export interface WritingSession {
  id: ID
  bookId: ID
  startedAt: number
  endedAt: number
  charsAdded: number
  charsDeleted: number
  activeMs: number
  idleMs: number
  chapterId: ID
}

export interface FormatPreset {
  id: ID
  name: string
  firstLineIndent: number
  paragraphSpacing: number
  lineSpacing: number
  fontSize: number
  fontFamily: string
  alignment: 'left' | 'justify' | 'center'
  bodyIndentChars: number
  /** 一键排版时是否在段落之间插入空行；缺省时沿用界面勾选值。 */
  blankBetweenParagraphs?: boolean
}

export interface WritingGoal {
  bookId: ID
  type: 'chars' | 'minutes' | 'mixed'
  charTarget: number
  minuteTarget: number
}

export interface ProjectData {
  version: number
  books: Book[]
  characters: Character[]
  relations: CharacterRelation[]
  outlines: OutlineNode[]
  sessions: WritingSession[]
  presets: FormatPreset[]
  favoriteNames?: import('./names/generator.js').GeneratedName[]
}
