/**
 * 灵感随笔 AI 归纳 / 串联（MVP 纯函数）：
 * - 只读汇总当前书的灵感随笔、大纲、人物与关系、小说节点与章节标题（不读取正文全文）
 * - 素材估算超过约 4,000 tokens 时按模块 / 卷分块提取要点（map），再汇总合并（reduce）
 * - 每条要点必须附带素材来源 ID；解析时对照来源注册表校验，未知 ID 丢弃并计数
 * - 最终只产出一份带来源引用的新副本内容，不修改原始灵感、人物、大纲或节点
 */
import type { ChatMessage } from './chat.js'
import { extractJsonFromAiText } from '../outline/nodeEval.js'

export type InspirationDigestScope = 'selected' | 'inspirations' | 'book'

export const INSPIRATION_SCOPE_LABELS: Record<InspirationDigestScope, string> = {
  selected: '选中的灵感随笔',
  inspirations: '全书灵感随笔',
  book: '全书设定总览',
}

/** 新副本固定标签：用于在灵感列表中识别 AI 生成内容。 */
export const AI_INSPIRATION_TAG = 'AI 生成'
export const AI_INSPIRATION_DIGEST_TAG = 'AI 归纳'

/** 中文约 0.8 token / 字（与费用评估口径一致）。 */
export const DIGEST_CHARS_PER_TOKEN = 0.8
/** 素材不超过该估算 token 数时单次调用完成归纳；超过则分块 map → reduce。 */
export const DIGEST_DIRECT_TOKEN_LIMIT = 4000
/** 分块后单块素材的估算 token 上限。 */
export const DIGEST_CHUNK_TOKEN_LIMIT = 3200
/** 分块上限，避免异常大的书触发过多调用。 */
export const DIGEST_MAX_CHUNKS = 14
/** 单次最终输出的 max_tokens（overview + insights + gaps）。 */
export const DIGEST_FINAL_MAX_TOKENS = 2048
/** 分块提取单块的 max_tokens。 */
export const DIGEST_MAP_MAX_TOKENS = 1024

export type InspirationSourceKind = 'inspiration' | 'outline' | 'character' | 'relation' | 'storyNode' | 'chapter'

export interface InspirationSource {
  /** 提供给模型的稳定引用键（如 insp:abc、char:xyz），解析时原样校验。 */
  key: string
  kind: InspirationSourceKind
  id: string
  /** 展示用标签（如「人物·萧炎」「节点·退婚与觉醒」）。 */
  label: string
}

export interface DigestInspirationInput {
  id: string
  title: string
  content: string
  tags?: string[]
}

export interface DigestOutlineInput {
  id: string
  parentId?: string | null
  title: string
  content?: string
  order?: number
}

export interface DigestCharacterInput {
  id: string
  name: string
  gender?: string
  role?: string
  importance?: string
  faction?: string
  appearance?: string
  personality?: string
  background?: string
  description?: string
  aliases?: string[]
}

export interface DigestRelationInput {
  id: string
  from: string
  to: string
  kind: string
  label?: string
  note?: string
}

export interface DigestStoryNodeInput {
  id: string
  volumeId?: string
  title: string
  summary?: string
  keyPoints?: Array<{ text: string; done?: boolean }>
  links?: Array<{ kind: string; name: string; note?: string; resolved?: boolean }>
  tags?: string[]
  order?: number
}

export interface DigestVolumeInput {
  id: string
  title: string
  /** 仅取标题，不读取正文（避免 token 暴涨）。 */
  chapters?: Array<{ id: string; title: string }>
}

export interface InspirationDigestInput {
  bookTitle: string
  scope: InspirationDigestScope
  /** 当前书的全部灵感随笔（selected 范围按 selectedIds 过滤）。 */
  inspirations: DigestInspirationInput[]
  selectedIds?: string[]
  outlines?: DigestOutlineInput[]
  characters?: DigestCharacterInput[]
  relations?: DigestRelationInput[]
  storyNodes?: DigestStoryNodeInput[]
  volumes?: DigestVolumeInput[]
}

export interface InspirationDigestChunk {
  /** 1 基块序号 */
  index: number
  /** 块标题（包含的模块 / 卷名，供进度展示） */
  title: string
  text: string
  chars: number
  estimatedTokens: number
  /** 本块包含的素材来源键（用于校验模型返回的 sourceIds） */
  sourceKeys: string[]
}

export interface InspirationDigestCounts {
  inspirations: number
  outlines: number
  characters: number
  relations: number
  storyNodes: number
  chapters: number
  total: number
}

export interface InspirationDigestPlan {
  scope: InspirationDigestScope
  scopeLabel: string
  bookTitle: string
  /** direct：单次调用；chunked：分块 map → reduce */
  mode: 'direct' | 'chunked'
  /** 单次模式下的完整素材文本（chunked 模式下为空） */
  material: string
  chunks: InspirationDigestChunk[]
  sources: InspirationSource[]
  counts: InspirationDigestCounts
  estimatedTokens: number
  /** 是否发生字段截断、条目超上限或分块超上限导致的省略 */
  truncated: boolean
  /** 被省略的素材条目数（超上限 / 超分块数） */
  omitted: number
}

