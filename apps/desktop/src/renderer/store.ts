import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import {
  BUILTIN_PRESETS,
  BUILTIN_SENSITIVE_WORDS,
  DEFAULT_PRESET,
  applyLayout,
  applyLayoutRich,
  hasInlineFormat,
  plainToHtml,
  countChineseWords,
  contentHash,
  buildChapterDocx,
  buildBookDocx,
  buildStoryNodesDocx,
  generateNameBatch,
  outlineToStoryDraft,
  storyNodeToOutlineDraft,
  formatChapterTitle,
  type Book,
  type Volume,
  type Chapter,
  type Character,
  type CharacterRelation,
  type OutlineNode,
  type WritingSession,
  type FormatPreset,
  type ProjectData,
  type GeneratedName,
  type NameCategoryId,
  type ChapterVersion,
  type InspirationNote,
  type PomodoroSettings,
  type FeeSettings,
  type StoryNode,
  type StoryNodeKeyPoint,
  type StoryNodeLink,
  type StoryNodeLinkKind,
  type ChapterNumberStyle,
} from '@inkforge/core'

function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function makeChapter(title: string, volumeId: string, order: number): Chapter {
  const now = Date.now()
  return {
    id: uid('c'),
    volumeId,
    title,
    content: '',
    order,
    createdAt: now,
    updatedAt: now,
    rev: 1,
    hash: contentHash(''),
  }
}

function makeVolume(title: string, bookId: string, order: number, style: ChapterNumberStyle = 'cn'): Volume {
  const v: Volume = {
    id: uid('v'),
    bookId,
    title,
    order,
    chapters: [],
  }
  const c = makeChapter(formatChapterTitle(1, style), v.id, 0)
  v.chapters.push(c)
  return v
}

/** 首次使用的示例书（仅在完全没有任何书籍时创建）。 */
function demoBook(): Book {
  const id = uid('b')
  const v1 = makeVolume('第一卷 初入江湖', id, 0)
  const v2 = makeVolume('第二卷 风起云涌', id, 1)
  v1.chapters[0].title = '第一章'
  v1.chapters.push(makeChapter('第二章 无名剑客', v1.id, 1))
  return {
    id,
    title: '我的新书',
    author: '作者',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    volumes: [v1, v2],
  }
}

/** 内置预设始终保留最新版本，同时保留用户自定义预设。 */
function mergePresets(saved?: FormatPreset[]): FormatPreset[] {
  const out: FormatPreset[] = BUILTIN_PRESETS.map((p) => ({ ...p }))
  for (const p of saved ?? []) {
    if (!out.some((b) => b.id === p.id)) out.push(p)
  }
  return out
}

function mergePomodoro(saved?: PomodoroSettings): PomodoroSettings {
  return {
    focusMin: saved?.focusMin && saved.focusMin > 0 ? saved.focusMin : 25,
    breakMin: saved?.breakMin && saved.breakMin > 0 ? saved.breakMin : 5,
    records: Array.isArray(saved?.records) ? saved.records : [],
  }
}

function mergeFeeSettings(saved?: FeeSettings): FeeSettings {
  return {
    pricePerK: typeof saved?.pricePerK === 'number' && saved.pricePerK >= 0 ? saved.pricePerK : 30,
    dailyWords: saved?.dailyWords && saved.dailyWords > 0 ? saved.dailyWords : 4000,
    daysPerMonth: saved?.daysPerMonth && saved.daysPerMonth > 0 ? saved.daysPerMonth : 30,
  }
}

function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 小说节点独立窗口是 storyNodes 的唯一编辑方：远端广播可能滞后，不能覆盖本窗口的节点数据。 */
const isStoryNodesWindow =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('win') === 'storynodes'

/** 本窗口刚删除的节点 id：远端旧快照广播回来时不再复活。 */
const locallyRemovedNodeIds = new Set<string>()
/** 上一次已应用的远端广播原文，完全相同的重复广播直接忽略。 */
let lastRemoteRaw = ''

