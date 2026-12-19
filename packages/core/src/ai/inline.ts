/**
 * 写作内联补全（L0 本地词库）纯函数。
 *
 * 从人物卡（姓名 / 别名 / 势力）、小说节点（关联名 / 重要内容关键词）和已写正文
 * 自动抽取人名、地名、术语与高频短词组，按光标前已输入的后缀做前缀匹配，
 * 返回可直接补到光标处的剩余文字。全程本地、零网络、零 token。
 *
 * 约定：
 * - 词条分两类：专名（proper，来自人物卡 / 节点，单字前缀也允许触发）与普通短语（来自正文统计）。
 * - 匹配从最后输入的最长后缀向短回退；遇到「后缀本身已是词库词条」即停止回退，
 *   避免把已写完的「生命」回退成「命」再提示「运」。
 * - 单字前缀只对专名，或正文出现 ≥ SINGLE_CHAR_MIN_FREQ 次的高频实词开放。
 */

export type InlineLexiconSource =
  | 'character'
  | 'alias'
  | 'faction'
  | 'node-link'
  | 'node-keyword'
  | 'phrase'
  | 'english'

export interface InlineLexiconEntry {
  word: string
  source: InlineLexiconSource
  /** 专名（人物 / 别名 / 势力 / 节点关联 / 节点关键词） */
  proper: boolean
  /** 正文出现次数（专名未在正文出现时为 0） */
  freq: number
  /** 排序权重（越大越优先） */
  weight: number
}

export interface InlineLexicon {
  entries: InlineLexiconEntry[]
  /** 实际扫描的正文字符数（原文长度，含标点） */
  scannedChars: number
  /** 是否因 maxTextChars 截断 */
  truncated: boolean
}

export interface InlineLexiconCharacterInput {
  name?: string
  aliases?: string[]
  faction?: string
}

export interface InlineLexiconNodeInput {
  title?: string
  keyPoints?: Array<{ text?: string; keywords?: string[] }>
  links?: Array<{ name?: string; note?: string }>
}

export type InlineLexiconChapterInput = string | { title?: string; content?: string }

export interface InlineLexiconInput {
  characters?: InlineLexiconCharacterInput[]
  storyNodes?: InlineLexiconNodeInput[]
  chapters?: InlineLexiconChapterInput[]
}

export interface BuildInlineLexiconOptions {
  /** 普通短语最少出现次数，默认 2 */
  minPhraseCount?: number
  /** 普通短语最短长度（中文），默认 2 */
  minPhraseLen?: number
  /** 普通短语最长长度（中文），默认 4 */
  maxPhraseLen?: number
  /** 最多扫描的正文字符数（超出截断，防止整书重建词库卡顿），默认 400_000 */
  maxTextChars?: number
  /** 普通短语词条上限（按权重取前 N），默认 20_000；专名不受限 */
  maxPhraseEntries?: number
}

export interface InlineMatchOptions {
  /** 最多返回候选数，默认 5 */
  maxResults?: number
  /** 中文后缀前缀最多取多少字，默认 8 */
  maxPrefixLen?: number
}

export interface InlineLexiconMatch {
  /** 命中的已输入后缀（如「秦」「生死」） */
  prefix: string
  /** 词库里的完整词条（如「秦浩」「生死眼」） */
  word: string
  /** 采纳时需要插入的剩余部分（如「浩」「眼」） */
  insert: string
  source: InlineLexiconSource
  proper: boolean
  freq: number
  weight: number
}

export const INLINE_LEXICON_DEFAULTS = {
  minPhraseCount: 2,
  minPhraseLen: 2,
  maxPhraseLen: 4,
  maxTextChars: 400_000,
  maxPhraseEntries: 20_000,
  maxResults: 5,
  maxPrefixLen: 8,
  singleCharMinFreq: 4,
} as const

/** 不能在单词开头触发补全的虚词 / 高频功能字（专名不受限）。 */
const STOP_START_CHARS = new Set(
  '的了着吗呢吧啊么嘛呀哦嗯啦和与及或而但就也很最更太被把让给从向对对于在有没不是这那哪我你他她它们个'.split(''),
)

/** 以这些字结尾的短语不作为补全候选（「看着」「他的」这类词尾）。 */
const STOP_END_CHARS = new Set('的了吗呢吧啊么嘛呀哦嗯啦'.split(''))