export interface RawDigestPoint {
  text: string
  sourceIds: string[]
}

export interface InspirationDigestInsight {
  title: string
  summary: string
  sources: InspirationSource[]
  tags: string[]
  /** 模型给出但无法匹配到已提供素材的来源 ID 数量（已忽略） */
  unresolvedSourceCount: number
}

export interface ParsedInspirationDigest {
  overview: string
  insights: InspirationDigestInsight[]
  gaps: string[]
  /** 全部要点中无法识别的来源 ID 总数 */
  unresolvedSourceCount: number
}

const SOURCE_PREFIX: Record<InspirationSourceKind, string> = {
  inspiration: 'insp',
  outline: 'outline',
  character: 'char',
  relation: 'rel',
  storyNode: 'node',
  chapter: 'chap',
}

/** 素材条目上限；超出时按顺序保留并统计省略数。 */
const DIGEST_LIMITS = {
  inspirations: 200,
  outlines: 300,
  characters: 100,
  relations: 300,
  storyNodes: 200,
  chapters: 2000,
} as const

const LINK_KIND_LABELS: Record<string, string> = {
  foreshadow: '伏笔',
  prop: '道具',
  character: '人物',
  faction: '势力',
  other: '其他',
}

export function estimateDigestTokens(chars: number): number {
  return Math.ceil(Math.max(0, chars) * DIGEST_CHARS_PER_TOKEN)
}

interface ClipResult {
  text: string
  clipped: boolean
}

function clipText(raw: string | undefined | null, max: number): ClipResult {
  const s = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (s.length <= max) return { text: s, clipped: false }
  return { text: s.slice(0, Math.max(0, max - 1)) + '…', clipped: true }
}

function sourceKey(kind: InspirationSourceKind, id: string): string {
  return `${SOURCE_PREFIX[kind]}:${id}`
}

function sourceLabel(kind: InspirationSourceKind, title: string): string {
  const prefix: Record<InspirationSourceKind, string> = {
    inspiration: '灵感',
    outline: '大纲',
    character: '人物',
    relation: '关系',
    storyNode: '节点',
    chapter: '章节',
  }
  return `${prefix[kind]}·${clipText(title, 40).text || '未命名'}`
}

interface BuiltEntry {
  source: InspirationSource
  line: string
}

interface BuiltSection {
  heading: string
  entries: BuiltEntry[]
}

