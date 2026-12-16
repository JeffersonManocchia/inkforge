/**
 * OpenAI 兼容 Chat Completions 的纯函数：地址推导、响应解析、错误翻译。
 * 实际网络请求在主进程（electron/ai.ts），渲染进程只拿文本结果。
 */

export type ChatRole = 'system' | 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  content: string
}

export interface ChatUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface ParsedChatResponse {
  content: string
  finishReason: string
  model: string
  usage: ChatUsage
}

/** 由 Base URL 推导 Chat Completions 地址：保留路径前缀（/v1、/api/paas/v4 等）再拼 /chat/completions。 */
export function chatEndpointFor(baseUrl: string): string | null {
  const trimmed = (baseUrl || '').trim()
  if (!trimmed) return null
  try {
    const u = new URL(trimmed)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const path = u.pathname.replace(/\/+$/, '')
    if (/\/chat\/completions$/i.test(path)) return `${u.origin}${path}`
    return `${u.origin}${path}/chat/completions`
  } catch {
    return null
  }
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') {
          const p = part as Record<string, unknown>
          if (typeof p.text === 'string') return p.text
          if (typeof p.content === 'string') return p.content
        }
        return ''
      })
      .join('')
  }
  return ''
}

/** 解析 /chat/completions 响应；兼容 content 为字符串或分段数组、choices[0].text。 */
export function parseChatCompletion(raw: unknown): ParsedChatResponse {
  if (!raw || typeof raw !== 'object') throw new Error('AI 返回格式异常（不是 JSON 对象）')
  const obj = raw as Record<string, unknown>
  const choices = Array.isArray(obj.choices) ? obj.choices : []
  const first = choices[0] && typeof choices[0] === 'object' ? (choices[0] as Record<string, unknown>) : null
  if (!first) throw new Error('AI 返回中没有 choices（请检查模型 ID 是否支持对话接口）')
  const message = first.message && typeof first.message === 'object' ? (first.message as Record<string, unknown>) : null
  let content = ''
  if (message) content = contentToText(message.content)
  if (!content && typeof first.text === 'string') content = first.text
  content = content.replace(/^\uFEFF/, '')
  if (!content.trim()) {
    throw new Error('AI 返回了空内容（可能被内容安全策略拦截、模型不支持该任务，或输出额度不足被截断）')
  }
  const usageRaw = obj.usage && typeof obj.usage === 'object' ? (obj.usage as Record<string, unknown>) : {}
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    content: content.trim(),
    finishReason: typeof first.finish_reason === 'string' ? first.finish_reason : '',
    model: typeof obj.model === 'string' ? obj.model : '',
    usage: {
      promptTokens: num(usageRaw.prompt_tokens),
      completionTokens: num(usageRaw.completion_tokens),
      totalTokens: num(usageRaw.total_tokens),
    },
  }
}

/** 从各类错误响应中尽量抽出厂商原始报错文字。 */
export function extractAiErrorMessage(raw: unknown): string {
  if (!raw) return ''
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (!t || t.startsWith('<')) return ''
    try {
      return extractAiErrorMessage(JSON.parse(t))
    } catch {
      return t.slice(0, 200)
    }
  }
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    for (const key of ['error', 'message', 'msg', 'detail', 'error_msg']) {
      const v = o[key]
      if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 240)
      if (v && typeof v === 'object') {
        const inner = v as Record<string, unknown>
        for (const k of ['message', 'msg', 'detail', 'code']) {
          if (typeof inner[k] === 'string' && (inner[k] as string).trim()) {
            const code = typeof inner.code === 'string' && k !== 'code' ? `（${inner.code}）` : ''
            return `${inner[k]}${code}`.slice(0, 240)
          }
        }
      }
    }
  }
  return ''
}

/**
 * 部分模型默认开启「深度思考 / 推理」，会在正文之前消耗大量 reasoning tokens：
 * 输出额度较小时正文为空或极度变慢。智谱 GLM-4.5 及以上（含 GLM-4.7-Flash / GLM-5 系列）
 * 支持在请求体里用 thinking:{type:'disabled'} 关闭思考，返回真正的答案。
 */
export function shouldDisableThinking(providerId: string, model: string): boolean {
  if (providerId !== 'zhipu') return false
  return /^glm-(?:4\.[5-9]|5)(?:[.\-]|$)/i.test((model || '').trim())
}

/**
 * 免费模型通道拥堵（429 / 1305）时的同厂商备用模型：
 * 仅当主模型确认是该厂商的免费拥堵型号时给出，避免把付费模型卷进来。
 */
export function congestionFallbackModel(providerId: string, model: string): string | null {
  if (providerId !== 'zhipu') return null
  const m = (model || '').trim().toLowerCase()
  if (m === 'glm-4.7-flash') return 'glm-4-flash'
  return null
}

/** 把 Chat Completions 的 HTTP 错误翻译成可操作的中文提示，并附厂商原文。 */
export function explainChatError(status: number, raw: unknown): string {
  const detail = extractAiErrorMessage(raw)
  let base = ''
  if (status === 401 || status === 403) {
    base = `API Key 无效或无权限（HTTP ${status}）：请确认填的是密钥值本身（不是密钥 ID / 名称），并检查是否已在控制台开通该模型`
  } else if (status === 404) {
    base = `接口或模型不存在（HTTP ${status}）：请检查 Base URL 是否带对路径前缀，以及模型 ID 是否正确`
  } else if (status === 400) {
    base = `请求被拒绝（HTTP ${status}）：可能是模型不支持对话 / 参数超出限制，请换一个模型或缩短文本`
  } else if (status === 429) {
    if (/1305|访问量过大|访问过于频繁|当前繁忙/.test(detail)) {
      base = `模型当前访问量过大（HTTP 429，厂商错误码 1305）：这是厂商免费模型通道拥堵，不是你的 API Key 或额度问题（控制台可能仍显示「未使用」）；已自动重试仍未成功，请稍等片刻再试，或在「AI 额度」窗口换用其它模型（如 GLM-4-Flash）`
    } else if (/1113|余额不足|欠费|无可用资源包/.test(detail)) {
      base = `账户余额不足或无可用资源包（HTTP 429，厂商错误码 1113）：请到厂商控制台充值或切换免费模型，或换用其他厂商`
    } else {
      base = `请求被限流（HTTP 429）：免费档通常有速率 / 并发限制，请稍后再试、换用其他模型，或稍后用其他厂商`
    }
  } else if (status >= 500) {
    base = `服务商暂时不可用（HTTP ${status}），请稍后重试`
  } else {
    base = `请求失败（HTTP ${status}）`
  }
  return detail ? `${base}；厂商返回：${detail}` : base
}