/** 单字前缀时不值得弹出的高频功能词（专名与双字以上前缀不受此表限制）。 */
const GENERIC_SINGLE_TRIGGER_WORDS = new Set([
  '一个', '一些', '一种', '一样', '一边', '一点', '一下', '一起', '一直', '一定', '一般', '一面', '一时',
  '我们', '你们', '他们', '她们', '它们', '自己', '什么', '怎么', '这个', '那个', '这些', '那些',
  '这里', '那里', '这样', '那样', '因为', '所以', '但是', '然后', '如果', '虽然', '可是', '不过',
  '还是', '或者', '只是', '就是', '不是', '没有', '可以', '已经', '应该', '需要', '时候', '起来',
  '出来', '下去', '上来', '下来', '过来', '回去', '回来', '进来', '进去', '出去',
])

const PROPER_TRIM_RE =
  /^[\s"'“”‘’「」『』《》〈〉()[\]（）【】,，。.、!！?？:：;；…—\-]+|[\s"'“”‘’「」『』《》〈〉()[\]（）【】,，。.、!！?？:：;；…—\-]+$/g

const PROPER_BASE: Record<Exclude<InlineLexiconSource, 'phrase' | 'english'>, number> = {
  character: 1200,
  alias: 1150,
  faction: 1080,
  'node-link': 1060,
  'node-keyword': 1040,
}

const CJK_RE = /[\u4e00-\u9fff]/
const CJK_RUN_RE = /[\u4e00-\u9fff]+/g
const ENGLISH_TOKEN_RE = /[A-Za-z][A-Za-z0-9_-]{1,}/g
const PROPER_CHARS_RE = /^[\u4e00-\u9fffA-Za-z0-9·•\-_.]+$/
const AI_COPY_TITLE_RE = /AI\s*续写|润色前原稿/i

/** 清洗专名：去首尾标点、限制长度与字符集；不合格返回空串。 */
export function normalizeProperName(raw: unknown): string {
  const s = String(raw ?? '').replace(PROPER_TRIM_RE, '').trim()
  if (s.length < 2 || s.length > 12) return ''
  if (!PROPER_CHARS_RE.test(s)) return ''
  if (!/[\u4e00-\u9fffA-Za-z]/.test(s)) return ''
  return s
}

function isAsciiWordChar(ch: string): boolean {
  return /[A-Za-z0-9_-]/.test(ch)
}

/** 取光标前用于匹配的「当前输入片段」：末尾连续汉字（最多 maxPrefixLen 字）或英文词（最多 24 字符）。 */
export function extractInlineTail(textBeforeCaret: string, maxPrefixLen: number = INLINE_LEXICON_DEFAULTS.maxPrefixLen): string {
  const t = String(textBeforeCaret || '').replace(/\u200b/g, '')
  if (!t) return ''
  const last = t[t.length - 1]
  if (CJK_RE.test(last)) {
    const limit = Math.max(1, Math.min(32, Math.floor(maxPrefixLen) || 8))
    let i = t.length - 1
    const start = Math.max(0, t.length - limit)
    while (i >= start && CJK_RE.test(t[i])) i--
    return t.slice(i + 1)
  }
  if (isAsciiWordChar(last)) {
    let i = t.length - 1
    const start = Math.max(0, t.length - 24)
    while (i >= start && isAsciiWordChar(t[i])) i--
    return t.slice(i + 1)
  }
  return ''
}

interface ProperDraft {
  source: Exclude<InlineLexiconSource, 'phrase' | 'english'>
  base: number
}

/** 构建本地词库（同步纯函数，调用方负责缓存与在切书 / 切章时重建）。 */
export function buildInlineLexicon(
  input: InlineLexiconInput,
  options: BuildInlineLexiconOptions = {},
): InlineLexicon {
  const minPhraseCount = Math.max(2, options.minPhraseCount ?? INLINE_LEXICON_DEFAULTS.minPhraseCount)
  const minPhraseLen = Math.max(2, options.minPhraseLen ?? INLINE_LEXICON_DEFAULTS.minPhraseLen)
  const maxPhraseLen = Math.max(minPhraseLen, options.maxPhraseLen ?? INLINE_LEXICON_DEFAULTS.maxPhraseLen)
  const maxTextChars = Math.max(0, options.maxTextChars ?? INLINE_LEXICON_DEFAULTS.maxTextChars)
  const maxPhraseEntries = Math.max(0, options.maxPhraseEntries ?? INLINE_LEXICON_DEFAULTS.maxPhraseEntries)

  // 1) 收集专名
  const properMap = new Map<string, ProperDraft>()
  const addProper = (raw: unknown, source: ProperDraft['source']) => {
    const word = normalizeProperName(raw)
    if (!word) return
    const base = PROPER_BASE[source]
    const prev = properMap.get(word)
    if (!prev || base > prev.base) properMap.set(word, { source, base })
  }
  const characters = Array.isArray(input.characters) ? input.characters : []
  for (const c of characters) {
    addProper(c?.name, 'character')
    if (Array.isArray(c?.aliases)) for (const a of c.aliases) addProper(a, 'alias')
    addProper(c?.faction, 'faction')
  }
  const nodes = Array.isArray(input.storyNodes) ? input.storyNodes : []
  for (const n of nodes) {
    if (Array.isArray(n?.links)) for (const l of n.links) addProper(l?.name, 'node-link')
    if (Array.isArray(n?.keyPoints)) {
      for (const k of n.keyPoints) {
        if (Array.isArray(k?.keywords)) for (const kw of k.keywords) addProper(kw, 'node-keyword')
      }
    }
  }

  // 2) 统计正文：中文 2–max 字 n-gram + 英文词
  const phraseCounts = new Map<string, number>()
  const englishCounts = new Map<string, { form: string; count: number }>()
  let scannedChars = 0
  let truncated = false
  const chapters = Array.isArray(input.chapters) ? input.chapters : []
  for (const raw of chapters) {
    if (scannedChars >= maxTextChars) {
      truncated = true
      break
    }
    const title = typeof raw === 'string' ? '' : String(raw?.title || '')
    if (title && AI_COPY_TITLE_RE.test(title)) continue
    let content = typeof raw === 'string' ? raw : String(raw?.content || '')
    if (!content) continue
    if (scannedChars + content.length > maxTextChars) {
      content = content.slice(0, Math.max(0, maxTextChars - scannedChars))
      truncated = true
    }
    if (!content) continue
    scannedChars += content.length

    CJK_RUN_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = CJK_RUN_RE.exec(content)) !== null) {
      const run = m[0]
      const runLen = run.length
      const maxN = Math.min(maxPhraseLen, runLen)
      for (let n = minPhraseLen; n <= maxN; n++) {
        for (let i = 0; i + n <= runLen; i++) {
          const g = run.slice(i, i + n)
          if (STOP_START_CHARS.has(g[0]) || STOP_END_CHARS.has(g[n - 1])) continue
          phraseCounts.set(g, (phraseCounts.get(g) || 0) + 1)
        }
      }
    }
    ENGLISH_TOKEN_RE.lastIndex = 0
    while ((m = ENGLISH_TOKEN_RE.exec(content)) !== null) {
      const form = m[0]
      if (form.length < 2 || form.length > 24) continue
      const key = form.toLowerCase()
      const cur = englishCounts.get(key)
      if (cur) cur.count += 1
      else englishCounts.set(key, { form, count: 1 })
    }
  }

  // 3) 生成词条
  const entries: InlineLexiconEntry[] = []
  const seen = new Set<string>()
  for (const [word, meta] of properMap) {
    const key = word.toLowerCase()
    const cjkFreq = phraseCounts.get(word) || 0
    const enFreq = /^[A-Za-z0-9_-]+$/.test(word) ? englishCounts.get(key)?.count || 0 : 0
    const freq = Math.max(cjkFreq, enFreq)
    entries.push({
      word,
      source: meta.source,
      proper: true,
      freq,
      weight: meta.base + Math.min(30, freq * 2),
    })
    seen.add(word)
    if (key !== word) seen.add(key)
  }

  const phrases: InlineLexiconEntry[] = []
  const properLower = new Set([...properMap.keys()].map((w) => w.toLowerCase()))
  for (const [word, count] of phraseCounts) {
    if (count < minPhraseCount) continue
    if (seen.has(word) || properLower.has(word.toLowerCase())) continue
    phrases.push({
      word,
      source: 'phrase',
      proper: false,
      freq: count,
      weight: count * 8 + word.length * 2,
    })
  }
  for (const [key, info] of englishCounts) {
    if (info.count < minPhraseCount) continue
    if (properLower.has(key)) continue
    if (!/^[A-Za-z]/.test(info.form)) continue
    phrases.push({
      word: info.form,
      source: 'english',
      proper: false,
      freq: info.count,
      weight: 50 + info.count * 8 + Math.min(10, info.form.length),
    })
  }
  phrases.sort((a, b) => b.weight - a.weight || b.word.length - a.word.length || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
  const limited = maxPhraseEntries > 0 ? phrases.slice(0, maxPhraseEntries) : []
  entries.push(...limited)

  return { entries, scannedChars, truncated }
}

