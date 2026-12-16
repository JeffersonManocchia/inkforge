/**
 * 模型列表发现（OpenAI 兼容 `GET {baseUrl}/models`）。
 * 纯函数：只推导地址、解析响应；网络请求在主进程。
 */

/** 由 Base URL 推导模型列表地址：保留路径前缀（/v1、/api/paas/v4 等）再拼 /models。 */
export function modelsEndpointFor(baseUrl: string): string | null {
  const trimmed = (baseUrl || '').trim()
  if (!trimmed) return null
  try {
    const u = new URL(trimmed)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const path = u.pathname.replace(/\/+$/, '')
    return `${u.origin}${path}/models`
  } catch {
    return null
  }
}

/**
 * 解析 `/models` 响应。
 * - OpenAI 兼容：`{ object: 'list', data: [{ id }] }`
 * - Ollama 原生风格：`{ models: [{ name }] }`
 * - 也容忍直接返回字符串数组。
 * 无法识别的结构抛错（不静默当成空列表）。
 */
export function parseModelList(raw: unknown): string[] {
  const list: unknown[] = []
  if (Array.isArray(raw)) {
    list.push(...raw)
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (Array.isArray(obj.data)) list.push(...obj.data)
    else if (Array.isArray(obj.models)) list.push(...obj.models)
    else throw new Error('模型列表返回格式异常：缺少 data 或 models 数组')
  } else {
    throw new Error('模型列表返回格式异常（不是 JSON 对象）')
  }

  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list) {
    let id = ''
    if (typeof item === 'string') {
      id = item
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>
      if (typeof o.id === 'string') id = o.id
      else if (typeof o.name === 'string') id = o.name
      else if (typeof o.model === 'string') id = o.model
    }
    id = id.trim()
    if (!id || id.length > 200 || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** 合并模型列表（保序去重、过滤空白与超长项），用于保存用户模型清单。 */
export function mergeModelIds(...lists: Array<readonly unknown[] | undefined | null>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const list of lists) {
    if (!list) continue
    for (const item of list) {
      if (typeof item !== 'string') continue
      const id = item.trim()
      if (!id || id.length > 200 || seen.has(id)) continue
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

/**
 * 模型是否属于「免费档」的本地标注（仅用于界面备注，最终以厂商控制台为准）。
 * - 智谱：GLM-*-Flash 长期免费档
 * - 混元：hunyuan-lite 长期免费
 * - 硅基流动：预设里列出的 0 元小模型
 * - OpenRouter：模型 ID 带 `:free` 后缀
 * - 本机 Ollama：本地推理，无 API 费用
 * 返回标签文案；无法判定时返回空字符串（不臆测付费/免费）。
 */
const SILICONFLOW_FREE_MODELS = new Set([
  'THUDM/GLM-4-9B-0414',
  'THUDM/GLM-Z1-9B-0414',
  'Qwen/Qwen2.5-7B-Instruct',
])

export function modelFreeTag(providerId: string, modelId: string): string {
  const id = (modelId || '').trim()
  if (!id) return ''
  const lower = id.toLowerCase()
  if (providerId === 'zhipu') {
    if (/(^|[/-])glm[-._a-z0-9]*flash/i.test(id)) return '免费'
    return ''
  }
  if (providerId === 'hunyuan') {
    return lower === 'hunyuan-lite' || lower.startsWith('hunyuan-lite-') ? '免费' : ''
  }
  if (providerId === 'siliconflow') {
    return SILICONFLOW_FREE_MODELS.has(id) ? '免费' : ''
  }
  if (providerId === 'openrouter') {
    return /:free$/i.test(id) ? '免费' : ''
  }
  if (providerId === 'ollama') return '本地'
  return ''
}
