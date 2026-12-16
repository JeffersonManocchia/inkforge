/**
 * 小说节点「AI 完成度核对」的分批与结果解析（纯函数，网络调用在桌面端主进程）。
 *
 * 设计目标（多章节关联）：
 * - 一个节点可以关联多章；按「每批最多 6 章 / 约 6500 字」自动分批，避免一次送太长导致
 *   Token 过长、模型注意力分散或输出被截断；单章过长时按段落切片。
 * - 每批都让 AI 对该节点的全部重要内容逐项判断。
 * - 全部批次结果按「重要内容」做 OR 合并：任意一批有合法证据判定命中即视为命中；
 *   完成度仍由「重要内容清单」勾选数派生（命中项需用户采纳后才勾选，可手动取消）。
 * - 证据必须是该批正文中的原文摘录（忽略空白差异）；证据缺失/对不上时该命中作废并标记原因。
 */
import type { StoryNode, StoryNodeKeyPoint } from '../types.js'

export const NODE_EVAL_MAX_CHARS = 6500
export const NODE_EVAL_MAX_CHAPTERS = 6
export const NODE_EVAL_MAX_LISTED_CHAPTERS = 60

export interface NodeEvalChapterInput {
  id: string
  title: string
  content: string
  volumeTitle?: string
}

export interface NodeEvalBatchChapter {
  chapterId: string
  chapterTitle: string
  volumeTitle?: string
  /** 本章被切成多片时的序号（从 1 开始）与总片数 */
  part: number
  parts: number
  content: string
}

export interface NodeEvalBatch {
  /** 从 1 开始 */
  index: number
  chapters: NodeEvalBatchChapter[]
  /** 送入模型的文本（含段落/章节标题头） */
  text: string
  /** 仅正文拼接（用于校验证据是否原文子串） */
  sourceText: string
  chars: number
}

export interface BuildNodeEvalOptions {
  maxCharsPerBatch?: number
  maxChaptersPerBatch?: number
}

/** 将单章正文按段落切成不超过 maxChars 的片段；超长段落硬切。 */
export function splitChapterContent(content: string, maxChars: number): string[] {
  const text = (content || '').replace(/\r\n/g, '\n')
  if (!text.trim()) return []
  const limit = Math.max(200, Math.floor(maxChars))
  if (text.length <= limit) return [text]
  const paragraphs = text.split('\n')
  const chunks: string[] = []
  let cur = ''
  const flush = () => {
    if (cur.trim()) chunks.push(cur)
    cur = ''
  }
  for (const para of paragraphs) {
    if (para.length > limit) {
      flush()
      for (let i = 0; i < para.length; i += limit) chunks.push(para.slice(i, i + limit))
      continue
    }
    const nextLen = cur ? cur.length + 1 + para.length : para.length
    if (nextLen > limit) flush()
    cur = cur ? `${cur}\n${para}` : para
  }
  flush()
  return chunks
}

/** 把多章正文按字数与章数上限打包成若干批。空章节会被跳过；无内容时返回 []。 */
export function buildNodeEvalBatches(
  chapters: NodeEvalChapterInput[],
  opts: BuildNodeEvalOptions = {}
): NodeEvalBatch[] {
  const maxChars = Math.max(200, opts.maxCharsPerBatch ?? NODE_EVAL_MAX_CHARS)
  const maxChapters = Math.max(1, opts.maxChaptersPerBatch ?? NODE_EVAL_MAX_CHAPTERS)
  const chunks: NodeEvalBatchChapter[] = []
  for (const ch of chapters) {
    const parts = splitChapterContent(ch.content, maxChars)
    parts.forEach((content, i) => {
      chunks.push({
        chapterId: ch.id,
        chapterTitle: ch.title || '未命名章节',
        ...(ch.volumeTitle ? { volumeTitle: ch.volumeTitle } : {}),
        part: i + 1,
        parts: parts.length,
        content,
      })
    })
  }
  if (!chunks.length) return []

  const groups: NodeEvalBatchChapter[][] = []
  let cur: NodeEvalBatchChapter[] = []
  let curChars = 0
  for (const chunk of chunks) {
    const addLen = (cur.length ? 1 : 0) + chunk.content.length
    if (cur.length && (cur.length >= maxChapters || curChars + addLen > maxChars)) {
      groups.push(cur)
      cur = []
      curChars = 0
    }
    cur.push(chunk)
    curChars += (cur.length > 1 ? 1 : 0) + chunk.content.length
  }
  if (cur.length) groups.push(cur)

  return groups.map((group, gi) => {
    const parts = group.map((c, i) => {
      const head = `【第${i + 1}段｜${c.volumeTitle ? `${c.volumeTitle} / ` : ''}${c.chapterTitle}${
        c.parts > 1 ? `（片段 ${c.part}/${c.parts}）` : ''
      }】`
      return `${head}\n${c.content}`
    })
    const sourceText = group.map((c) => c.content).join('\n')
    return {
      index: gi + 1,
      chapters: group,
      text: parts.join('\n\n'),
      sourceText,
      chars: sourceText.length,
    }
  })
}