// 按首字符（英文按小写）分桶的前缀索引；用 WeakMap 缓存，不序列化。
const indexCache = new WeakMap<InlineLexicon, Map<string, InlineLexiconEntry[]>>()

function getIndex(lexicon: InlineLexicon): Map<string, InlineLexiconEntry[]> {
  const cached = indexCache.get(lexicon)
  if (cached) return cached
  const idx = new Map<string, InlineLexiconEntry[]>()
  for (const e of lexicon.entries || []) {
    if (!e || !e.word) continue
    const first = e.word[0]
    const key = /[A-Za-z]/.test(first) ? first.toLowerCase() : first
    let arr = idx.get(key)
    if (!arr) idx.set(key, (arr = []))
    arr.push(e)
  }
  indexCache.set(lexicon, idx)
  return idx
}

function allowSingleCharPrefix(prefix: string, e: InlineLexiconEntry, ascii: boolean): boolean {
  if (e.proper) return true
  if (e.freq < INLINE_LEXICON_DEFAULTS.singleCharMinFreq) return false
  if (!ascii && STOP_START_CHARS.has(prefix)) return false
  if (GENERIC_SINGLE_TRIGGER_WORDS.has(e.word)) return false
  return true
}

/**
 * 根据光标前文本匹配词库，返回待补全候选（按权重降序）。
 * 没有合适候选时返回空数组。
 */
