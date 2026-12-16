/**
 * AI 续写（卡文辅助）：提示词构造、上下文截取与输出清洗（纯函数）。
 *
 * 安全边界：续写结果永远只是「提案」，不在正文编辑器内联修改；
 * 由独立确认窗口展示，作者确认后才追加到章节末尾，未确认关闭则保存为章节副本。
 */
import type { ChatMessage } from './chat.js'

/** 续写最多参考的原文末尾字符数（控制 token，避免超长章节整章发送）。 */
export const CONTINUE_CONTEXT_MAX = 3600
export const CONTINUE_TARGET_MIN = 150
export const CONTINUE_TARGET_MAX = 2000
/** 续写篇幅默认值（约数）。 */
export const CONTINUE_TARGET_DEFAULT = 600
/** 确认窗口可选篇幅档位。 */
export const CONTINUE_TARGET_OPTIONS = [300, 600, 1000] as const

export interface ContinuePromptOptions {
  bookTitle?: string
  volumeTitle?: string
  chapterTitle?: string
  /** 本章关联小说节点的细纲 / 重要内容摘要（仅作方向参考） */
  nodeHint?: string
  /** 人物卡名单（仅作称呼参考） */
  characterHint?: string
  /** 期望续写字数（约数） */
  targetChars?: number
  /** 参考上下文上限，默认 CONTINUE_CONTEXT_MAX */
  maxContextChars?: number
}

/** 把期望字数规范到允许范围（非数字时回落默认值）。 */
export function clampContinueTarget(n?: number): number {
  const num = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : CONTINUE_TARGET_DEFAULT
  return Math.max(CONTINUE_TARGET_MIN, Math.min(CONTINUE_TARGET_MAX, num || CONTINUE_TARGET_DEFAULT))
}

/** 截取原文末尾用于续写的上下文（统一换行、去掉末尾空白；超长时只保留末尾）。 */
export function pickContinueContext(original: string, maxChars = CONTINUE_CONTEXT_MAX): string {
  const text = (original || '').replace(/\r\n?/g, '\n').trim()
  const limit = Math.max(200, Math.floor(maxChars || CONTINUE_CONTEXT_MAX))
  if (text.length <= limit) return text
  return text.slice(-limit)
}

/**
 * 构造续写对话消息：
 * - system 约束：只输出新增正文、不重复/改写原文、延续人称视角文风、无标题/解释/Markdown；
 * - user 提供作品信息、可选细纲与人物名单、原文（超长仅取末尾）与目标篇幅。
 */
export function buildContinueMessages(original: string, opts: ContinuePromptOptions = {}): ChatMessage[] {
  const target = clampContinueTarget(opts.targetChars)
  const normalized = (original || '').replace(/\r\n?/g, '\n').trimEnd()
  const context = pickContinueContext(normalized, opts.maxContextChars ?? CONTINUE_CONTEXT_MAX)
  const truncated = context.length < normalized.length
  const system = [
    '你是专业的中文网络小说写手，负责在作者卡文时紧接当前章节末尾续写一段正文。必须遵守：',
    '1. 只输出新增的续写正文，绝对不要重复、改写、概括或总结已提供的原文；从原文最后一个字之后自然接续。',
    '2. 严格延续原文的人称、视角、时态、文风、语气、人物称呼与叙事节奏，不要突然换风格或跳到无关场景（除非原文末尾正在切换场景）。',
    '3. 通过对话、动作、环境或心理描写自然推进情节，保持画面感与段落节奏；参考细纲或人物名单仅供把握方向，不要照抄，不要剧透未提供的设定，不要强行收束结局。',
    '4. 不要出现章节标题、序号、小标题、「续写：」等前缀、任何解释说明、作者旁白、括号选项、Markdown 或代码块。',
    `5. 分段书写，每段单独一行；续写长度控制在约 ${target} 字（可上下浮动约 15%）。`,
    '6. 只输出续写正文本身，不要附加任何前后说明。',
  ].join('\n')

  const lines: string[] = []
  const info = [
    opts.bookTitle ? `书名：${opts.bookTitle}` : '',
    opts.volumeTitle ? `卷：${opts.volumeTitle}` : '',
    opts.chapterTitle ? `当前章节：${opts.chapterTitle}` : '',
  ].filter(Boolean)
  if (info.length) lines.push(`【作品信息】${info.join('；')}`)

  const nodeHint = (opts.nodeHint || '').trim().slice(0, 800)
  if (nodeHint) {
    lines.push('【本章细纲参考（仅供把握方向，不要照抄或生硬复述）】')
    lines.push(nodeHint)
  }
  const characterHint = (opts.characterHint || '').trim().slice(0, 400)
  if (characterHint) {
    lines.push(`【人物名单（仅用于称呼与设定一致，不必全部出场）】${characterHint}`)
  }

  lines.push(
    truncated
      ? `【当前章节正文·末尾节选（前文已省略，共 ${context.length} 字；请紧接最后一个字之后续写）】`
      : `【当前章节正文（共 ${context.length} 字；请紧接最后一个字之后续写）】`
  )
  lines.push('"""')
  lines.push(context)
  lines.push('"""')
  lines.push(
    `请紧接上面正文的最后一个字之后自然续写，只输出新增的续写正文，不要重复原文；篇幅约 ${target} 字，分段书写，每段一行。`
  )
  return [
    { role: 'system', content: system },
    { role: 'user', content: lines.join('\n') },
  ]
}

/**
 * 清洗续写输出：去整段代码围栏、去「续写：」等常见前缀、统一换行，
 * 并在模型重复输出原文末尾时剥离该重复片段（只看末尾短后缀，避免误删正常续写）。
 */
export function cleanContinueOutput(raw: string, original?: string): string {
  let s = (raw || '').replace(/\r\n?/g, '\n').trim()
  const fence = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n```\s*$/.exec(s)
  if (fence) s = fence[1].trim()
  else {
    // 只有开头/结尾围栏行（或空围栏）时逐行去掉
    const lines = s.split('\n')
    if (lines.length && /^```[a-zA-Z]*\s*$/.test(lines[0])) lines.shift()
    if (lines.length && /^```\s*$/.test(lines[lines.length - 1])) lines.pop()
    s = lines.join('\n').trim()
  }
  s = s.replace(
    /^(?:(?:以下(?:是|为))?(?:AI)?续写(?:的)?(?:正文|内容|部分)?|续写|后续(?:正文|内容)?|正文|接下来(?:的)?(?:正文|内容)?)\s*[:：]\s*/i,
    ''
  )
  s = s.trim()
  if (original) {
    const tail = original.replace(/\r\n?/g, '\n').trimEnd()
    const maxLen = Math.min(120, tail.length)
    for (let len = maxLen; len >= 12; len--) {
      const suffix = tail.slice(-len).trim()
      if (suffix.length < 12) continue
      if (s.startsWith(suffix)) {
        s = s.slice(suffix.length).replace(/^[”"’'」』]?\s*\n?/, '').trim()
        break
      }
    }
  }
  return s
}