/** 按父级链拼出大纲路径（最多 6 层，防环）。 */
function outlinePath(node: DigestOutlineInput, byId: Map<string, DigestOutlineInput>): string {
  const parts: string[] = []
  const seen = new Set<string>()
  let cur: DigestOutlineInput | undefined = node
  while (cur && !seen.has(cur.id) && parts.length < 6) {
    seen.add(cur.id)
    parts.unshift(clipText(cur.title, 24).text || '未命名大纲')
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return parts.join(' › ')
}

function buildSections(input: InspirationDigestInput): {
  sections: BuiltSection[]
  omitted: number
  truncated: boolean
} {
  let omitted = 0
  let truncated = false
  const sections: BuiltSection[] = []
  const seenKeys = new Set<string>()
  const sourceMap = new Map<string, InspirationSource>()

  const addEntry = (section: BuiltSection, kind: InspirationSourceKind, id: string, labelTitle: string, line: string) => {
    const key = sourceKey(kind, id)
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    let src = sourceMap.get(key)
    if (!src) {
      src = { key, kind, id, label: sourceLabel(kind, labelTitle) }
      sourceMap.set(key, src)
    }
    section.entries.push({ source: src, line })
  }
  const addSection = (heading: string): BuiltSection => {
    const sec: BuiltSection = { heading, entries: [] }
    sections.push(sec)
    return sec
  }

  // ---- 灵感随笔（三种范围共同起点） ----
  const scope = input.scope
  let insp = input.inspirations ?? []
  if (scope === 'selected') {
    const selected = new Set(input.selectedIds ?? [])
    insp = insp.filter((n) => selected.has(n.id))
  }
  if (insp.length > DIGEST_LIMITS.inspirations) {
    omitted += insp.length - DIGEST_LIMITS.inspirations
    truncated = true
    insp = insp.slice(0, DIGEST_LIMITS.inspirations)
  }
  if (insp.length) {
    const sec = addSection('灵感随笔')
    for (const n of insp) {
      const titleC = clipText(n.title, 60)
      const contentC = clipText(n.content, 320)
      const tags = (n.tags ?? []).map((t) => clipText(t, 14).text).filter(Boolean).slice(0, 6)
      const bits = [`灵感《${titleC.text || '无标题灵感'}》`]
      if (tags.length) bits.push(`标签：${tags.join('、')}`)
      if (contentC.text) bits.push(`内容：${contentC.text}`)
      else bits.push('内容：（空）')
      if (titleC.clipped || contentC.clipped) truncated = true
      addEntry(sec, 'inspiration', n.id, n.title || '无标题灵感', `[${sourceKey('inspiration', n.id)}] ${bits.join('｜')}`)
    }
  }

  if (scope !== 'book') {
    return { sections, omitted, truncated }
  }

  // ---- 大纲 ----
  let outlines = input.outlines ?? []
  if (outlines.length > DIGEST_LIMITS.outlines) {
    omitted += outlines.length - DIGEST_LIMITS.outlines
    truncated = true
    outlines = outlines.slice(0, DIGEST_LIMITS.outlines)
  }
  if (outlines.length) {
    const byId = new Map(outlines.map((n) => [n.id, n]))
    const sec = addSection('大纲')
    for (const n of outlines) {
      const path = outlinePath(n, byId)
      const contentC = clipText(n.content, 260)
      if (contentC.clipped) truncated = true
      const tail = contentC.text ? `：${contentC.text}` : ''
      addEntry(sec, 'outline', n.id, path, `[${sourceKey('outline', n.id)}] 大纲 · ${path}${tail}`)
    }
  }

  // ---- 人物卡 ----
  const charNames = new Map<string, string>()
  for (const c of input.characters ?? []) charNames.set(c.id, clipText(c.name, 24).text || '未命名角色')
  const allChars = input.characters ?? []
  const maxChars = Math.min(allChars.length, DIGEST_LIMITS.characters)
  if (allChars.length > maxChars) {
    omitted += allChars.length - maxChars
    truncated = true
  }
  if (maxChars > 0) {
    const sec = addSection('人物设定')
    for (const c of allChars.slice(0, maxChars)) {
      const name = clipText(c.name, 30)
      const fields: string[] = []
      const addField = (label: string, raw: string | undefined, max: number) => {
        const r = clipText(raw, max)
        if (r.clipped) truncated = true
        if (r.text) fields.push(`${label}：${r.text}`)
      }
      if (name.clipped) truncated = true
      addField('性别', c.gender, 4)
      addField('身份', c.role, 24)
      addField('重要性', c.importance, 10)
      addField('阵营', c.faction, 24)
      if (c.aliases?.length) addField('别名', c.aliases.join('、'), 40)
      addField('外貌', c.appearance, 60)
      addField('性格', c.personality, 60)
      addField('背景', c.background, 80)
      addField('简介', c.description, 80)
      const tail = fields.length ? `｜${fields.join('｜')}` : ''
      addEntry(
        sec,
        'character',
        c.id,
        name.text || '未命名角色',
        `[${sourceKey('character', c.id)}] 人物 · ${name.text || '未命名角色'}${tail}`
      )
    }
  }

  // ---- 人物关系 ----
  let relations = input.relations ?? []
  if (relations.length > DIGEST_LIMITS.relations) {
    omitted += relations.length - DIGEST_LIMITS.relations
    truncated = true
    relations = relations.slice(0, DIGEST_LIMITS.relations)
  }
  if (relations.length) {
    const sec = addSection('人物关系')
    for (const r of relations) {
      const from = charNames.get(r.from) || '未知角色'
      const to = charNames.get(r.to) || '未知角色'
      const kind = clipText(r.kind, 10).text || '其他'
      const labelC = clipText(r.label, 30)
      const noteC = clipText(r.note, 60)
      if (labelC.clipped || noteC.clipped) truncated = true
      const extra = [labelC.text, noteC.text].filter(Boolean).join('；')
      const title = `${from}↔${to}（${kind}）`
      addEntry(
        sec,
        'relation',
        r.id,
        title,
        `[${sourceKey('relation', r.id)}] 关系 · ${from} → ${to}［${kind}］${extra ? `｜${extra}` : ''}`
      )
    }
  }

  // ---- 小说节点（按卷分组，按卷顺序 / 节点顺序排列） ----
  const volumes = input.volumes ?? []
  const volumeRank = new Map<string, number>()
  volumes.forEach((v, i) => volumeRank.set(v.id, i))
  const volumeTitles = new Map<string, string>()
  for (const v of volumes) volumeTitles.set(v.id, clipText(v.title, 30).text || '未命名卷')
  let allNodes = (input.storyNodes ?? []).slice()
  const nodeVolKey = (n: DigestStoryNodeInput) => (n.volumeId && volumeRank.has(n.volumeId) ? n.volumeId! : '')
  allNodes.sort((a, b) => {
    const va = volumeRank.has(nodeVolKey(a)) ? volumeRank.get(nodeVolKey(a))! : 9999
    const vb = volumeRank.has(nodeVolKey(b)) ? volumeRank.get(nodeVolKey(b))! : 9999
    if (va !== vb) return va - vb
    return (a.order ?? 0) - (b.order ?? 0)
  })
  if (allNodes.length > DIGEST_LIMITS.storyNodes) {
    omitted += allNodes.length - DIGEST_LIMITS.storyNodes
    truncated = true
    allNodes = allNodes.slice(0, DIGEST_LIMITS.storyNodes)
  }
  if (allNodes.length) {
    const grouped = new Map<string, BuiltSection>()
    for (const n of allNodes) {
      const vk = nodeVolKey(n)
      let sec = grouped.get(vk)
      if (!sec) {
        const vt = vk ? volumeTitles.get(vk) || '未分卷' : '未分卷'
        sec = addSection(`小说节点 · ${vt}`)
        grouped.set(vk, sec)
      }
      const titleC = clipText(n.title, 40)
      const summaryC = clipText(n.summary, 240)
      if (titleC.clipped || summaryC.clipped) truncated = true
      const kps = (n.keyPoints ?? [])
        .map((kp) => {
          const t = clipText(kp.text, 40)
          if (t.clipped) truncated = true
          return t.text ? `${t.text}${kp.done ? '[已写]' : '[未写]'}` : ''
        })
        .filter(Boolean)
        .slice(0, 12)
      const links = (n.links ?? [])
        .map((l) => {
          const name = clipText(l.name, 24).text
          if (!name) return ''
          const kind = LINK_KIND_LABELS[l.kind] || l.kind || '关联'
          return `${kind}·${name}${l.kind === 'foreshadow' ? (l.resolved ? '[已回收]' : '[未回收]') : ''}`
        })
        .filter(Boolean)
        .slice(0, 10)
      const tags = (n.tags ?? []).map((t) => clipText(t, 12).text).filter(Boolean).slice(0, 6)
      const bits = [`节点《${titleC.text || '未命名节点'}》`]
      if (summaryC.text) bits.push(`细纲：${summaryC.text}`)
      if (kps.length) bits.push(`重要内容：${kps.join('；')}`)
      if (links.length) bits.push(`关联：${links.join('、')}`)
      if (tags.length) bits.push(`标签：${tags.join('、')}`)
      addEntry(
        sec,
        'storyNode',
        n.id,
        n.title || '未命名节点',
        `[${sourceKey('storyNode', n.id)}] ${bits.join('｜')}`
      )
    }
  }

  // ---- 章节标题（按卷分组，只含标题，不读取正文） ----
  let chapterCount = 0
  for (const v of volumes) {
    const chs = v.chapters ?? []
    if (!chs.length) continue
    const remain = DIGEST_LIMITS.chapters - chapterCount
    if (remain <= 0) {
      omitted += chs.length
      truncated = true
      continue
    }
    const list = chs.length > remain ? chs.slice(0, remain) : chs
    if (chs.length > remain) {
      omitted += chs.length - remain
      truncated = true
    }
    chapterCount += list.length
    const sec = addSection(`章节目录 · ${volumeTitles.get(v.id) || '未分卷'}`)
    for (const ch of list) {
      const t = clipText(ch.title, 50).text || '未命名章节'
      addEntry(sec, 'chapter', ch.id, t, `[${sourceKey('chapter', ch.id)}] 章节 · ${t}`)
    }
  }

  return { sections, omitted, truncated }
}

function renderSections(sections: BuiltSection[]): string {
  return sections
    .filter((s) => s.entries.length)
    .map((s) => `【${s.heading}】\n${s.entries.map((e) => e.line).join('\n')}`)
    .join('\n\n')
}

function countEntries(entries: BuiltEntry[]): InspirationDigestCounts {
  const counts: InspirationDigestCounts = {
    inspirations: 0,
    outlines: 0,
    characters: 0,
    relations: 0,
    storyNodes: 0,
    chapters: 0,
    total: 0,
  }
  for (const e of entries) {
    if (e.source.kind === 'inspiration') counts.inspirations++
    else if (e.source.kind === 'outline') counts.outlines++
    else if (e.source.kind === 'character') counts.characters++
    else if (e.source.kind === 'relation') counts.relations++
    else if (e.source.kind === 'storyNode') counts.storyNodes++
    else if (e.source.kind === 'chapter') counts.chapters++
    counts.total++
  }
  return counts
}

/**
 * 构建归纳计划：收集素材、生成来源注册表，并按素材大小决定单次调用还是分块 map → reduce。
 * 所有字段做长度截断与条数上限，确保输入规模可控。
 */
export function buildInspirationDigestPlan(input: InspirationDigestInput): InspirationDigestPlan {
  const scope: InspirationDigestScope =
    input.scope === 'selected' || input.scope === 'inspirations' || input.scope === 'book' ? input.scope : 'inspirations'
  const scopeLabel = INSPIRATION_SCOPE_LABELS[scope]
  const bookTitle = clipText(input.bookTitle, 40).text || '未命名书籍'
  const built = buildSections({ ...input, scope })
  const { sections } = built
  let { truncated } = built
  let omitted = built.omitted

  const allEntries = sections.flatMap((s) => s.entries)
  if (!allEntries.length) {
    return {
      scope,
      scopeLabel,
      bookTitle,
      mode: 'direct',
      material: '',
      chunks: [],
      sources: [],
      counts: countEntries([]),
      estimatedTokens: 0,
      truncated,
      omitted,
    }
  }

  const material = renderSections(sections)
  if (estimateDigestTokens(material.length) <= DIGEST_DIRECT_TOKEN_LIMIT) {
    return {
      scope,
      scopeLabel,
      bookTitle,
      mode: 'direct',
      material,
      chunks: [],
      sources: allEntries.map((e) => e.source),
      counts: countEntries(allEntries),
      estimatedTokens: estimateDigestTokens(material.length),
      truncated,
      omitted,
    }
  }

  // ---- 分块：按模块 / 卷边界顺序装块，单块不超过 CHUNK_TOKEN_LIMIT ----
  const maxChunkChars = Math.floor(DIGEST_CHUNK_TOKEN_LIMIT / DIGEST_CHARS_PER_TOKEN)
  interface WorkingChunk {
    lines: string[]
    headings: string[]
    lastHeading: string
    keys: Set<string>
    chars: number
  }
  const chunks: InspirationDigestChunk[] = []
  const state: { cur: WorkingChunk | null } = { cur: null }
  const includedEntries: BuiltEntry[] = []
  const sectionsStarted = new Set<string>()

  const flush = () => {
    const cur = state.cur
    if (!cur) return
    const text = cur.lines.join('\n')
    chunks.push({
      index: chunks.length + 1,
      title: clipText(cur.headings.join(' / '), 70).text || '素材',
      text,
      chars: text.length,
      estimatedTokens: estimateDigestTokens(text.length),
      sourceKeys: Array.from(cur.keys),
    })
    state.cur = null
  }

  for (const sec of sections) {
    for (const entry of sec.entries) {
      if (!state.cur && chunks.length >= DIGEST_MAX_CHUNKS) {
        omitted++
        truncated = true
        continue
      }
      const addFor = (chunk: WorkingChunk): string[] => {
        const lines: string[] = []
        if (chunk.lastHeading !== sec.heading) {
          lines.push(`【${sec.heading}${sectionsStarted.has(sec.heading) && chunks.length > 0 ? '（续）' : ''}】`)
        }
        lines.push(entry.line)
        return lines
      }

      const existing = state.cur
      if (existing) {
        const addLines = addFor(existing)
        const addChars = addLines.join('\n').length + 1
        if (existing.chars + addChars > maxChunkChars && existing.lines.length > 0) {
          flush()
          if (chunks.length >= DIGEST_MAX_CHUNKS) {
            omitted++
            truncated = true
            continue
          }
        }
      }
      let c = state.cur
      if (!c) {
        c = { lines: [], headings: [], lastHeading: '', keys: new Set(), chars: 0 }
        state.cur = c
      }
      const addLines = addFor(c)
      if (c.lastHeading !== sec.heading) {
        if (!c.headings.includes(sec.heading)) c.headings.push(sec.heading)
        sectionsStarted.add(sec.heading)
      }
      c.lastHeading = sec.heading
      for (const l of addLines) {
        c.lines.push(l)
        c.chars += l.length + 1
      }
      c.keys.add(entry.source.key)
      includedEntries.push(entry)
    }
  }
  flush()

  const includedKeys = new Set(includedEntries.map((e) => e.source.key))
  const sources = includedEntries.map((e) => e.source).filter((s, i, arr) => arr.findIndex((x) => x.key === s.key) === i)
  const estimatedTokens = chunks.reduce((n, c) => n + c.estimatedTokens, 0)
  // 防御：若极端情况下没有任何块（不应发生），回退单次模式
  if (!chunks.length) {
    return {
      scope,
      scopeLabel,
      bookTitle,
      mode: 'direct',
      material,
      chunks: [],
      sources: includedKeys.size ? sources : allEntries.map((e) => e.source),
      counts: countEntries(includedKeys.size ? includedEntries : allEntries),
      estimatedTokens: estimateDigestTokens(material.length),
      truncated,
      omitted,
    }
  }
  return {
    scope,
    scopeLabel,
    bookTitle,
    mode: 'chunked',
    material: '',
    chunks,
    sources,
    counts: countEntries(includedEntries),
    estimatedTokens,
    truncated,
    omitted,
  }
}

// ------------------------------------------------------------------ 提示词

const FINAL_OUTPUT_SPEC = [
  '只输出一个 JSON 对象，不要 Markdown、不要代码块、不要任何额外解释。',
  '输出格式：',
  '{"overview":"总体归纳与串联说明（120~260字）","insights":[{"title":"要点标题（不超过16字）","summary":"归纳或串联说明（40~140字）","sourceIds":["insp:xxx","node:yyy"],"tags":["人物线"]}],"gaps":["可补充或待完善的方向（每条不超过60字）"]}',
  '要求：insights 3~8 条，按重要程度排序；gaps 0~5 条；tags 为 0~3 个短标签（如人物线、伏笔、设定、待完善）；',
  '每条 insight 的 sourceIds 至少 1 个，且只能填【素材】中每个条目开头方括号里的来源 ID（如 [insp:xxx]）；确实找不到来源的要点不要输出；不得编造 ID。',
].join('\n')

const DIGEST_SYSTEM_RULES = [
  '你是一名资深的中文网络小说策划编辑，负责把作者的灵感随笔与设定素材做「归纳、完善与串联」。必须遵守：',
  '1. 只依据提供的【素材】作答，不引入素材之外的情节、人物或设定，不把猜测写成事实。',
  '2. 归纳：合并重复或相近的灵感，保留亮点与差异；串联：指出灵感与人物、节点、大纲、章节之间的关联、呼应、因果或矛盾；完善：指出尚缺铺垫、尚未串联或可继续发展的方向。',
  '3. 若不同素材互相矛盾，如实指出并分别标注来源，不擅自裁决。',
  '4. 所有来源引用必须真实：sourceIds 只能使用【素材】条目开头方括号里的来源 ID，不得编造或改写。',
].join('\n')

/** 单次模式（素材 ≤ 约 4,000 tokens）：一次性完成归纳、串联与完善。 */
export function buildInspirationDigestMessages(
  plan: Pick<InspirationDigestPlan, 'bookTitle' | 'scopeLabel' | 'material'>
): ChatMessage[] {
  const system = [DIGEST_SYSTEM_RULES, FINAL_OUTPUT_SPEC].join('\n')
  const user = [
    `书名：《${plan.bookTitle}》`,
    `归纳范围：${plan.scopeLabel}`,
    '【素材】',
    plan.material || '（无）',
    '',
    '请根据以上素材完成归纳与串联，并严格按要求输出 JSON。',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

/** 分块模式（素材 > 约 4,000 tokens）：逐块提取要点，保留来源 ID。 */
export function buildInspirationMapMessages(
  plan: Pick<InspirationDigestPlan, 'bookTitle' | 'scopeLabel'>,
  chunk: Pick<InspirationDigestChunk, 'index' | 'text'>,
  chunkCount: number
): ChatMessage[] {
  const system = [
    '你是一名严谨的中文网络小说编辑，正在分块阅读作者的设定素材，提取可用于后续归纳与串联的要点。必须遵守：',
    '1. 只依据本块【素材】提取，不脑补、不引入外部知识。',
    '2. 每条要点必须标注来源：sourceIds 只能使用本块素材条目开头方括号里的来源 ID（如 insp:xxx、char:yyy），每条至少 1 个，不得编造或改写。',
    '3. 优先提取与「灵感点子、人物关系、主线 / 支线、伏笔、矛盾冲突、待完善处」相关的要点；合并同一来源的重复内容。',
    '4. 每条要点不超过 80 字；最多 10 条。',
    '5. 只输出一个 JSON 对象，不要 Markdown、不要代码块、不要解释。',
    '输出格式：{"points":[{"text":"要点（不超过80字）","sourceIds":["insp:xxx"]}]}',
  ].join('\n')
  const user = [
    `书名：《${plan.bookTitle}》`,
    `归纳范围：${plan.scopeLabel}`,
    `【本批素材】第 ${chunk.index} 块 / 共 ${chunkCount} 块：`,
    chunk.text,
    '',
    '请提取本块要点并按要求输出 JSON。',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

/** 分块模式第二步：把所有块的要点合并、去重、串联为最终 JSON。 */
export function buildInspirationReduceMessages(
  plan: Pick<InspirationDigestPlan, 'bookTitle' | 'scopeLabel'>,
  chunkResults: Array<{ chunk: Pick<InspirationDigestChunk, 'index' | 'title'>; points: RawDigestPoint[] }>
): ChatMessage[] {
  const system = [
    DIGEST_SYSTEM_RULES,
    '5. 下面的要点来自分块提取，已带来源 ID；可合并重复要点、提炼主题并补充串联，但不要丢失关键来源，也不要新增没有来源的结论。',
    '6. 如果某条要点引用了多个来源可全部保留；不确定来源的要点不要收入最终 insights。',
    FINAL_OUTPUT_SPEC,
  ].join('\n')
  const lines: string[] = []
  for (const item of chunkResults) {
    lines.push(`【第 ${item.chunk.index} 块 · ${item.chunk.title}】`)
    if (!item.points.length) {
      lines.push('-（本块没有提取到要点）')
      continue
    }
    for (const p of item.points) {
      const refs = p.sourceIds.length ? `[${p.sourceIds.join(', ')}] ` : ''
      lines.push(`- ${refs}${p.text}`)
    }
  }
  const user = [
    `书名：《${plan.bookTitle}》`,
    `归纳范围：${plan.scopeLabel}`,
    `以下是 ${chunkResults.length} 个分块提取的要点（每条带有来源 ID）：`,
    lines.join('\n'),
    '',
    '请汇总全部要点，完成归纳、串联与完善，并严格按要求输出最终 JSON。',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

// ------------------------------------------------------------------ 解析与校验

function firstString(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
    if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  }
  return ''
}

function normalizeSourceIds(value: unknown): string[] {
  const out: string[] = []
  const push = (raw: string) => {
    const t = raw
      .trim()
      .replace(/^[[(（【"'“”‘’\s]+/, '')
      .replace(/[\])）】"'“”‘’\s,，;；]+$/, '')
    if (t) out.push(t)
  }
  if (typeof value === 'string') {
    for (const part of value.split(/[\s,，;；、]+/)) push(part)
  } else if (Array.isArray(value)) {
    for (const v of value) {
      if (typeof v === 'string') push(v)
      else if (v && typeof v === 'object') {
        const t = firstString(v as Record<string, unknown>, ['id', 'key', 'sourceId', 'source_id', 'ref'])
        if (t) push(t)
      }
    }
  }
  const seen = new Set<string>()
  return out.filter((x) => (seen.has(x) ? false : (seen.add(x), true)))
}

function normalizeTags(value: unknown): string[] {
  const raw: string[] = []
  if (typeof value === 'string') raw.push(...value.split(/[,，;；、]+/))
  else if (Array.isArray(value)) {
    for (const v of value) if (typeof v === 'string') raw.push(v)
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const r of raw) {
    const t = clipText(r.replace(/^#+/, ''), 12).text
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
    if (out.length >= 4) break
  }
  return out
}

function normalizeGaps(value: unknown): string[] {
  const raw: string[] = []
  if (typeof value === 'string') raw.push(...value.split(/[\n；;]+/))
  else if (Array.isArray(value)) {
    for (const v of value) {
      if (typeof v === 'string') raw.push(v)
      else if (v && typeof v === 'object') {
        const t = firstString(v as Record<string, unknown>, ['text', 'content', 'gap', 'suggestion', 'summary'])
        if (t) raw.push(t)
      }
    }
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const r of raw) {
    const t = clipText(r, 120).text
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
    if (out.length >= 6) break
  }
  return out
}

const PREFIX_ALIASES: Record<string, InspirationSourceKind> = {
  insp: 'inspiration',
  inspiration: 'inspiration',
  outline: 'outline',
  char: 'character',
  character: 'character',
  rel: 'relation',
  relation: 'relation',
  node: 'storyNode',
  storynode: 'storyNode',
  'story-node': 'storyNode',
  chap: 'chapter',
  chapter: 'chapter',
}

/** 解析 map 阶段单块要点；allowedKeys 给定时只保留合法来源，非法来源 ID 丢弃。 */
export function parseInspirationMapResponse(raw: string, allowedKeys?: Set<string>): RawDigestPoint[] {
  const data = extractJsonFromAiText(raw)
  let list: unknown[] = []
  if (Array.isArray(data)) list = data
  else if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    if (Array.isArray(o.points)) list = o.points
    else if (Array.isArray(o.results)) list = o.results
    else if (Array.isArray(o.items)) list = o.items
    else throw new Error('AI 返回内容缺少 points 字段')
  } else {
    throw new Error('AI 返回内容格式异常（应为 JSON 对象或数组）')
  }
  const out: RawDigestPoint[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (out.length >= 12) break
    let text = ''
    let ids: string[] = []
    if (typeof item === 'string') text = item
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>
      text = firstString(o, ['text', 'point', 'content', 'summary', 'title'])
      ids = normalizeSourceIds(o.sourceIds ?? o.source_ids ?? o.sources ?? o.refs ?? o.citations)
    }
    text = clipText(text, 120).text
    if (!text || seen.has(text)) continue
    if (allowedKeys) ids = ids.filter((id) => allowedKeys.has(id))
    seen.add(text)
    out.push({ text, sourceIds: ids })
  }
  return out
}

/** 解析最终归纳结果，并把模型返回的来源 ID 映射为真实来源标签（未知 ID 丢弃并计数）。 */
export function parseInspirationDigestResponse(raw: string, sources: InspirationSource[]): ParsedInspirationDigest {
  const data = extractJsonFromAiText(raw)
  let overview = ''
  let list: unknown[] = []
  let gapsRaw: unknown = []
  if (Array.isArray(data)) {
    list = data
  } else if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    const hasExplicitOverview = ['overview', 'conclusion', 'abstract', 'intro'].some(
      (k) => typeof o[k] === 'string' && (o[k] as string).trim()
    )
    overview = clipText(firstString(o, ['overview', 'summary', 'conclusion', 'abstract', 'intro']), 800).text
    if (Array.isArray(o.insights)) list = o.insights
    else if (Array.isArray(o.results)) list = o.results
    else if (Array.isArray(o.points)) list = o.points
    else if (Array.isArray(o.items)) list = o.items
    else if (!hasExplicitOverview && typeof o.title === 'string' && firstString(o, ['summary', 'content', 'description', 'desc', 'text', 'point'])) {
      list = [o]
    }
    gapsRaw = o.gaps ?? o.suggestions ?? o.todo ?? o.improvements ?? []
  } else {
    throw new Error('AI 返回内容格式异常（应为 JSON 对象或数组）')
  }

  const byKey = new Map<string, InspirationSource>()
  const byRaw = new Map<string, InspirationSource>()
  for (const s of sources) {
    byKey.set(s.key, s)
    if (!byRaw.has(s.id)) byRaw.set(s.id, s)
  }
  const resolve = (token: string): InspirationSource | null => {
    const t = token.trim()
    if (!t) return null
    const direct = byKey.get(t)
    if (direct) return direct
    if (byRaw.has(t)) return byRaw.get(t)!
    const m = /^([A-Za-z-]+)[:：](.+)$/.exec(t)
    if (m) {
      const alias = PREFIX_ALIASES[m[1].toLowerCase()]
      if (alias) {
        const k = `${SOURCE_PREFIX[alias]}:${m[2].trim()}`
        const hit = byKey.get(k)
        if (hit) return hit
      }
    }
    return null
  }

  const insights: InspirationDigestInsight[] = []
  let totalUnresolved = 0
  for (const item of list) {
    if (insights.length >= 12) break
    let summary = ''
    let title = ''
    let rawIds: string[] = []
    let tagsRaw: unknown = []
    if (typeof item === 'string') {
      summary = item
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>
      title = firstString(o, ['title', 'name', 'heading', 'topic', 'label'])
      summary = firstString(o, ['summary', 'content', 'description', 'desc', 'text', 'point'])
      rawIds = normalizeSourceIds(o.sourceIds ?? o.source_ids ?? o.sources ?? o.refs ?? o.citations)
      tagsRaw = o.tags ?? []
    }
    summary = clipText(summary, 400).text
    if (!summary) continue
    const resolved: InspirationSource[] = []
    const used = new Set<string>()
    let unresolved = 0
    for (const token of rawIds) {
      const src = resolve(token)
      if (!src) {
        unresolved++
        continue
      }
      if (used.has(src.key)) continue
      used.add(src.key)
      resolved.push(src)
      if (resolved.length >= 12) break
    }
    totalUnresolved += unresolved
    title = clipText(title || summary.slice(0, 14), 24).text || `要点 ${insights.length + 1}`
    insights.push({
      title,
      summary,
      sources: resolved,
      tags: normalizeTags(tagsRaw),
      unresolvedSourceCount: unresolved,
    })
  }
  const gaps = normalizeGaps(gapsRaw)
  if (!overview && !insights.length) {
    throw new Error('AI 返回中没有可用的归纳结果（缺少 overview 与 insights），请重试或更换模型')
  }
  return { overview, insights, gaps, unresolvedSourceCount: totalUnresolved }
}

/** 统计引用来源数量，供 UI / 落盘说明展示。 */
export function inspirationDigestStats(result: Pick<ParsedInspirationDigest, 'insights' | 'unresolvedSourceCount'>): {
  insightCount: number
  citedSourceCount: number
  unresolvedSourceCount: number
} {
  const keys = new Set<string>()
  for (const ins of result.insights) for (const s of ins.sources) keys.add(s.key)
  return {
    insightCount: result.insights.length,
    citedSourceCount: keys.size,
    unresolvedSourceCount: result.unresolvedSourceCount,
  }
}

// ------------------------------------------------------------------ 生成灵感副本

export interface InspirationDigestNoteMeta {
  scopeLabel: string
  bookTitle: string
  providerName?: string
  model?: string
  totalTokens?: number
  chunkCount?: number
  mode?: 'direct' | 'chunked'
  sourceCount: number
  createdAt: number
  truncated?: boolean
}

function fmtDateTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function formatInspirationDigestNote(
  result: ParsedInspirationDigest,
  meta: InspirationDigestNoteMeta
): { title: string; content: string; tags: string[] } {
  const stats = inspirationDigestStats(result)
  const lines: string[] = []
  lines.push(
    '【AI 归纳副本】本条由 AI 根据当前书素材归纳生成，仅新增本副本，未改动原始灵感、人物、大纲或节点。'
  )
  lines.push(`归纳范围：${meta.scopeLabel}`)
  lines.push(`生成时间：${fmtDateTime(meta.createdAt)}`)
  const modelBits: string[] = []
  if (meta.providerName) modelBits.push(meta.providerName)
  if (meta.model) modelBits.push(meta.model)
  if (modelBits.length) lines.push(`模型：${modelBits.join(' · ')}`)
  const metaBits: string[] = []
  if (meta.mode === 'chunked') metaBits.push(`分块 ${meta.chunkCount ?? 0} 块提取后汇总`)
  else metaBits.push('单次归纳')
  if (typeof meta.totalTokens === 'number' && meta.totalTokens > 0) metaBits.push(`tokens ${meta.totalTokens}`)
  metaBits.push(`提供素材 ${meta.sourceCount} 条`)
  metaBits.push(`引用来源 ${stats.citedSourceCount} 个`)
  if (meta.truncated) metaBits.push('部分超长内容已截断或省略')
  lines.push(`生成方式：${metaBits.join(' · ')}`)
  lines.push('')
  lines.push('一、总体归纳')
  lines.push(result.overview || '（无总体说明）')
  lines.push('')
  lines.push(`二、归纳与串联（${result.insights.length} 条）`)
  if (!result.insights.length) {
    lines.push('（无分条要点）')
  } else {
    result.insights.forEach((ins, i) => {
      lines.push(`${i + 1}. ${ins.title}`)
      lines.push(ins.summary)
      if (ins.tags.length) lines.push(`标签：${ins.tags.join('、')}`)
      if (ins.sources.length) {
        const extra = ins.unresolvedSourceCount
          ? `（另有 ${ins.unresolvedSourceCount} 个来源无效已忽略）`
          : ''
        lines.push(`来源：${ins.sources.map((s) => s.label).join('；')}${extra}`)
      } else {
        lines.push('来源：（未标注来源，请人工核对）')
      }
      if (i < result.insights.length - 1) lines.push('')
    })
  }
  if (result.gaps.length) {
    lines.push('')
    lines.push('三、可补充 / 待完善')
    for (const g of result.gaps) lines.push(`- ${g}`)
  }
  const title = clipText(`AI 归纳 · ${meta.scopeLabel}｜${meta.bookTitle}`, 42).text
  return { title, content: lines.join('\n'), tags: [AI_INSPIRATION_TAG, AI_INSPIRATION_DIGEST_TAG] }
}