export function matchInlineLexicon(
  textBeforeCaret: string,
  lexicon: InlineLexicon | null | undefined,
  options: InlineMatchOptions = {},
): InlineLexiconMatch[] {
  if (!lexicon || !Array.isArray(lexicon.entries) || lexicon.entries.length === 0) return []
  const maxPrefixLen = Math.max(1, Math.min(32, Math.floor(options.maxPrefixLen ?? INLINE_LEXICON_DEFAULTS.maxPrefixLen)))
  const maxResults = Math.max(1, Math.floor(options.maxResults ?? INLINE_LEXICON_DEFAULTS.maxResults))
  const tail = extractInlineTail(textBeforeCaret, maxPrefixLen)
  if (!tail) return []
  const ascii = /^[A-Za-z0-9_-]+$/.test(tail)
  const maxK = ascii ? Math.min(tail.length, 24) : Math.min(tail.length, maxPrefixLen)
  const index = getIndex(lexicon)

  for (let k = maxK; k >= 1; k--) {
    const prefix = tail.slice(tail.length - k)
    const bucketKey = ascii ? prefix[0].toLowerCase() : prefix[0]
    const bucket = index.get(bucketKey)
    if (!bucket || bucket.length === 0) continue
    const lowPrefix = ascii ? prefix.toLowerCase() : prefix
    let exact = false
    const matches: InlineLexiconEntry[] = []
    for (const e of bucket) {
      const ew = ascii ? e.word.toLowerCase() : e.word
      if (ew === lowPrefix) {
        exact = true
        continue
      }
      if (!ew.startsWith(lowPrefix)) continue
      if (ew.length <= lowPrefix.length) continue
      if (k === 1 && !allowSingleCharPrefix(prefix, e, ascii)) continue
      matches.push(e)
    }
    if (matches.length > 0) {
      matches.sort(
        (a, b) =>
          b.weight - a.weight ||
          b.word.length - a.word.length ||
          (a.word < b.word ? -1 : a.word > b.word ? 1 : 0),
      )
      return matches.slice(0, maxResults).map((e) => ({
        prefix,
        word: e.word,
        insert: e.word.slice(prefix.length),
        source: e.source,
        proper: e.proper,
        freq: e.freq,
        weight: e.weight,
      }))
    }
    // 后缀本身已是词库词条：不再向更短前缀回退，避免把已写完的词接成另一个词
    if (exact) return []
  }
  return []
}
