import type { OutlineNode, StoryNode, StoryNodeKeyPoint, StoryNodeLink } from '../types.js'

/** 节点完成度：由重要内容清单派生；清单为空时看 manualDone。 */
export interface StoryNodeProgress {
  total: number
  done: number
  /** 0-100 完成百分比（按已勾选重要内容数量） */
  pct: number
  completed: boolean
}

export function nodeProgress(node: Pick<StoryNode, 'keyPoints' | 'manualDone'>): StoryNodeProgress {
  const kps = node.keyPoints ?? []
  const total = kps.length
  if (total === 0) {
    const completed = !!node.manualDone
    return { total: 0, done: 0, pct: completed ? 100 : 0, completed }
  }
  const done = kps.filter((k) => k.done).length
  return {
    total,
    done,
    pct: Math.round((done / total) * 100),
    completed: done === total,
  }
}

const STOP_PREFIXES = [
  '经历',
  '遭遇',
  '进入',
  '来到',
  '离开',
  '觉醒',
  '发现',
  '获得',
  '完成',
  '解决',
  '得知',
  '揭露',
  '前往',
  '回到',
  '参加',
  '成为',
  '突破',
  '击败',
  '救下',
  '得到',
  '失去',
  '初次',
  '第一次',
  '正式',
  '被迫',
  '主动',
  '最终',
]

const FILLER = /^(的|了|着|在|将|把|被|让|对|向|从|到|与|和|及|并|而|又|也|还|就|才|都|很|已|已经|曾经)$/

/**
 * 从一段重要内容描述中粗略切出可用于匹配的关键词（本地规则，无 AI）。
 * 优先按标点切分；较长片段会尝试去掉常见动词前缀，得到「退婚」「觉醒金手指」这类短语。
 */
export function extractKeywords(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (s: string) => {
    const t = s.trim()
    if (t.length < 2 || FILLER.test(t) || seen.has(t)) return
    seen.add(t)
    out.push(t)
  }
  const segments = (text || '')
    .split(/[、，,。.；;：:！!？?（）()「」『』《》【】\s/｜|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  for (const seg of segments) {
    add(seg)
    for (const p of STOP_PREFIXES) {
      if (seg.startsWith(p) && seg.length > p.length + 1) {
        add(seg.slice(p.length))
        break
      }
    }
  }
  return out
}

/** 某个重要内容的检测关键词：显式填写优先，否则自动提取。 */
export function keyPointKeywords(kp: Pick<StoryNodeKeyPoint, 'text' | 'keywords'>): string[] {
  const explicit = (kp.keywords ?? []).map((k) => k.trim()).filter((k) => k.length >= 2)
  if (explicit.length) return Array.from(new Set(explicit))
  return extractKeywords(kp.text)
}

export interface KeyPointMatch {
  id: string
  matched: boolean
  keywords: string[]
  hits: string[]
}

/**
 * 本地规则检测：章节正文是否已经出现各重要内容的关键词。
 * 结果只作为「建议」，由用户采纳后再勾选，不自动置完成，避免换说法/代称时误判。
 */
export function detectKeyPointMatches(text: string, keyPoints: StoryNodeKeyPoint[]): KeyPointMatch[] {
  const src = text || ''
  return keyPoints.map((kp) => {
    const keywords = keyPointKeywords(kp)
    const hits = keywords.filter((k) => src.includes(k))
    return { id: kp.id, matched: hits.length > 0, keywords, hits }
  })
}

export const STORY_NODE_LINK_KINDS: Array<{ id: StoryNodeLink['kind']; label: string }> = [
  { id: 'foreshadow', label: '伏笔' },
  { id: 'prop', label: '道具' },
  { id: 'character', label: '人物' },
  { id: 'faction', label: '势力' },
  { id: 'other', label: '其他' },
]

export function linkKindLabel(kind: StoryNodeLink['kind']): string {
  return STORY_NODE_LINK_KINDS.find((k) => k.id === kind)?.label ?? '其他'
}

/** 节点的状态（派生）：已完成 / 进行中（有内容或部分勾选）/ 未开始。 */
export function nodeStatus(node: Pick<StoryNode, 'keyPoints' | 'manualDone' | 'summary' | 'writingMs'>): 'done' | 'doing' | 'todo' {
  const p = nodeProgress(node)
  if (p.completed) return 'done'
  if (p.done > 0 || (node.summary || '').trim() || (node.writingMs ?? 0) > 0) return 'doing'
  return 'todo'
}

// ------------------------------------------------------------------ 大纲节点 ⇄ 小说节点 一键互转草稿

export interface OutlineToStoryDraft {
  title: string
  summary: string
}

/** 大纲节点 → 小说节点草稿：标题与补充内容直接作为节点标题与细纲；重要内容由作者后续自行补充。 */
export function outlineToStoryDraft(outline: Pick<OutlineNode, 'title' | 'content'>): OutlineToStoryDraft {
  const title = (outline.title || '').trim() || '未命名节点'
  const summary = (outline.content || '').trim()
  return { title, summary }
}

export interface StoryToOutlineDraft {
  title: string
  content: string
}

/**
 * 小说节点 → 大纲节点草稿：标题、细纲、重要内容清单、关联设定与节点信息整理成大纲的补充内容。
 * 输出为纯文本，便于在大纲/思维导图里继续编辑。
 */
export function storyNodeToOutlineDraft(
  node: Pick<StoryNode, 'title' | 'summary' | 'keyPoints' | 'links'> &
    Partial<Pick<StoryNode, 'dueDate' | 'plannedWords'>>
): StoryToOutlineDraft {
  const title = (node.title || '').trim() || '未命名节点'
  const lines: string[] = []
  const summary = (node.summary || '').trim()
  if (summary) lines.push(summary)

  const kps = node.keyPoints ?? []
  if (kps.length) {
    if (lines.length) lines.push('')
    lines.push('【重要内容】')
    kps.forEach((kp, i) => {
      const kw = (kp.keywords ?? []).map((k) => k.trim()).filter(Boolean)
      const tail = kw.length ? `（关键词：${kw.join('、')}）` : ''
      lines.push(`${i + 1}. ${kp.done ? '[已写]' : '[未写]'} ${kp.text}${tail}`)
    })
  }

  const links = node.links ?? []
  if (links.length) {
    if (lines.length) lines.push('')
    lines.push('【关联设定】')
    for (const l of links) {
      const label = linkKindLabel(l.kind)
      const note = l.note ? ` — ${l.note}` : ''
      const resolved = l.kind === 'foreshadow' ? (l.resolved ? '（已回收）' : '（未回收）') : ''
      lines.push(`- ${label}：${l.name}${note}${resolved}`)
    }
  }

  const meta: string[] = []
  if (node.dueDate) meta.push(`预计完成：${node.dueDate}`)
  if (node.plannedWords && node.plannedWords > 0) meta.push(`预计字数：${node.plannedWords}`)
  if (meta.length) {
    if (lines.length) lines.push('')
    lines.push(`【节点信息】${meta.join(' · ')}`)
  }

  return { title, content: lines.join('\n') }
}