export interface RawKeyPointEval {
  keyPointId: string
  matched: boolean
  confidence: number
  evidence: string
  reason: string
  /** AI 声称命中但证据为空/不是正文原文摘录，已按未命中处理 */
  invalidEvidence?: boolean
}

function stripCodeFence(raw: string): string {
  let s = (raw || '').trim()
  const fence = /^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/m.exec(s)
  if (fence) s = fence[1].trim()
  // 去掉模型偶尔加的前后缀说明，只取最外层 JSON
  const firstObj = s.indexOf('{')
  const firstArr = s.indexOf('[')
  let start = -1
  let end = -1
  if (firstObj >= 0 && (firstArr < 0 || firstObj < firstArr)) {
    start = firstObj
    end = s.lastIndexOf('}')
  } else if (firstArr >= 0) {
    start = firstArr
    end = s.lastIndexOf(']')
  }
  if (start >= 0 && end > start) s = s.slice(start, end + 1)
  return s.trim()
}

/** 从模型返回文本中提取 JSON（容忍 ```json 代码块与前后说明文字）。 */
export function extractJsonFromAiText(raw: string): unknown {
  const s = stripCodeFence(raw)
  if (!s) throw new Error('AI 返回内容为空')
  try {
    return JSON.parse(s)
  } catch {
    throw new Error('AI 返回的内容不是合法 JSON')
  }
}

function compactWhitespace(s: string): string {
  return (s || '').replace(/[\s\u3000]+/g, '')
}

function clampConfidence(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  if (!Number.isFinite(n)) return 0
  const x = n > 1 && n <= 100 ? n / 100 : n
  return Math.round(Math.max(0, Math.min(1, x)) * 100) / 100
}

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') return /^(true|yes|1|是|命中)$/i.test(v.trim())
  if (typeof v === 'number') return v === 1
  return false
}

/**
 * 解析单批 AI 核对结果，并对齐到节点的重要内容清单。
 * - 容忍字段别名：keyPointId / id / key_point_id / index（1 基序号）
 * - matched=true 但证据为空或不是正文原文（忽略空白差异）时，强制 matched=false 并标记 invalidEvidence
 * - 模型漏掉的项补为未命中
 */
export function parseNodeEvalResponse(
  raw: string,
  keyPoints: Array<Pick<StoryNodeKeyPoint, 'id' | 'text'>>,
  sourceText: string
): RawKeyPointEval[] {
  const data = extractJsonFromAiText(raw)
  const list: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? (() => {
          const o = data as Record<string, unknown>
          if (Array.isArray(o.results)) return o.results
          if (Array.isArray(o.items)) return o.items
          if (Array.isArray(o.keyPoints)) return o.keyPoints
          return []
        })()
      : []
  const byId = new Map<string, RawKeyPointEval>()
  const src = sourceText || ''
  const compactSrc = compactWhitespace(src)
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    let kpId = ''
    if (typeof o.keyPointId === 'string') kpId = o.keyPointId
    else if (typeof o.key_point_id === 'string') kpId = o.key_point_id
    else if (typeof o.id === 'string' && keyPoints.some((k) => k.id === o.id)) kpId = o.id
    else if (typeof o.index === 'number' || typeof o.index === 'string') {
      const idx = Math.floor(Number(o.index))
      if (idx >= 1 && idx <= keyPoints.length) kpId = keyPoints[idx - 1].id
    }
    if (!kpId || !keyPoints.some((k) => k.id === kpId)) continue
    const claimed = toBool(o.matched ?? o.done ?? o.hit)
    const confidence = clampConfidence(o.confidence ?? o.score)
    /** 证据兼容 evidence / quote / excerpt */
    const evRaw = o.evidence ?? o.quote ?? o.excerpt
    let evidence = typeof evRaw === 'string' ? evRaw.trim().slice(0, 300) : ''
    const reasonRaw = o.reason ?? o.note ?? o.explanation
    let reason = typeof reasonRaw === 'string' ? reasonRaw.trim().slice(0, 300) : ''
    let matched = claimed
    let invalidEvidence = false
    if (claimed) {
      if (!evidence) {
        matched = false
        invalidEvidence = true
        reason = `AI 判定命中但未给出原文证据，已忽略${reason ? `（${reason}）` : ''}`
      } else {
        const valid = src.includes(evidence) || (compactWhitespace(evidence).length >= 2 && compactSrc.includes(compactWhitespace(evidence)))
        if (!valid) {
          matched = false
          invalidEvidence = true
          reason = `AI 引用的证据未在正文中找到，已忽略该命中${reason ? `（${reason}）` : ''}`
        }
      }
    } else if (!reason) {
      reason = 'AI 判定未写到'
    }
    const prev = byId.get(kpId)
    if (!prev || (matched && !prev.matched)) {
      byId.set(kpId, {
        keyPointId: kpId,
        matched,
        confidence,
        evidence,
        reason,
        ...(invalidEvidence ? { invalidEvidence: true } : {}),
      })
    }
  }
  return keyPoints.map(
    (kp) =>
      byId.get(kp.id) ?? {
        keyPointId: kp.id,
        matched: false,
        confidence: 0,
        evidence: '',
        reason: 'AI 未返回该项结果',
      }
  )
}

