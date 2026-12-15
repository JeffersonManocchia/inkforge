import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import {
  BUILTIN_PRESETS,
  DEFAULT_PRESET,
  applyLayout,
  countChineseWords,
  contentHash,
  buildChapterDocx,
  buildBookDocx,
  generateNameBatch,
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

function makeVolume(title: string, bookId: string, order: number): Volume {
  return {
    id: uid('v'),
    bookId,
    title,
    order,
    chapters: [makeChapter('第一章', '', 0)],
  }
}

function demoBook(): Book {
  const id = uid('b')
  const v1 = makeVolume('第一卷 初入江湖', id, 0)
  const v2 = makeVolume('第二卷 风起云涌', id, 1)
  v1.chapters[0].id = uid('c')
  v1.chapters.push(makeChapter('第二章 无名剑客', v1.id, 1))
  v1.chapters.forEach((c) => (c.volumeId = v1.id))
  v2.chapters.forEach((c) => (c.volumeId = v2.id))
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

export const useStore = defineStore('inkforge', () => {
  const books = ref<Book[]>([])
  const characters = ref<Character[]>([])
  const relations = ref<CharacterRelation[]>([])
  const outlines = ref<OutlineNode[]>([])
  const sessions = ref<WritingSession[]>([])
  const presets = ref<FormatPreset[]>(mergePresets())
  const currentBookId = ref<string>('')
  const currentChapterId = ref<string>('')
  const favoriteNames = ref<GeneratedName[]>([])
  const recentNames = ref<GeneratedName[]>([])
  const syncState = ref<'idle' | 'syncing' | 'success' | 'error'>('idle')
  const statusText = ref('就绪')

  // 自动保存状态：状态栏与同步窗口据此展示
  const autoSaveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const autoSaveAt = ref(0)
  const autoSavePath = ref('')
  /** 草稿是否已从磁盘载入完成：子窗口据此延迟挂载编辑组件，避免空 store 抢跑。 */
  const hydrated = ref(false)

  const currentBook = computed(() => books.value.find((b) => b.id === currentBookId.value) ?? null)
  const currentChapter = computed(() => {
    if (!currentBook.value) return null
    for (const v of currentBook.value.volumes) {
      const c = v.chapters.find((x) => x.id === currentChapterId.value)
      if (c) return c
    }
    return null
  })
  const totalWords = computed(() => {
    if (!currentBook.value) return 0
    let n = 0
    for (const v of currentBook.value.volumes) for (const c of v.chapters) n += countChineseWords(c.content)
    return n
  })
  const chapterWords = computed(() => (currentChapter.value ? countChineseWords(currentChapter.value.content) : 0))

  function ensureCurrent() {
    if (books.value.length === 0) {
      const b = demoBook()
      books.value.push(b)
      currentBookId.value = b.id
      currentChapterId.value = b.volumes[0].chapters[0].id
      return
    }
    if (!currentBook.value) currentBookId.value = books.value[0].id
    if (currentBook.value && !currentChapter.value) {
      const v = currentBook.value.volumes[0]
      if (v?.chapters[0]) currentChapterId.value = v.chapters[0].id
    }
  }

  function createBook(title: string, author: string) {
    const b = demoBook()
    b.title = title
    b.author = author
    b.volumes = [makeVolume('第一卷', b.id, 0)]
    books.value.push(b)
    currentBookId.value = b.id
    currentChapterId.value = b.volumes[0].chapters[0].id
    persist()
  }

  function addVolume() {
    if (!currentBook.value) return
    const order = currentBook.value.volumes.length
    currentBook.value.volumes.push(makeVolume(`第${order + 1}卷`, currentBook.value.id, order))
    persist()
  }

  function renameVolume(volumeId: string, title: string) {
    const v = currentBook.value?.volumes.find((x) => x.id === volumeId)
    if (!v) return
    v.title = title
    persist()
  }

  function addChapter(volumeId: string) {
    const v = currentBook.value?.volumes.find((x) => x.id === volumeId)
    if (!v) return
    const c = makeChapter(`第${v.chapters.length + 1}章`, volumeId, v.chapters.length)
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

  function updateContent(content: string) {
    const c = currentChapter.value
    if (!c) return
    c.content = content
    c.updatedAt = Date.now()
    c.rev += 1
    c.hash = contentHash(content)
    persist()
  }

  function formatCurrent(presetId: string, blankBetween: boolean) {
    const c = currentChapter.value
    if (!c) return
    const p = presets.value.find((x) => x.id === presetId) ?? DEFAULT_PRESET
    c.content = applyLayout(c.content, {
      indentChars: p.bodyIndentChars,
      blankBetweenParagraphs: blankBetween,
      trimTrailingSpace: true,
    })
    c.updatedAt = Date.now()
    c.hash = contentHash(c.content)
    c.rev += 1
    persist()
  }

  function addPreset(preset: FormatPreset) {
    presets.value.push(preset)
    persist()
  }

  function addCharacter(name: string): Character | null {
    if (!currentBook.value) return null
    const palette = ['#4f7cff', '#e05a5a', '#3aa675', '#b06ad4', '#d99a2b', '#2c9bb5']
    const c: Character = {
      id: uid('ch'),
      bookId: currentBook.value.id,
      name,
      color: palette[characters.value.length % palette.length],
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

  function removeRelation(id: string) {
    relations.value = relations.value.filter((r) => r.id !== id)
    persist()
  }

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
    const siblings = outlines.value.filter((n) => n.parentId === parentId)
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

  /** 批量展开/收起全部大纲节点（思维导图与大纲视图共用折叠状态）。 */
  function setAllOutlineCollapsed(collapsed: boolean) {
    for (const n of outlines.value) n.collapsed = collapsed
    persist()
  }

  function updateOutline(id: string, patch: Partial<OutlineNode>) {
    const n = outlines.value.find((x) => x.id === id)
    if (n) Object.assign(n, patch)
    persist()
  }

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

  function serialize(): ProjectData {
    return {
      version: 1,
      books: books.value,
      characters: characters.value,
      relations: relations.value,
      outlines: outlines.value.map(({ children, ...n }) => n as OutlineNode),
      sessions: sessions.value,
      presets: presets.value,
      favoriteNames: favoriteNames.value,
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

  function persist(): void {
    if (!hydrated.value) return
    autoSaveState.value = 'saving'
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void persistNow()
    }, 650)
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

  /** 应用来自其它窗口的更新，不触发回写，避免窗口间循环广播。 */
  function applySerialized(raw: string): void {
    try {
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

  async function exportChapter() {
    const c = currentChapter.value
    if (!c) return
    const p = presets.value.find((x) => x.id === 'default') ?? presets.value[0]
    const bytes = await buildChapterDocx(c, p)
    await window.inkforge?.exportDocx(Array.from(bytes), c.title)
  }

  async function exportBook() {
    if (!currentBook.value) return
    const p = presets.value.find((x) => x.id === 'default') ?? presets.value[0]
    const bytes = await buildBookDocx(currentBook.value, p)
    await window.inkforge?.exportDocx(Array.from(bytes), currentBook.value.title)
  }

  function setSync(state: typeof syncState.value, text: string) {
    syncState.value = state
    statusText.value = text
  }

  // ---- 云同步 ----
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
      setSync(r.ok ? 'success' : 'error', r.ok ? '本章已上传云端' : `同步失败：${r.error}`)
      return { ok: r.ok, error: r.error }
    }
    const merged = syncAdapter.merge(local, remote)
    local.content = merged.content
    if (merged.conflictCopy) {
      const conflictChapter = makeChapter(`${local.title}（云端冲突副本）`, local.volumeId, 999)
      conflictChapter.content = merged.conflictCopy
      currentBook.value.volumes[0]?.chapters.push(conflictChapter)
      setSync('error', '检测到冲突：已生成云端副本')
    } else {
      setSync('success', '本章已同步')
    }
    persist()
    return { ok: true, strategy: merged.strategy }
  }

  return {
    books, characters, relations, outlines, sessions, presets, favoriteNames, recentNames,
    currentBookId, currentChapterId, syncState, statusText,
    autoSaveState, autoSaveAt, autoSavePath, hydrated,
    currentBook, currentChapter, totalWords, chapterWords,
    ensureCurrent, createBook, addVolume, renameVolume, addChapter, renameChapter, deleteChapter,
    findChapter, updateContent, formatCurrent, addPreset, addCharacter, updateCharacter, removeCharacter,
    addRelation, removeRelation, addOutline, removeOutline, toggleOutline, setAllOutlineCollapsed, updateOutline,
    rollName, rollNames, setRecentNames, toggleFavorite,
    hydrate, persist, persistNow, flushPersist, flushPersistSync, applySerialized, exportChapter, exportBook, setSync,
    cloudReady, syncUser, initCloud, cloudSignOut, cloudPushBook, cloudSyncChapter,
  }
})
