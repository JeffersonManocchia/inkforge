/** 墨铸领域模型：全书唯一的数据契约，桌面端与移动端共享。 */

export type ID = string

/** 章节编号风格：中文数字（第一章）/ 阿拉伯数字（第1章）。 */
export type ChapterNumberStyle = 'cn' | 'arabic'

export interface Book {
  id: ID
  title: string
  author: string
  genre?: string
  description?: string
  coverPath?: string
  /** 预设字数（目标字数）；0/未设表示不设目标。 */
  targetWords?: number
  /** 上次编辑到的章节，切回本书时恢复定位。 */
  lastChapterId?: ID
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
  /** 桌面端富文本编辑器的 HTML 片段（粗体/斜体/下划线/颜色/字体）；与 content 正文同步，缺省按纯文本处理。 */
  contentHtml?: string
  order: number
  createdAt: number
  updatedAt: number
  /** 同步用：逻辑时钟版本号。 */
  rev: number
  /** 内容哈希，用于冲突检测。 */
  hash: string
}

/** 时光机：章节历史版本快照。 */
export interface ChapterVersion {
  id: ID
  chapterId: ID
  bookId: ID
  content: string
  contentHtml?: string
  createdAt: number
  /** 触发来源：自动快照 / 手动快照 / 排版前 / 替换前 / 恢复前 */
  label: string
  words: number
}

/** 灵感随笔：随手的设定、桥段、句子，按书隔离。 */
export interface InspirationNote {
  id: ID
  bookId: ID
  title: string
  content: string
  tags: string[]
  pinned: boolean
  createdAt: number
  updatedAt: number
}

/** 番茄钟：按天累计的完成记录。 */
export interface PomodoroDayRecord {
  /** YYYY-MM-DD */
  date: string
  count: number
  minutes: number
}

export interface PomodoroSettings {
  focusMin: number
  breakMin: number
  records: PomodoroDayRecord[]
}

/** 稿费预测参数。 */
export interface FeeSettings {
  /** 千字单价（元/千字） */
  pricePerK: number
  /** 预计日更字数 */
  dailyWords: number
  /** 每月更新天数 */
  daysPerMonth: number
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
  /** 由哪个小说节点转换而来（避免重复转换；可手动删除后重新转换）。 */
  sourceStoryNodeId?: ID
  /** 运行时由 buildTree 填充的子节点；序列化时可忽略。 */
  children: OutlineNode[]
}

/** 小说节点：重要内容清单的一项（例如「退婚」「觉醒金手指」）。 */
export interface StoryNodeKeyPoint {
  id: ID
  text: string
  /** 本地关键词检测用词（可空，空时从 text 自动切分） */
  keywords?: string[]
  done: boolean
  doneAt?: number
}

export type StoryNodeLinkKind = 'foreshadow' | 'prop' | 'character' | 'faction' | 'other'

/** 小说节点关联的伏笔 / 道具 / 人物 / 势力等。 */
export interface StoryNodeLink {
  id: ID
  kind: StoryNodeLinkKind
  name: string
  note?: string
  /** 伏笔是否已回收（其它类型忽略） */
  resolved?: boolean
}

/**
 * 小说节点（工作台「细纲 + 完成度」）：独立数据表，按书隔离，与大纲互不绑定。
 * 完成度由重要内容清单派生（全部勾选即完成，可手动取消）；无清单时用手动完成。
 */
export interface StoryNode {
  id: ID
  bookId: ID
  /** 归属卷；留空表示「未分卷」 */
  volumeId?: ID
  title: string
  /** 细纲正文：起因 / 冲突 / 转折 / 伏笔等 */
  summary: string
  /** 重要内容清单：全部写进正文即视为节点完成 */
  keyPoints: StoryNodeKeyPoint[]
  /** 无重要内容时的手动完成标记 */
  manualDone?: boolean
  /** 预计完成日期 YYYY-MM-DD */
  dueDate?: string
  /** 关联章节（可选，可多选，用于关键词检测、字数统计与 AI 分批核对） */
  chapterIds?: ID[]
  /** @deprecated 旧版单选关联；读取时迁移为 chapterIds，新数据不再写入 */
  chapterId?: ID
  /** 由哪个大纲节点转换而来（避免重复转换；可手动删除后重新转换）。 */
  sourceOutlineId?: ID
  plannedWords?: number
  /** 累计写作时长（毫秒） */
  writingMs?: number
  links: StoryNodeLink[]
  tags?: string[]
  order: number
  createdAt: number
  updatedAt: number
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
  // ---- v2 新增（均可选，向后兼容旧草稿） ----
  currentBookId?: ID
  currentChapterId?: ID
  openTabs?: ID[]
  history?: ChapterVersion[]
  inspirations?: InspirationNote[]
  sensitiveWords?: string[]
  sensitiveSourceUrls?: string[]
  pomodoro?: PomodoroSettings
  feeSettings?: FeeSettings
  lastCloudSyncAt?: number
  /** 小说节点（工作台「细纲 + 完成度」），按书隔离。 */
  storyNodes?: StoryNode[]
  /** 新建章节的编号风格（默认中文：第一章）。 */
  chapterNumberStyle?: ChapterNumberStyle
}