export interface NodeEvalBatchOutcome {
  batchIndex: number
  results: RawKeyPointEval[]
}

export interface KeyPointEvalResult {
  keyPointId: string
  text: string
  matched: boolean
  confidence: number
  evidence: string
  reason: string
  /** 判定命中的批次序号（从 1 开始） */
  batchIndexes: number[]
  /** 该节点共参与核对的批次数 */
  evaluatedBatches: number
  /** 至少有一批 AI 声称命中但证据无效（且最终没有有效命中） */
  invalidEvidence?: boolean
}

/** 合并多批核对结果：按重要内容 OR 合并（合法证据的命中任一即命中），取置信度最高的一条证据。 */
export function mergeNodeEvalResults(
  keyPoints: Array<Pick<StoryNodeKeyPoint, 'id' | 'text'>>,
  outcomes: NodeEvalBatchOutcome[]
): KeyPointEvalResult[] {
  return keyPoints.map((kp) => {
    let best: { confidence: number; evidence: string; reason: string; batchIndex: number } | null = null
    const matchedBatches: number[] = []
    let invalid = false
    let fallbackReason = ''
    let failedReason = ''
    for (const o of outcomes) {
      const r = o.results.find((x) => x.keyPointId === kp.id)
      if (!r) continue
      if (r.matched) {
        matchedBatches.push(o.batchIndex)
        if (!best || r.confidence > best.confidence) {
          best = {
            confidence: r.confidence,
            evidence: r.evidence,
            reason: r.reason,
            batchIndex: o.batchIndex,
          }
        }
      } else {
        if (r.invalidEvidence) invalid = true
        if (r.reason) {
          if (r.reason.includes('未返回')) fallbackReason = r.reason
          else if (!failedReason) failedReason = r.reason
        }
      }
    }
    if (best) {
      return {
        keyPointId: kp.id,
        text: kp.text,
        matched: true,
        confidence: best.confidence,
        evidence: best.evidence,
        reason: best.reason || 'AI 判定已写到（证据见左）',
        batchIndexes: Array.from(new Set(matchedBatches)),
        evaluatedBatches: outcomes.length,
      }
    }
    return {
      keyPointId: kp.id,
      text: kp.text,
      matched: false,
      confidence: 0,
      evidence: '',
      reason: failedReason || fallbackReason || '未判定命中',
      batchIndexes: [],
      evaluatedBatches: outcomes.length,
      ...(invalid ? { invalidEvidence: true } : {}),
    }
  })
}

/** 便捷封装：把多章打包分批调用结果合并成节点结论（不做网络请求）。 */
export function nodeEvalProgress(result: Pick<KeyPointEvalResult, 'matched'>[]): { done: number; total: number; pct: number } {
  const total = result.length
  const done = result.filter((r) => r.matched).length
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 }
}

/** 供提示词与界面使用：节点摘要信息。 */
export function nodeEvalSubject(node: Pick<StoryNode, 'title' | 'summary' | 'keyPoints'>) {
  return {
    title: node.title || '未命名节点',
    summary: (node.summary || '').trim(),
    keyPoints: node.keyPoints.map((k, i) => ({ id: k.id, index: i + 1, text: k.text })),
  }
}