export const useStore = defineStore('inkforge', () => {
  const books = ref<Book[]>([])
  const characters = ref<Character[]>([])
  const relations = ref<CharacterRelation[]>([])
  const outlines = ref<OutlineNode[]>([])
  const sessions = ref<WritingSession[]>([])
  const presets = ref<FormatPreset[]>(mergePresets())
  const currentBookId = ref<string>('')
  const currentChapterId = ref<string>('')
  /** 当前窗口打开着的书籍标签（切换 tab 用），随草稿持久化。 */
  const openTabs = ref<string[]>([])
  const favoriteNames = ref<GeneratedName[]>([])
  const recentNames = ref<GeneratedName[]>([])

  // ---- 书籍关联数据（v2） ----
  const history = ref<ChapterVersion[]>([])
  const inspirations = ref<InspirationNote[]>([])
  const sensitiveWords = ref<string[]>([])
  const sensitiveSourceUrls = ref<string[]>([])
  const pomodoro = ref<PomodoroSettings>(mergePomodoro())
  const feeSettings = ref<FeeSettings>(mergeFeeSettings())
  /** 小说节点：工作台「细纲 + 完成度」，与大纲独立，按书隔离。 */
  const storyNodes = ref<StoryNode[]>([])
  /** 新建章节的编号风格（默认中文「第一章」，可在设置里改为「第1章」）。 */
  const chapterNumberStyle = ref<ChapterNumberStyle>('cn')
  const lastCloudSyncAt = ref(0)

  const syncState = ref<'idle' | 'syncing' | 'success' | 'error'>('idle')
  const statusText = ref('就绪')

  // 自动保存状态：状态栏与同步窗口据此展示
  const autoSaveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const autoSaveAt = ref(0)
  const autoSavePath = ref('')
  /** 草稿是否已从磁盘载入完成：子窗口据此延迟挂载编辑组件，避免空 store 抢跑。 */
  const hydrated = ref(false)

  const currentBook = computed(() => books.value.find((b) => b.id === currentBookId.value) ?? null)
  /** 打开着的书籍（按标签顺序）。 */
  const openBooks = computed(() =>
    openTabs.value
      .map((id) => books.value.find((b) => b.id === id))
      .filter((b): b is Book => !!b)
  )
  const currentChapter = computed(() => {
    if (!currentBook.value) return null
    for (const v of currentBook.value.volumes) {
      const c = v.chapters.find((x) => x.id === currentChapterId.value)
      if (c) return c
    }
    return null
  })
  /** 与当前书籍强关联的人物 / 关系 / 大纲（每本书各自的设定互不串台）。 */
  const bookCharacters = computed(() => characters.value.filter((c) => c.bookId === currentBookId.value))
  const bookRelations = computed(() => relations.value.filter((r) => r.bookId === currentBookId.value))
  const bookOutlines = computed(() => outlines.value.filter((n) => n.bookId === currentBookId.value))
  const bookStoryNodes = computed(() => storyNodes.value.filter((n) => n.bookId === currentBookId.value))

  const totalWords = computed(() => {
    if (!currentBook.value) return 0
    let n = 0
    for (const v of currentBook.value.volumes) for (const c of v.chapters) n += countChineseWords(c.content)
    return n
  })
  const chapterWords = computed(() => (currentChapter.value ? countChineseWords(currentChapter.value.content) : 0))
  /** 预设字数目标与进度。 */
  const targetWords = computed(() => currentBook.value?.targetWords ?? 0)
  const remainingWords = computed(() => Math.max(0, targetWords.value - totalWords.value))
  const bookProgressPct = computed(() =>
    targetWords.value > 0 ? Math.min(100, Math.round((totalWords.value / targetWords.value) * 100)) : 0
  )
  const hasUnsyncedChanges = computed(() => {
    if (!lastCloudSyncAt.value) return true
    for (const b of books.value) {
      for (const v of b.volumes) {
        for (const c of v.chapters) {
          if (c.updatedAt > lastCloudSyncAt.value) return true
        }
      }
    }
    return false
  })

  function ensureCurrent() {
    if (books.value.length === 0) {
      // 空书架：由书架页引导新建；不再自动塞入示例书（用户删光书后应保持为空）
      currentBookId.value = ''
      currentChapterId.value = ''
      openTabs.value = []
      return
    }
    if (!currentBook.value) currentBookId.value = books.value[0].id
    // 清理已不存在的标签，并确保当前书在标签里
    const ids = new Set(books.value.map((b) => b.id))
    openTabs.value = openTabs.value.filter((id) => ids.has(id))
    if (!openTabs.value.includes(currentBookId.value)) openTabs.value.push(currentBookId.value)
    if (currentBook.value && !currentChapter.value) {
      const v = currentBook.value.volumes[0]
      if (v?.chapters[0]) currentChapterId.value = v.chapters[0].id
    }
  }

  // ------------------------------------------------------------------ 书籍（多书 + 标签）

  function createBook(
    title: string,
    author: string,
    options?: { targetWords?: number; genre?: string; description?: string }
  ): Book {
    const id = uid('b')
    const v = makeVolume('第一卷', id, 0, chapterNumberStyle.value)
    const book: Book = {
      id,
      title: title.trim() || '未命名书籍',
      author: author.trim() || '作者',
      genre: options?.genre,
      description: options?.description,
      targetWords: options?.targetWords && options.targetWords > 0 ? Math.round(options.targetWords) : undefined,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      volumes: [v],
    }
    books.value.push(book)
    currentBookId.value = book.id
    currentChapterId.value = v.chapters[0].id
    if (!openTabs.value.includes(book.id)) openTabs.value.push(book.id)
    persist()
    return book
  }

  /** 打开/切换到某本书（同窗口 tab 切换）。 */
  function openBook(id: string) {
    const b = books.value.find((x) => x.id === id)
    if (!b) return
    if (currentBookId.value !== id) {
      const prev = currentBook.value
      if (prev) prev.lastChapterId = currentChapterId.value || undefined
    }
    currentBookId.value = id
    if (!openTabs.value.includes(id)) openTabs.value.push(id)
    let chapId = ''
    if (b.lastChapterId) {
      for (const v of b.volumes) {
        const c = v.chapters.find((x) => x.id === b.lastChapterId)
        if (c) {
          chapId = c.id
          break
        }
      }
    }
    if (!chapId) chapId = b.volumes[0]?.chapters[0]?.id ?? ''
    currentChapterId.value = chapId
    persist()
  }

  /** 关闭标签（不删除书）。若关的是当前书则切到剩余最后一个标签；没有标签则回书架。 */
  function closeBookTab(id: string) {
    openTabs.value = openTabs.value.filter((x) => x !== id)
    if (currentBookId.value === id) {
      const next = openTabs.value[openTabs.value.length - 1]
      if (next) {
        openBook(next)
      } else {
        currentBookId.value = ''
        currentChapterId.value = ''
      }
    }
    persist()
  }

  function updateBook(
    id: string,
    patch: Partial<Pick<Book, 'title' | 'author' | 'targetWords' | 'genre' | 'description'>>
  ) {
    const b = books.value.find((x) => x.id === id)
    if (!b) return
    Object.assign(b, patch)
    b.updatedAt = Date.now()
    persist()
  }

  function deleteBook(id: string) {
    books.value = books.value.filter((b) => b.id !== id)
    characters.value = characters.value.filter((c) => c.bookId !== id)
    relations.value = relations.value.filter((r) => r.bookId !== id)
    outlines.value = outlines.value.filter((n) => n.bookId !== id)
    history.value = history.value.filter((h) => h.bookId !== id)
    inspirations.value = inspirations.value.filter((n) => n.bookId !== id)
    storyNodes.value = storyNodes.value.filter((n) => n.bookId !== id)
    openTabs.value = openTabs.value.filter((t) => t !== id)
    if (currentBookId.value === id) {
      const next = openTabs.value[openTabs.value.length - 1] ?? books.value[0]?.id
      if (next) {
        currentBookId.value = next
        const nb = books.value.find((b) => b.id === next)
        currentChapterId.value = nb?.volumes[0]?.chapters[0]?.id ?? ''
      } else {
        currentBookId.value = ''
        currentChapterId.value = ''
      }
    }
    persist()
  }

  function addVolume(suffix?: string) {
    if (!currentBook.value) return
    const order = currentBook.value.volumes.length
    const tail = (suffix || '').trim().replace(/\s+/g, ' ')
    currentBook.value.volumes.push(
      makeVolume(`第${order + 1}卷${tail ? ` ${tail}` : ''}`, currentBook.value.id, order, chapterNumberStyle.value)
    )
    persist()
  }

  /** 切换新建章节的编号风格（只影响之后新建的章节，不改已有章节标题）。 */
  function setChapterNumberStyle(style: ChapterNumberStyle) {
    chapterNumberStyle.value = style === 'arabic' ? 'arabic' : 'cn'
    persist(180)
  }

  function renameVolume(volumeId: string, title: string) {
    const v = currentBook.value?.volumes.find((x) => x.id === volumeId)
    if (!v) return
    v.title = title
    persist()
  }

  function addChapter(volumeId: string, suffix?: string) {
    const v = currentBook.value?.volumes.find((x) => x.id === volumeId)
    if (!v) return
    const tail = (suffix || '').trim().replace(/\s+/g, ' ')
    const title = `${formatChapterTitle(v.chapters.length + 1, chapterNumberStyle.value)}${tail ? ` ${tail}` : ''}`
    const c = makeChapter(title, volumeId, v.chapters.length)
    v.chapters.push(c)
    currentChapterId.value = c.id
    persist()
  }

  function renameChapter(chapterId: string, title: string) {
    const c = findChapter(chapterId)
    if (c) {
      c.title = title
      c.updatedAt = Date.now()
      persist()
    }
  }

  function deleteChapter(chapterId: string) {
    if (!currentBook.value) return
    for (const v of currentBook.value.volumes) {
      const i = v.chapters.findIndex((c) => c.id === chapterId)
      if (i >= 0) {
        v.chapters.splice(i, 1)
        break
      }
    }
    if (currentChapterId.value === chapterId) {
      const first = currentBook.value.volumes[0]?.chapters[0]
      currentChapterId.value = first ? first.id : ''
    }
    persist()
  }

  function findChapter(id: string): Chapter | null {
    if (!currentBook.value) return null
    for (const v of currentBook.value.volumes) {
      const c = v.chapters.find((x) => x.id === id)
      if (c) return c
    }
    return null
  }

  // ------------------------------------------------------------------ 正文与富文本

  function bookIdOfChapter(c: Chapter): string {
    for (const b of books.value) {
      for (const v of b.volumes) {
        if (v.chapters.some((x) => x.id === c.id)) return b.id
      }
    }
    return currentBookId.value
  }

  /** 更新正文；contentHtml 为空时清掉章节的富文本标记（走纯文本路径）。 */
  function updateContent(content: string, contentHtml?: string) {
    const c = currentChapter.value
    if (!c) return
    const nextHtml = contentHtml === undefined ? undefined : contentHtml || undefined
    if (contentHtml === undefined) {
      // 调用方只关心纯文本：文本未变则视为无改动
      if (c.content === content) return
    } else if (c.content === content && c.contentHtml === nextHtml) {
      return
    }
    maybeAutoSnapshot(c)
    c.content = content
    if (nextHtml) c.contentHtml = nextHtml
    else delete c.contentHtml
    c.updatedAt = Date.now()
    c.rev += 1
    c.hash = contentHash(content)
    const b = currentBook.value
    if (b) b.updatedAt = Date.now()
    persist()
  }

  function formatCurrent(presetId: string, blankBetween: boolean) {
    const c = currentChapter.value
    if (!c) return
    pushVersion(c, '排版前快照')
    const p = presets.value.find((x) => x.id === presetId) ?? DEFAULT_PRESET
    const opt = {
      indentChars: p.bodyIndentChars,
      blankBetweenParagraphs: blankBetween,
      trimTrailingSpace: true,
    }
    if (c.contentHtml && hasInlineFormat(c.contentHtml)) {
      // 保留行内格式（加粗/斜体/下划线/颜色/字体），只重排首行缩进与段间空行
      const r = applyLayoutRich(c.contentHtml, opt)
      c.content = r.content
      if (r.contentHtml && hasInlineFormat(r.contentHtml)) c.contentHtml = r.contentHtml
      else delete c.contentHtml
    } else {
      c.content = applyLayout(c.content, opt)
      delete c.contentHtml
    }
    c.updatedAt = Date.now()
    c.hash = contentHash(c.content)
    c.rev += 1
    persist()
  }

  function addPreset(preset: FormatPreset) {
    presets.value.push(preset)
    persist()
  }

  // ------------------------------------------------------------------ 时光机历史版本

  const SNAPSHOT_INTERVAL = 5 * 60 * 1000
  const lastSnapshotAt = new Map<string, number>()

  function pushVersion(chapter: Chapter, label: string): ChapterVersion | null {
    if (!chapter.content.trim() && !chapter.contentHtml) return null
    const v: ChapterVersion = {
      id: uid('h'),
      chapterId: chapter.id,
      bookId: bookIdOfChapter(chapter),
      content: chapter.content,
      contentHtml: chapter.contentHtml,
      createdAt: Date.now(),
      label,
      words: countChineseWords(chapter.content),
    }
    history.value.push(v)
    lastSnapshotAt.set(chapter.id, v.createdAt)
    // 每章最多保留 40 个版本
    const list = history.value.filter((x) => x.chapterId === chapter.id)
    if (list.length > 40) {
      const drop = new Set(
        list
          .slice()
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(0, list.length - 40)
          .map((x) => x.id)
      )
      history.value = history.value.filter((x) => !drop.has(x.id))
    }
    persist()
    return v
  }

  function maybeAutoSnapshot(chapter: Chapter) {
    const last = lastSnapshotAt.get(chapter.id) ?? 0
    if (Date.now() - last < SNAPSHOT_INTERVAL) return
    if (!chapter.content.trim()) return
    pushVersion(chapter, '自动快照')
  }

  /** 手动为当前章节创建快照。 */
  function snapshotCurrent(label = '手动快照'): ChapterVersion | null {
    const c = currentChapter.value
    if (!c) return null
    return pushVersion(c, label)
  }

  /** 当前章节的历史版本（新→旧）。 */
  const chapterHistory = computed(() =>
    history.value.filter((v) => v.chapterId === currentChapterId.value).sort((a, b) => b.createdAt - a.createdAt)
  )

  function restoreVersion(versionId: string): boolean {
    const v = history.value.find((x) => x.id === versionId)
    const c = currentChapter.value
    if (!v || !c) return false
    pushVersion(c, '恢复前快照')
    c.content = v.content
    if (v.contentHtml) c.contentHtml = v.contentHtml
    else delete c.contentHtml
    c.updatedAt = Date.now()
    c.rev += 1
    c.hash = contentHash(c.content)
    persist()
    return true
  }

  function removeVersion(versionId: string) {
    history.value = history.value.filter((x) => x.id !== versionId)
    persist()
  }

  // ------------------------------------------------------------------ 人物与关系（按书隔离）

  function addCharacter(name: string): Character | null {
    if (!currentBook.value) return null
    const palette = ['#4f7cff', '#e05a5a', '#3aa675', '#b06ad4', '#d99a2b', '#2c9bb5']
    const c: Character = {
      id: uid('ch'),
      bookId: currentBook.value.id,
      name,
      color: palette[bookCharacters.value.length % palette.length],
      aliases: [],
    }
    characters.value.push(c)
    persist()
    return c
  }

  function updateCharacter(id: string, patch: Partial<Character>) {
    const c = characters.value.find((x) => x.id === id)
    if (!c) return
    Object.assign(c, patch)
    persist()
  }

  function removeCharacter(id: string) {
    const target = characters.value.find((c) => c.id === id)
    if (!target) return
    characters.value = characters.value.filter((c) => c.id !== id)
    relations.value = relations.value.filter((r) => r.from !== id && r.to !== id)
    persist()
  }

  function addRelation(from: string, to: string, kind: CharacterRelation['kind'], label: string) {
    if (!currentBook.value || !from || !to || from === to) return null
    const r: CharacterRelation = {
      id: uid('r'),
      bookId: currentBook.value.id,
      from,
      to,
      kind,
      label: label || kind,
    }
    relations.value.push(r)
    persist()
    return r
  }

  function updateRelation(id: string, patch: Partial<Pick<CharacterRelation, 'kind' | 'label' | 'note'>>) {
    const r = relations.value.find((x) => x.id === id)
    if (!r) return
    Object.assign(r, patch)
    persist()
  }

  function removeRelation(id: string) {
    relations.value = relations.value.filter((r) => r.id !== id)
    persist()
  }

  // ------------------------------------------------------------------ 大纲（按书隔离）

  function addOutline(parentId: string | null, title: string): OutlineNode {
    if (!currentBook.value) {
      return {
        id: '',
        bookId: '',
        parentId,
        title,
        content: '',
        order: 0,
        collapsed: false,
        colorIndex: 0,
        children: [],
      }
    }
    const siblings = outlines.value.filter((n) => n.parentId === parentId && n.bookId === currentBook.value!.id)
    const node: OutlineNode = {
      id: uid('o'),
      bookId: currentBook.value.id,
      parentId,
      title,
      content: '',
      order: siblings.length,
      collapsed: false,
      colorIndex: siblings.length % 6,
      children: [],
    }
    outlines.value.push(node)
    persist()
    return node
  }

  function removeOutline(id: string) {
    const remove = new Set([id])
    let grew = true
    while (grew) {
      grew = false
      for (const n of outlines.value) {
        if (n.parentId && remove.has(n.parentId) && !remove.has(n.id)) {
          remove.add(n.id)
          grew = true
        }
      }
    }
    outlines.value = outlines.value.filter((n) => !remove.has(n.id))
    persist()
  }

  function toggleOutline(id: string) {
    const n = outlines.value.find((x) => x.id === id)
    if (!n) return
    n.collapsed = !n.collapsed
    persist()
  }

  /** 批量展开/收起全部大纲节点（只影响当前书；思维导图与大纲视图共用折叠状态）。 */
  function setAllOutlineCollapsed(collapsed: boolean) {
    for (const n of bookOutlines.value) n.collapsed = collapsed
    persist()
  }

  function updateOutline(id: string, patch: Partial<OutlineNode>) {
    const n = outlines.value.find((x) => x.id === id)
    if (n) Object.assign(n, patch)
    persist()
  }

  /** 同一父节点下拖拽排序：把 dragId 放到 targetId 的前/后，并重排 order。 */
  function reorderOutline(dragId: string, targetId: string, pos: 'before' | 'after'): boolean {
    const drag = outlines.value.find((n) => n.id === dragId)
    const target = outlines.value.find((n) => n.id === targetId)
    if (!drag || !target || drag.id === target.id) return false
    if (drag.parentId !== target.parentId) return false
    const sibs = outlines.value
      .filter((n) => n.parentId === target.parentId && n.bookId === drag.bookId)
      .sort((a, b) => a.order - b.order)
    const without = sibs.filter((n) => n.id !== dragId)
    const idx = without.findIndex((n) => n.id === targetId)
    if (idx < 0) return false
    without.splice(pos === 'before' ? idx : idx + 1, 0, drag)
    without.forEach((n, i) => (n.order = i))
    persist()
    return true
  }

  function isOutlineDescendant(ancestorId: string, nodeId: string): boolean {
    let cur = outlines.value.find((n) => n.id === nodeId)
    let guard = 0
    while (cur && cur.parentId && guard++ < 2000) {
      if (cur.parentId === ancestorId) return true
      cur = outlines.value.find((n) => n.id === cur!.parentId)
    }
    return false
  }

  /** 跨分支移动（需二次确认后调用）：把 dragId 移动到 newParentId 的子节点末尾。 */
  function reparentOutline(dragId: string, newParentId: string | null): boolean {
    const drag = outlines.value.find((n) => n.id === dragId)
    if (!drag) return false
    if (newParentId) {
      if (newParentId === dragId || isOutlineDescendant(dragId, newParentId)) return false
      const np = outlines.value.find((n) => n.id === newParentId)
      if (!np || np.bookId !== drag.bookId) return false
    }
    drag.parentId = newParentId
    const sibs = outlines.value
      .filter((n) => n.parentId === newParentId && n.bookId === drag.bookId)
      .sort((a, b) => a.order - b.order)
    const without = sibs.filter((n) => n.id !== dragId)
    without.push(drag)
    without.forEach((n, i) => (n.order = i))
    persist()
    return true
  }

  // ------------------------------------------------------------------ 灵感随笔

  const bookInspirations = computed(() =>
    inspirations.value
      .filter((n) => n.bookId === currentBookId.value)
      .slice()
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  )

  function addInspiration(title = '', content = '', tags: string[] = []): InspirationNote | null {
    if (!currentBookId.value) return null
    const now = Date.now()
    const cleanTags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean))).slice(0, 8)
    const n: InspirationNote = {
      id: uid('n'),
      bookId: currentBookId.value,
      title,
      content,
      tags: cleanTags,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    }
    inspirations.value.push(n)
    persist()
    return n
  }

  function updateInspiration(id: string, patch: Partial<Pick<InspirationNote, 'title' | 'content' | 'tags' | 'pinned'>>) {
    const n = inspirations.value.find((x) => x.id === id)
    if (!n) return
    Object.assign(n, patch)
    n.updatedAt = Date.now()
    persist()
  }

  function removeInspiration(id: string) {
    inspirations.value = inspirations.value.filter((n) => n.id !== id)
    persist()
  }

  // ------------------------------------------------------------------ 敏感词

  const allSensitiveWords = computed(() => Array.from(new Set([...BUILTIN_SENSITIVE_WORDS, ...sensitiveWords.value])))

  function addSensitiveWords(words: string[]): number {
    const existing = new Set(allSensitiveWords.value)
    let added = 0
    for (const raw of words) {
      const w = raw.trim()
      if (!w || existing.has(w)) continue
      existing.add(w)
      sensitiveWords.value.push(w)
      added++
    }
    if (added > 0) persist()
    return added
  }

  function removeSensitiveWord(word: string) {
    sensitiveWords.value = sensitiveWords.value.filter((w) => w !== word)
    persist()
  }

  function setSensitiveSourceUrls(urls: string[]) {
    sensitiveSourceUrls.value = Array.from(new Set(urls.map((u) => u.trim()).filter(Boolean)))
    persist()
  }

  // ------------------------------------------------------------------ 番茄钟 & 稿费

  function updatePomodoroSettings(patch: Partial<Pick<PomodoroSettings, 'focusMin' | 'breakMin'>>) {
    Object.assign(pomodoro.value, patch)
    persist()
  }

  /** 记一次完成的番茄（专注分钟数）。 */
  function recordPomodoro(minutes: number) {
    const key = todayKey()
    const rec = pomodoro.value.records.find((r) => r.date === key)
    if (rec) {
      rec.count += 1
      rec.minutes += minutes
    } else {
      pomodoro.value.records.push({ date: key, count: 1, minutes })
    }
    if (pomodoro.value.records.length > 120) {
      pomodoro.value.records = pomodoro.value.records.slice(-120)
    }
    persist()
  }

  const pomodoroToday = computed(() => {
    const rec = pomodoro.value.records.find((r) => r.date === todayKey())
    return rec ? { count: rec.count, minutes: rec.minutes } : { count: 0, minutes: 0 }
  })

  function updateFeeSettings(patch: Partial<FeeSettings>) {
    Object.assign(feeSettings.value, patch)
    persist()
  }

  // ------------------------------------------------------------------ 取名器收藏 / 随手记

  function rollNames(
    category: NameCategoryId | string = 'person',
    subCategory?: string,
    gender: 'm' | 'f' | 'n' = 'n',
    count = 6
  ): GeneratedName[] {
    return generateNameBatch(count, { category, subCategory, gender })
  }

  function rollName(gender: 'm' | 'f' | 'n' = 'n', count = 6): GeneratedName[] {
    return generateNameBatch(count, { category: 'person', subCategory: gender, gender })
  }

  function setRecentNames(names: GeneratedName[]) {
    recentNames.value = names
  }

  function toggleFavorite(n: GeneratedName) {
    const i = favoriteNames.value.findIndex((x) => x.full === n.full)
    if (i >= 0) favoriteNames.value.splice(i, 1)
    else favoriteNames.value.push(n)
    persist()
  }

  // ------------------------------------------------------------------ 小说节点（细纲 + 重要内容清单）

  /** 当前章节所在卷；找不到时为 undefined（未分卷）。 */
  function currentVolumeId(): string | undefined {
    const b = currentBook.value
    if (!b) return undefined
    for (const v of b.volumes) {
      if (v.chapters.some((c) => c.id === currentChapterId.value)) return v.id
    }
    return undefined
  }

  function addStoryNode(input?: {
    title?: string
    summary?: string
    /** 传 null 明确未分卷；不传则默认取当前章节所在卷 */
    volumeId?: string | null
    /** 关联章节（可多选） */
    chapterIds?: string[]
    /** 来自某个大纲节点的一键转换（用于避免重复转换） */
    sourceOutlineId?: string
  }): StoryNode | null {
    const b = currentBook.value
    if (!b) return null
    let volumeId: string | undefined
    if (input && 'volumeId' in input) {
      volumeId =
        input.volumeId && b.volumes.some((v) => v.id === input.volumeId) ? input.volumeId : undefined
    } else {
      volumeId = currentVolumeId()
    }
    const sameGroup = storyNodes.value.filter(
      (n) => n.bookId === b.id && (n.volumeId ?? '') === (volumeId ?? '')
    )
    const order = sameGroup.reduce((m, n) => Math.max(m, n.order), -1) + 1
    const now = Date.now()
    const linkedIds = Array.from(
      new Set((input?.chapterIds ?? []).filter((id) => typeof id === 'string' && !!findChapter(id)))
    )
    const node: StoryNode = {
      id: uid('sn'),
      bookId: b.id,
      volumeId,
      title: input?.title?.trim() || `新节点 ${bookStoryNodes.value.length + 1}`,
      summary: input?.summary ?? '',
      keyPoints: [],
      links: [],
      order,
      ...(linkedIds.length ? { chapterIds: linkedIds } : {}),
      ...(input?.sourceOutlineId ? { sourceOutlineId: input.sourceOutlineId } : {}),
      createdAt: now,
      updatedAt: now,
    }
    storyNodes.value.push(node)
    persist(180)
    return node
  }

  function updateStoryNode(
    id: string,
    patch: Partial<
      Pick<
        StoryNode,
        | 'title'
        | 'summary'
        | 'volumeId'
        | 'dueDate'
        | 'chapterIds'
        | 'plannedWords'
        | 'manualDone'
        | 'tags'
        | 'order'
      >
    >
  ) {
    const n = storyNodes.value.find((x) => x.id === id)
    if (!n) return
    if ('volumeId' in patch) {
      if (patch.volumeId && !currentBook.value?.volumes.some((v) => v.id === patch.volumeId)) {
        delete patch.volumeId
      }
      if (patch.volumeId === undefined) delete n.volumeId
      else if (patch.volumeId) n.volumeId = patch.volumeId
    }
    if ('chapterIds' in patch) {
      const ids = Array.from(
        new Set(
          (Array.isArray(patch.chapterIds) ? patch.chapterIds : []).filter(
            (id) => typeof id === 'string' && !!findChapter(id)
          )
        )
      )
      if (ids.length) n.chapterIds = ids
      else delete n.chapterIds
    }
    if ('dueDate' in patch) {
      if (!patch.dueDate) delete n.dueDate
      else n.dueDate = patch.dueDate
    }
    if (patch.title !== undefined) n.title = patch.title
    if (patch.summary !== undefined) n.summary = patch.summary
    if (patch.plannedWords !== undefined) {
      if (!patch.plannedWords || patch.plannedWords <= 0) delete n.plannedWords
      else n.plannedWords = Math.round(patch.plannedWords)
    }
    if (patch.manualDone !== undefined) n.manualDone = patch.manualDone
    if (patch.tags !== undefined) n.tags = patch.tags
    if (patch.order !== undefined) n.order = patch.order
    n.updatedAt = Date.now()
    persist(350)
  }

  function removeStoryNode(id: string) {
    if (isStoryNodesWindow) locallyRemovedNodeIds.add(id)
    storyNodes.value = storyNodes.value.filter((n) => n.id !== id)
    persist(180)
  }

  /**
   * 拖动小说节点排序：同卷内重排，或跨卷（含「未分卷」）移动到目标节点所在卷并插入到目标前/后。
   * 跨卷时节点的 volumeId 一并变更。
   */
  function moveStoryNode(dragId: string, targetId: string, pos: 'before' | 'after'): boolean {
    const b = currentBook.value
    if (!b) return false
    const drag = storyNodes.value.find((n) => n.id === dragId && n.bookId === b.id)
    const target = storyNodes.value.find((n) => n.id === targetId && n.bookId === b.id)
    if (!drag || !target || drag.id === target.id) return false
    const validVol = (id?: string) =>
      id && b.volumes.some((v) => v.id === id) ? id : undefined
    const tVol = validVol(target.volumeId)
    const dVol = validVol(drag.volumeId)
    const group = (vid?: string) =>
      storyNodes.value
        .filter((n) => n.bookId === b.id && validVol(n.volumeId) === vid)
        .sort((x, y) => x.order - y.order || x.createdAt - y.createdAt)

    // 目标卷组（不含被拖节点），保持既有相对顺序
    const targetGroup = group(tVol).filter((n) => n.id !== dragId)
    if (dVol !== tVol) {
      if (tVol) drag.volumeId = tVol
      else delete drag.volumeId
    }
    const idx = targetGroup.findIndex((n) => n.id === targetId)
    if (idx < 0) return false
    targetGroup.splice(pos === 'before' ? idx : idx + 1, 0, drag)
    targetGroup.forEach((n, i) => (n.order = i))
    if (dVol !== tVol) {
      // 原卷组重排，去掉移动后留下的空洞 order
      group(dVol).forEach((n, i) => (n.order = i))
    }
    drag.updatedAt = Date.now()
    persist(180)
    return true
  }

  /**
   * 大纲节点 → 小说节点：标题与补充内容转为节点标题与细纲，默认未分卷。
   * 同一大纲节点已转换过则返回 existed，不重复创建。
   */
  function convertOutlineToStoryNode(outlineId: string): {
    ok: boolean
    existed?: boolean
    node?: StoryNode
    error?: string
  } {
    const b = currentBook.value
    if (!b) return { ok: false, error: '请先打开一本书' }
    const outline = outlines.value.find((n) => n.id === outlineId && n.bookId === b.id)
    if (!outline) return { ok: false, error: '未找到对应的大纲节点' }
    const existed = storyNodes.value.find(
      (n) => n.bookId === b.id && n.sourceOutlineId === outlineId
    )
    if (existed) return { ok: false, existed: true, node: existed }
    const draft = outlineToStoryDraft(outline)
    const node = addStoryNode({
      title: draft.title,
      summary: draft.summary,
      volumeId: null,
      sourceOutlineId: outlineId,
    })
    if (!node) return { ok: false, error: '创建小说节点失败' }
    return { ok: true, node }
  }

  /**
   * 小说节点 → 大纲节点（根节点）：标题、细纲、重要内容、关联设定整理为大纲补充内容。
   * 同一小说节点已转换过则返回 existed，不重复创建。
   */
  function convertStoryNodeToOutline(nodeId: string): {
    ok: boolean
    existed?: boolean
    outline?: OutlineNode
    error?: string
  } {
    const b = currentBook.value
    if (!b) return { ok: false, error: '请先打开一本书' }
    const node = storyNodes.value.find((n) => n.id === nodeId && n.bookId === b.id)
    if (!node) return { ok: false, error: '未找到对应的小说节点' }
    const existed = outlines.value.find(
      (n) => n.bookId === b.id && n.sourceStoryNodeId === nodeId
    )
    if (existed) return { ok: false, existed: true, outline: existed }
    const draft = storyNodeToOutlineDraft(node)
    const roots = outlines.value.filter((n) => n.parentId === null && n.bookId === b.id)
    const order = roots.reduce((m, n) => Math.max(m, n.order + 1), 0)
    const outline: OutlineNode = {
      id: uid('o'),
      bookId: b.id,
      parentId: null,
      title: draft.title,
      content: draft.content,
      order,
      collapsed: false,
      colorIndex: order % 6,
      children: [],
      sourceStoryNodeId: nodeId,
    }
    outlines.value.push(outline)
    persist(180)
    return { ok: true, outline }
  }

  function addKeyPoint(nodeId: string, text: string, keywords?: string[]): StoryNodeKeyPoint | null {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    const t = text.trim()
    if (!n || !t) return null
    const kws = (keywords ?? []).map((k) => k.trim()).filter(Boolean)
    const kp: StoryNodeKeyPoint = {
      id: uid('kp'),
      text: t,
      done: false,
    }
    if (kws.length) kp.keywords = kws
    n.keyPoints.push(kp)
    // 有重要内容清单后，完成度以清单为准
    if (n.manualDone) delete n.manualDone
    n.updatedAt = Date.now()
    persist(180)
    return kp
  }

  function updateKeyPoint(
    nodeId: string,
    kpId: string,
    patch: Partial<Pick<StoryNodeKeyPoint, 'text' | 'keywords' | 'done'>>
  ) {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    const kp = n?.keyPoints.find((k) => k.id === kpId)
    if (!n || !kp) return
    // 文本由编辑方实时写入（允许输入过程中的空/半成品），收尾规范化（trim/空值兜底）放在组件 change 事件
    if (patch.text !== undefined) kp.text = patch.text
    if (patch.keywords !== undefined) {
      const kws = patch.keywords.map((k) => k.trim()).filter(Boolean)
      if (kws.length) kp.keywords = kws
      else delete kp.keywords
    }
    if (patch.done !== undefined) {
      kp.done = !!patch.done
      if (kp.done) kp.doneAt = Date.now()
      else delete kp.doneAt
    }
    n.updatedAt = Date.now()
    persist(180)
  }

  function removeKeyPoint(nodeId: string, kpId: string) {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    if (!n) return
    n.keyPoints = n.keyPoints.filter((k) => k.id !== kpId)
    n.updatedAt = Date.now()
    persist(180)
  }

  /** 勾选/取消节点完成：有重要内容时全部勾选/取消，否则改 manualDone。 */
  function setStoryNodeCompleted(nodeId: string, done: boolean) {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    if (!n) return
    if (n.keyPoints.length > 0) {
      for (const kp of n.keyPoints) {
        kp.done = done
        if (done) kp.doneAt = Date.now()
        else delete kp.doneAt
      }
    } else {
      if (done) n.manualDone = true
      else delete n.manualDone
    }
    n.updatedAt = Date.now()
    persist(180)
  }

  /** 采纳本地关键词检测结果：把命中的重要内容标记为已写（不取消其它勾选）。 */
  function markKeyPointsDone(nodeId: string, kpIds: string[]) {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    if (!n) return
    const set = new Set(kpIds)
    for (const kp of n.keyPoints) {
      if (set.has(kp.id) && !kp.done) {
        kp.done = true
        kp.doneAt = Date.now()
      }
    }
    n.updatedAt = Date.now()
    persist(180)
  }

  function addNodeLink(
    nodeId: string,
    kind: StoryNodeLinkKind,
    name: string,
    note?: string
  ): StoryNodeLink | null {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    const t = name.trim()
    if (!n || !t) return null
    const link: StoryNodeLink = { id: uid('nl'), kind, name: t }
    if (note?.trim()) link.note = note.trim()
    if (kind === 'foreshadow') link.resolved = false
    n.links.push(link)
    n.updatedAt = Date.now()
    persist(180)
    return link
  }

  function updateNodeLink(
    nodeId: string,
    linkId: string,
    patch: Partial<Pick<StoryNodeLink, 'kind' | 'name' | 'note' | 'resolved'>>
  ) {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    const link = n?.links.find((l) => l.id === linkId)
    if (!n || !link) return
    Object.assign(link, patch)
    if ('note' in patch && !patch.note) delete link.note
    n.updatedAt = Date.now()
    persist(180)
  }

  function removeNodeLink(nodeId: string, linkId: string) {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    if (!n) return
    n.links = n.links.filter((l) => l.id !== linkId)
    n.updatedAt = Date.now()
    persist(180)
  }

  /** 累计节点写作时长（毫秒）。 */
  function addNodeWritingMs(nodeId: string, ms: number) {
    const n = storyNodes.value.find((x) => x.id === nodeId)
    if (!n || !(ms > 0)) return
    n.writingMs = (n.writingMs ?? 0) + Math.round(ms)
    persist(180)
  }

  // ------------------------------------------------------------------ AI 润色应用与原文副本

  /** 局部润色前把当前章节存入时光机（返回是否创建了快照）。 */
  function snapshotAiPolish(label = 'AI 局部润色前'): boolean {
    const c = currentChapter.value
    if (!c) return false
    return !!pushVersion(c, label)
  }

  /**
   * 应用整章润色：必须保留原文副本。
   * 1) 先把原稿存入时光机（「AI 润色前原稿」）；
   * 2) 在同卷紧邻位置创建原稿副本章节（原标题 +「（润色前原稿）」，保留原富文本）；
   * 3) 再把当前章替换为润色后的纯文本。
   */
  function applyChapterPolish(revised: string): { ok: boolean; error?: string; copyTitle?: string } {
    const c = currentChapter.value
    const book = currentBook.value
    if (!c || !book) return { ok: false, error: '没有打开的章节' }
    const next = (revised || '').replace(/\r\n/g, '\n').trim()
    if (!next) return { ok: false, error: '润色结果为空，无法替换' }
    if (next === c.content) return { ok: false, error: '润色结果与原文完全相同，无需替换' }
    // 1) 时光机快照
    pushVersion(c, 'AI 润色前原稿')
    // 2) 同卷原稿副本
    let vol: Volume | undefined
    let idx = -1
    for (const v of book.volumes) {
      const i = v.chapters.findIndex((x) => x.id === c.id)
      if (i >= 0) {
        vol = v
        idx = i
        break
      }
    }
    let copyTitle = ''
    if (vol) {
      const base = `${c.title}（润色前原稿）`
      let title = base
      let n = 2
      while (vol.chapters.some((x) => x.title === title)) title = `${base} ${n++}`
      const copy = makeChapter(title, vol.id, c.order + 1)
      copy.content = c.content
      if (c.contentHtml) copy.contentHtml = c.contentHtml
      copy.updatedAt = Date.now()
      copy.rev = 1
      copy.hash = contentHash(copy.content)
      vol.chapters.splice(idx + 1, 0, copy)
      vol.chapters.forEach((ch, i) => {
        ch.order = i
      })
      copyTitle = title
    }
    // 3) 替换当前章为润色稿
    c.content = next
    delete c.contentHtml
    c.updatedAt = Date.now()
    c.rev += 1
    c.hash = contentHash(next)
    book.updatedAt = Date.now()
    persist(120)
    return { ok: true, copyTitle }
  }

  // ------------------------------------------------------------------ AI 续写（确认追加 / 未确认保存副本）

  interface LocatedChapter {
    book: Book
    volume: Volume
    chapter: Chapter
    index: number
  }

  /** 跨书定位章节：续写的确认/保存副本以弹窗打开时的章节为准，不依赖当前选中的书或章节。 */
  function locateChapter(chapterId: string): LocatedChapter | null {
    for (const book of books.value) {
      for (const volume of book.volumes) {
        const index = volume.chapters.findIndex((c) => c.id === chapterId)
        if (index >= 0) return { book, volume, chapter: volume.chapters[index], index }
      }
    }
    return null
  }

  /** 把续写文本接在原文末尾（各自规范化换行与首尾空白；原文为空时只保留续写）。 */
  function appendContinueText(base: string, continued: string): string {
    const b = (base || '').replace(/\r\n?/g, '\n').trimEnd()
    const c = (continued || '').replace(/\r\n?/g, '\n').trim()
    if (!c) return b
    return b ? `${b}\n${c}` : c
  }

  /** 给带行内格式的章节 HTML 末尾追加续写段落（保留原有格式；逐行转义后以 <br> 连接）。 */
  function appendContinueHtml(html: string, continued: string): string {
    const text = (continued || '').replace(/\r\n?/g, '\n').trim()
    if (!text) return html
    return `${html}${html ? '<br>' : ''}${plainToHtml(text)}`
  }

  /**
   * 确认 AI 续写：把续写追加到指定章节正文末尾，原内容不动。
   * 追加前把原稿存入时光机（「AI 续写前」）；章节若带富文本格式，同步追加 HTML 段落。
   */
  function applyChapterContinue(
    chapterId: string,
    continued: string
  ): { ok: boolean; error?: string; appendedChars?: number; totalChars?: number } {
    const hit = locateChapter(chapterId)
    if (!hit) return { ok: false, error: '找不到对应章节（可能已被删除），无法追加；可先关闭窗口保存为副本' }
    const cont = (continued || '').replace(/\r\n?/g, '\n').trim()
    if (!cont) return { ok: false, error: '续写内容为空，无法追加' }
    const c = hit.chapter
    const cur = (c.content || '').replace(/\r\n?/g, '\n').trimEnd()
    const next = appendContinueText(cur, cont)
    if (!next || next === cur) return { ok: false, error: '续写内容为空，无法追加' }
    pushVersion(c, 'AI 续写前')
    if (c.contentHtml) c.contentHtml = appendContinueHtml(c.contentHtml, cont)
    c.content = next
    c.updatedAt = Date.now()
    c.rev += 1
    c.hash = contentHash(next)
    hit.book.updatedAt = Date.now()
    persist(120)
    return { ok: true, appendedChars: cont.length, totalChars: next.length }
  }

  /**
   * 关闭续写窗口（未确认追加）时保存副本：
   * 在同卷原章节之后新增「原标题（AI续写）」章节，内容为 原文 + 当前续写；不改动原章节。
   */
  function saveContinueCopy(
    chapterId: string,
    continued: string
  ): { ok: boolean; error?: string; title?: string; copyId?: string } {
    const hit = locateChapter(chapterId)
    if (!hit) return { ok: false, error: '找不到对应章节（可能已被删除），无法保存续写副本' }
    const cont = (continued || '').replace(/\r\n?/g, '\n').trim()
    if (!cont) return { ok: false, error: '没有可保存的续写内容' }
    const c = hit.chapter
    const vol = hit.volume
    const base = `${c.title}（AI续写）`
    let title = base
    let n = 2
    while (vol.chapters.some((x) => x.title === title)) title = `${base} ${n++}`
    const copy = makeChapter(title, vol.id, hit.index + 1)
    const merged = appendContinueText(c.content, cont)
    copy.content = merged
    if (c.contentHtml) copy.contentHtml = appendContinueHtml(c.contentHtml, cont)
    copy.updatedAt = Date.now()
    copy.rev = 1
    copy.hash = contentHash(merged)
    vol.chapters.splice(hit.index + 1, 0, copy)
    vol.chapters.forEach((ch, i) => {
      ch.order = i
    })
    hit.book.updatedAt = Date.now()
    persist(120)
    return { ok: true, title, copyId: copy.id }
  }

  // ------------------------------------------------------------------ 序列化 / 自动保存

  function serialize(): ProjectData {
    return {
      version: 2,
      books: books.value,
      characters: characters.value,
      relations: relations.value,
      outlines: outlines.value.map(({ children, ...n }) => n as OutlineNode),
      sessions: sessions.value,
      presets: presets.value,
      favoriteNames: favoriteNames.value,
      currentBookId: currentBookId.value || undefined,
      currentChapterId: currentChapterId.value || undefined,
      openTabs: openTabs.value,
      history: history.value,
      inspirations: inspirations.value,
      sensitiveWords: sensitiveWords.value,
      sensitiveSourceUrls: sensitiveSourceUrls.value,
      pomodoro: pomodoro.value,
      feeSettings: feeSettings.value,
      lastCloudSyncAt: lastCloudSyncAt.value || undefined,
      storyNodes: storyNodes.value,
      chapterNumberStyle: chapterNumberStyle.value,
    }
  }

  // ---- 自动保存（写入应用目录 drafts/autosave.json）----
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  async function persistNow(): Promise<void> {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    // 尚未完成草稿加载时不允许写入，避免用空状态覆盖磁盘上的数据
    if (!hydrated.value) return
    autoSaveState.value = 'saving'
    try {
      const payload = JSON.stringify(serialize())
      const r = await window.inkforge?.saveProject(payload)
      if (!r || r.ok === false) {
        autoSaveState.value = 'error'
        return
      }
      autoSaveAt.value = r.savedAt || Date.now()
      if (r.path) autoSavePath.value = r.path
      autoSaveState.value = 'saved'
    } catch {
      autoSaveState.value = 'error'
    }
  }

  function persist(delayMs = 650): void {
    if (!hydrated.value) return
    autoSaveState.value = 'saving'
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void persistNow()
    }, delayMs)
  }

  async function flushPersist(): Promise<void> {
    await persistNow()
  }

  /**
   * 同步落盘：窗口关闭/卸载（beforeunload）时调用。
   * 用同步 IPC 确保进程退出前写入完成，避免异步写入被退出打断。
   */
  function flushPersistSync(): void {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (!hydrated.value) return
    try {
      const payload = JSON.stringify(serialize())
      const r = window.inkforge?.saveProjectSync?.(payload)
      if (r && r.ok) {
        autoSaveState.value = 'saved'
        autoSaveAt.value = r.savedAt || Date.now()
        if (r.path) autoSavePath.value = r.path
        return
      }
    } catch {
      /* 同步通道不可用时退回异步保存 */
    }
    void persistNow()
  }

  /**
   * 应用来自其它窗口/磁盘的更新，不触发回写，避免窗口间循环广播。
   * remote=true 表示来自其它窗口的广播：小说节点窗口保留本地节点数据（本窗口是唯一编辑方，远端快照可能滞后）。
   */
  function applySerialized(raw: string, opts?: { remote?: boolean }): void {
    try {
      if (opts?.remote && raw === lastRemoteRaw) return
      const d = JSON.parse(raw) as ProjectData
      // 若本窗口当前章节存在比远端更新的未落盘修改，合并时保留本地正文，避免多窗口并发覆盖正在输入的内容
      const local = currentChapter.value
      const localSnap = local
        ? { id: local.id, content: local.content, updatedAt: local.updatedAt, rev: local.rev, hash: local.hash }
        : null
      books.value = d.books ?? []
      characters.value = d.characters ?? []
      relations.value = d.relations ?? []
      outlines.value = (d.outlines ?? []).map((n) => ({ ...n, children: [] }))
      sessions.value = d.sessions ?? []
      presets.value = mergePresets(d.presets)
      favoriteNames.value = d.favoriteNames ?? []
      history.value = d.history ?? []
      inspirations.value = d.inspirations ?? []
      sensitiveWords.value = d.sensitiveWords ?? []
      sensitiveSourceUrls.value = d.sensitiveSourceUrls ?? []
      pomodoro.value = mergePomodoro(d.pomodoro)
      feeSettings.value = mergeFeeSettings(d.feeSettings)
      chapterNumberStyle.value = d.chapterNumberStyle === 'arabic' ? 'arabic' : 'cn'
      const incomingNodes = (d.storyNodes ?? []).map((n) => {
        // 旧数据 migration：单选 chapterId → 多选 chapterIds（保留旧字段兼容但不再写回）
        const raw = { ...n } as StoryNode & { chapterId?: string; chapterIds?: unknown }
        const legacyId = typeof raw.chapterId === 'string' ? raw.chapterId : ''
        delete raw.chapterId
        const ids = Array.isArray(raw.chapterIds)
          ? raw.chapterIds.filter((x): x is string => typeof x === 'string')
          : legacyId
            ? [legacyId]
            : []
        const unique = Array.from(new Set(ids))
        if (unique.length) raw.chapterIds = unique
        else delete raw.chapterIds
        return {
          ...raw,
          keyPoints: Array.isArray(raw.keyPoints) ? raw.keyPoints : [],
          links: Array.isArray(raw.links) ? raw.links : [],
        }
      })
      if (opts?.remote && isStoryNodesWindow) {
        // 小说节点窗口是节点的主要编辑方：远端快照不覆盖本地已有节点，
        // 只合并其它窗口新建的节点（例如大纲窗口「转为小说节点」）。
        const localIds = new Set(storyNodes.value.map((n) => n.id))
        for (const n of incomingNodes) {
          if (locallyRemovedNodeIds.has(n.id)) continue
          if (!localIds.has(n.id)) {
            storyNodes.value.push(n)
            localIds.add(n.id)
          }
        }
        // 本地有比远端快照更新的节点（或远端暂缺本地新节点）时，安排一次写盘把本地版本写回，
        // 避免主窗口随后保存的旧快照把磁盘与主窗口内存里的节点改回旧值。
        const remoteById = new Map(incomingNodes.map((n) => [n.id, n]))
        const localAhead = storyNodes.value.some((n) => {
          const r = remoteById.get(n.id)
          return !r || (n.updatedAt || 0) > (r.updatedAt || 0)
        })
        // 远端快照里还带着本窗口已删除的节点（旧快照）时也要写回，避免删除被覆盖
        const remoteHasRemoved = incomingNodes.some((n) => locallyRemovedNodeIds.has(n.id))
        if (localAhead || remoteHasRemoved) persist(300)
      } else {
        storyNodes.value = incomingNodes
      }
      lastCloudSyncAt.value = d.lastCloudSyncAt ?? 0
      openTabs.value = (d.openTabs ?? []).filter((id) => books.value.some((b) => b.id === id))
      // 跟随保存方（主窗口）的当前书与章节，保证独立窗口操作的是同一本书
      if (d.currentBookId && books.value.some((b) => b.id === d.currentBookId)) {
        currentBookId.value = d.currentBookId
      }
      if (d.currentChapterId) currentChapterId.value = d.currentChapterId
      if (opts?.remote) lastRemoteRaw = raw
      if (localSnap) {
        for (const b of books.value) {
          for (const v of b.volumes) {
            for (const c of v.chapters) {
              if (c.id === localSnap.id && localSnap.updatedAt > c.updatedAt) {
                c.content = localSnap.content
                c.updatedAt = localSnap.updatedAt
                c.rev = Math.max(c.rev, localSnap.rev)
                c.hash = localSnap.hash
              }
            }
          }
        }
      }
      ensureCurrent()
    } catch {
      /* 忽略损坏数据 */
    }
  }

  async function hydrate() {
    try {
      const r = await window.inkforge?.loadProject()
      if (r?.ok && r.data) {
        applySerialized(r.data)
        if (r.path) autoSavePath.value = r.path
        autoSaveState.value = 'saved'
        // 首次载入不代表刚保存，显示为已载入草稿而非具体时刻
        autoSaveAt.value = 0
      } else if (r && 'missing' in r && r.missing) {
        // 首次使用（磁盘上还没有任何草稿）：放一本示例书，之后由书架管理
        const demo = demoBook()
        books.value.push(demo)
        currentBookId.value = demo.id
        currentChapterId.value = demo.volumes[0].chapters[0].id
        openTabs.value = [demo.id]
      } else {
        ensureCurrent()
      }
    } catch {
      ensureCurrent()
    }
    const pathInfo = await window.inkforge?.draftsPath?.()
    if (pathInfo?.file) autoSavePath.value = pathInfo.file
    hydrated.value = true
  }

  // ------------------------------------------------------------------ 导出

  async function exportChapter(presetId?: string): Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }> {
    const c = currentChapter.value
    if (!c) return { ok: false, error: '没有打开的章节' }
    try {
      const p =
        presets.value.find((x) => x.id === presetId) ??
        presets.value.find((x) => x.id === 'default') ??
        presets.value[0]
      const bytes = await buildChapterDocx(c, p)
      const r = await window.inkforge?.exportDocx(bytes, c.title)
      if (!r) return { ok: false, error: '导出接口不可用' }
      return r
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  }

  async function exportBook(presetId?: string): Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }> {
    const book = currentBook.value
    if (!book) return { ok: false, error: '没有打开的书' }
    try {
      const p =
        presets.value.find((x) => x.id === presetId) ??
        presets.value.find((x) => x.id === 'default') ??
        presets.value[0]
      const bytes = await buildBookDocx(book, p)
      const r = await window.inkforge?.exportDocx(bytes, book.title)
      if (!r) return { ok: false, error: '导出接口不可用' }
      return r
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  }

  /** 导出当前书的小说节点细纲为 Word（按卷分组，含重要内容与关联设定）。 */
  async function exportStoryOutline(): Promise<{
    ok: boolean
    canceled?: boolean
    path?: string
    error?: string
  }> {
    const book = currentBook.value
    if (!book) return { ok: false, error: '没有打开的书' }
    if (!bookStoryNodes.value.length) return { ok: false, error: '当前书还没有小说节点，无法导出细纲' }
    try {
      const bytes = await buildStoryNodesDocx(book, bookStoryNodes.value)
      const r = await window.inkforge?.exportDocx(bytes, `${book.title}-细纲`)
      if (!r) return { ok: false, error: '导出接口不可用' }
      return r
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  }

  function setSync(state: typeof syncState.value, text: string) {
    syncState.value = state
    statusText.value = text
  }

  // ------------------------------------------------------------------ 云同步

  const cloudReady = ref(false)
  let syncAdapter: import('./cloudAdapter').WorkbuddySyncAdapter | null = null
  const syncUser = ref<{ id: string; name?: string } | null>(null)

  async function initCloud() {
    try {
      const { WorkbuddySyncAdapter } = await import('./cloudAdapter')
      syncAdapter = new WorkbuddySyncAdapter()
      syncUser.value = await syncAdapter.currentUser()
      cloudReady.value = true
    } catch {
      cloudReady.value = false
    }
  }

  async function cloudSignOut() {
    if (!syncAdapter) await initCloud()
    await syncAdapter?.signOut()
    syncUser.value = null
    setSync('idle', '已退出登录')
  }

  /** 把当前整书（结构 + 全部章节）推送到云端。 */
  async function cloudPushBook(): Promise<{ ok: boolean; error?: string }> {
    if (!syncAdapter) await initCloud()
    if (!syncAdapter) return { ok: false, error: '云服务未就绪' }
    const user = await syncAdapter.currentUser()
    if (!user) return { ok: false, error: '请先登录云端账号' }
    setSync('syncing', '正在上传书稿…')
    if (!currentBook.value) return { ok: false, error: '没有打开的书' }
    const r = await syncAdapter.pushBook(currentBook.value)
    for (const v of currentBook.value.volumes) {
      for (const c of v.chapters) await syncAdapter.pushChapter(c, currentBook.value.id)
    }
    if (r.ok) {
      lastCloudSyncAt.value = Date.now()
      persist()
    }
    setSync(r.ok ? 'success' : 'error', r.ok ? '书稿已同步到云端' : `同步失败：${r.error}`)
    return r
  }

  /** 从云端拉取当前章节并与本地合并。 */
  async function cloudSyncChapter(): Promise<{ ok: boolean; strategy?: string; error?: string }> {
    if (!syncAdapter) await initCloud()
    if (!syncAdapter) return { ok: false, error: '云服务未就绪' }
    const user = await syncAdapter.currentUser()
    if (!user) return { ok: false, error: '请先登录云端账号' }
    const local = currentChapter.value
    if (!local || !currentBook.value) return { ok: false, error: '没有打开的章节' }
    setSync('syncing', '正在同步本章…')
    const remote = await syncAdapter.pullChapter(local.id)
    if (!remote) {
      const r = await syncAdapter.pushChapter(local, currentBook.value.id)
      if (r.ok) {
        lastCloudSyncAt.value = Date.now()
        persist()
      }
      setSync(r.ok ? 'success' : 'error', r.ok ? '本章已上传云端' : `同步失败：${r.error}`)
      return { ok: r.ok, error: r.error }
    }
    const merged = syncAdapter.merge(local, remote)
    pushVersion(local, '云端合并前快照')
    local.content = merged.content
    delete local.contentHtml
    local.updatedAt = Date.now()
    if (merged.conflictCopy) {
      const conflictChapter = makeChapter(`${local.title}（云端冲突副本）`, local.volumeId, 999)
      conflictChapter.content = merged.conflictCopy
      currentBook.value.volumes[0]?.chapters.push(conflictChapter)
      setSync('error', '检测到冲突：已生成云端副本')
    } else {
      lastCloudSyncAt.value = Date.now()
      setSync('success', '本章已同步')
    }
    persist()
    return { ok: true, strategy: merged.strategy }
  }

  return {
    books, characters, relations, outlines, sessions, presets, favoriteNames, recentNames,
    currentBookId, currentChapterId, openTabs, syncState, statusText,
    autoSaveState, autoSaveAt, autoSavePath, hydrated,
    history, inspirations, sensitiveWords, sensitiveSourceUrls, pomodoro, feeSettings, storyNodes, lastCloudSyncAt,
    chapterNumberStyle,
    currentBook, openBooks, currentChapter, bookCharacters, bookRelations, bookOutlines, bookStoryNodes,
    totalWords, chapterWords, targetWords, remainingWords, bookProgressPct, hasUnsyncedChanges,
    ensureCurrent, createBook, openBook, closeBookTab, updateBook, deleteBook,
    addVolume, renameVolume, addChapter, renameChapter, deleteChapter, setChapterNumberStyle,
    findChapter, updateContent, formatCurrent, addPreset,
    snapshotAiPolish, applyChapterPolish, applyChapterContinue, saveContinueCopy,
    snapshotCurrent, chapterHistory, restoreVersion, removeVersion,
    addCharacter, updateCharacter, removeCharacter, addRelation, updateRelation, removeRelation,
    addStoryNode, updateStoryNode, removeStoryNode, moveStoryNode, convertOutlineToStoryNode, convertStoryNodeToOutline, currentVolumeId,
    addKeyPoint, updateKeyPoint, removeKeyPoint, setStoryNodeCompleted, markKeyPointsDone,
    addNodeLink, updateNodeLink, removeNodeLink, addNodeWritingMs,
    addOutline, removeOutline, toggleOutline, setAllOutlineCollapsed, updateOutline, reorderOutline, reparentOutline,
    bookInspirations, addInspiration, updateInspiration, removeInspiration,
    allSensitiveWords, addSensitiveWords, removeSensitiveWord, setSensitiveSourceUrls,
    updatePomodoroSettings, recordPomodoro, pomodoroToday, updateFeeSettings,
    rollName, rollNames, setRecentNames, toggleFavorite,
    hydrate, persist, persistNow, flushPersist, flushPersistSync, applySerialized, exportChapter, exportBook, exportStoryOutline, setSync,
    cloudReady, syncUser, initCloud, cloudSignOut, cloudPushBook, cloudSyncChapter,
  }
})
