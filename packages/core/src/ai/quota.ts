/**
 * 各家 AI 服务的「额度 / 余额查询」适配（纯函数，无网络依赖）。
 * - 请求地址由内置预设 + 用户可改的 Base URL 推导；只读 GET，不触发推理与扣费。
 * - 解析器只认公开文档里的响应字段，字段缺失时给出可读错误，不静默返回 0。
 */
import type { AiProviderPreset } from './providers.js'

export interface QuotaItem {
  key: 'total' | 'grant' | 'cash' | 'used' | 'limit' | 'other'
  label: string
  amount: number | null
}

export interface ParsedQuota {
  currency: string
  total: number | null
  items: QuotaItem[]
  note?: string
}

export interface QuotaSnapshot {
  ok: boolean
  providerId: string
  currency: string
  total: number | null
  items: QuotaItem[]
  note?: string
  error?: string
  httpStatus?: number
  fetchedAt: number
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** 把字符串或数字金额转成 number；空串 / 非法值返回 null。 */
export function toAmount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    const s = v.trim()
    if (!s) return null
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6
}

/**
 * 推导额度查询地址。
 * - 相对路径端点（/v1/...、/user/balance）：取用户 Base URL 的 origin 拼接，
 *   这样把 Base URL 指向镜像/代理（或本地 mock）时查询也走同一站点。
 * - 完整 URL 端点（OpenRouter）：固定使用预设地址。
 * - 不支持查询的厂商返回 null。
 */
export function quotaEndpointFor(provider: Pick<AiProviderPreset, 'quota'>, baseUrl: string): string | null {
  if (!provider.quota.supported) return null
  const ep = provider.quota.endpoint
  if (!ep) return null
  if (/^https?:\/\//i.test(ep)) return ep
  try {
    const origin = new URL(baseUrl).origin
    return `${origin}${ep.startsWith('/') ? '' : '/'}${ep}`
  } catch {
    return null
  }
}

function required(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg)
}

/** DeepSeek：GET /user/balance → { is_available, balance_infos: [{ currency, total_balance, granted_balance, topped_up_balance }] } */
export function parseDeepSeekQuota(raw: unknown): ParsedQuota {
  const obj = asRecord(raw)
  const infos = obj && Array.isArray(obj.balance_infos) ? obj.balance_infos : []
  required(infos.length > 0, 'DeepSeek 返回中没有余额信息（balance_infos 为空）')
  const info = asRecord(infos[0]) ?? {}
  const total = toAmount(info.total_balance)
  const items: QuotaItem[] = [
    { key: 'total', label: '总余额（赠金 + 充值）', amount: total },
    { key: 'grant', label: '赠金余额', amount: toAmount(info.granted_balance) },
    { key: 'cash', label: '充值余额', amount: toAmount(info.topped_up_balance) },
  ]
  // 多币种账户：其余币种作为补充项列出，不静默丢弃
  for (const other of infos.slice(1)) {
    const o = asRecord(other)
    if (!o) continue
    const cur = typeof o.currency === 'string' ? o.currency : ''
    items.push({
      key: 'other',
      label: `总余额（${cur || '其他币种'}）`,
      amount: toAmount(o.total_balance),
    })
  }
  return {
    currency: typeof info.currency === 'string' && info.currency ? info.currency : 'CNY',
    total,
    items,
    note: obj && obj.is_available === false ? '账户余额不足，API 调用可能失败' : undefined,
  }
}

/** 硅基流动：GET /v1/user/info → { code: 20000, data: { balance, chargeBalance, totalBalance } } */
export function parseSiliconFlowQuota(raw: unknown): ParsedQuota {
  const obj = asRecord(raw)
  required(!!obj, '硅基流动返回格式异常（不是 JSON 对象）')
  const code = toAmount(obj!.code)
  required(code === null || code === 20000, `硅基流动接口返回错误：${String(obj!.message ?? obj!.code ?? '未知错误')}`)
  const data = asRecord(obj!.data)
  required(!!data, '硅基流动返回中没有 data')
  const total = toAmount(data!.totalBalance)
  required(total !== null, '硅基流动返回中没有 totalBalance')
  return {
    currency: 'CNY',
    total,
    items: [
      { key: 'total', label: '总余额（含赠金）', amount: total },
      { key: 'cash', label: '充值余额', amount: toAmount(data!.chargeBalance) },
      { key: 'other', label: '可用余额', amount: toAmount(data!.balance) },
    ],
  }
}

/** Kimi（月之暗面）：GET /v1/users/me/balance → { code: 0, data: { available_balance, voucher_balance, cash_balance } } */
export function parseMoonshotQuota(raw: unknown): ParsedQuota {
  const obj = asRecord(raw)
  required(!!obj, 'Kimi 返回格式异常（不是 JSON 对象）')
  const code = toAmount(obj!.code)
  const errObj = asRecord(obj!.error)
  required(
    code === null || code === 0,
    `Kimi 接口返回错误：${String(errObj?.message ?? obj!.message ?? obj!.code ?? '未知错误')}`
  )
  const data = asRecord(obj!.data)
  required(!!data, 'Kimi 返回中没有 data')
  const total = toAmount(data!.available_balance)
  required(total !== null, 'Kimi 返回中没有 available_balance')
  return {
    currency: 'CNY',
    total,
    items: [
      { key: 'total', label: '可用余额', amount: total },
      { key: 'grant', label: '代金券余额', amount: toAmount(data!.voucher_balance) },
      { key: 'cash', label: '现金余额', amount: toAmount(data!.cash_balance) },
    ],
  }
}

/** OpenRouter：GET /api/v1/credits → { data: { total_credits, total_usage } }，剩余 = 总额 − 已用（USD） */
export function parseOpenRouterQuota(raw: unknown): ParsedQuota {
  const obj = asRecord(raw)
  const data = obj ? asRecord(obj.data) : null
  required(!!data, 'OpenRouter 返回中没有 data')
  const credits = toAmount(data!.total_credits)
  const usage = toAmount(data!.total_usage)
  required(credits !== null || usage !== null, 'OpenRouter 返回中没有 total_credits / total_usage')
  const totalCredits = credits ?? 0
  const totalUsage = usage ?? 0
  const remaining = round6(totalCredits - totalUsage)
  return {
    currency: 'USD',
    total: remaining,
    items: [
      { key: 'total', label: '剩余额度', amount: remaining },
      { key: 'limit', label: '已购额度', amount: credits },
      { key: 'used', label: '已用额度', amount: usage },
    ],
  }
}

/** 按厂商 ID 分派解析器；不支持查询的厂商直接抛错。 */
export function parseQuota(providerId: string, raw: unknown): ParsedQuota {
  switch (providerId) {
    case 'deepseek':
      return parseDeepSeekQuota(raw)
    case 'siliconflow':
      return parseSiliconFlowQuota(raw)
    case 'kimi':
      return parseMoonshotQuota(raw)
    case 'openrouter':
      return parseOpenRouterQuota(raw)
    default:
      throw new Error('该厂商暂不支持通过 API 查询余额')
  }
}

/** 从各家错误响应里抽取可读信息（截断，避免把整页 HTML 展示出来）。 */
export function extractErrorDetail(raw: unknown): string {
  const obj = asRecord(raw)
  if (!obj) return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
  const errObj = asRecord(obj.error)
  const candidates = [
    errObj?.message,
    typeof obj.error === 'string' ? obj.error : undefined,
    obj.message,
    obj.msg,
    obj.detail,
  ]
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.replace(/\s+/g, ' ').trim().slice(0, 160)
  }
  return ''
}

/** 把非 2xx 的 HTTP 状态翻成用户能照着处理的说明。 */
export function explainQuotaError(status: number, raw: unknown): string {
  const detail = extractErrorDetail(raw)
  const suffix = detail ? `：${detail}` : ''
  if (status === 401) return `API Key 无效、已过期或复制不完整（401）${suffix}。请到控制台重新创建并完整粘贴`
  if (status === 403) return `没有访问权限（403）${suffix}。请确认这枚 Key 属于所选厂商，且账号已完成实名/开通`
  if (status === 404) return `查询地址不存在（404）${suffix}。请检查 Base URL 是否填成了站点前缀（如多加了路径）`
  if (status === 429) return `请求过于频繁被限流（429）${suffix}。请稍后再试`
  if (status >= 500) return `厂商服务暂时不可用（${status}）${suffix}。请稍后再试`
  return `查询失败（HTTP ${status}）${suffix}`
}

export function currencyLabel(currency: string | undefined): string {
  if (currency === 'USD') return '美元'
  if (currency === 'CNY' || !currency) return '人民币'
  return currency
}

/** 展示金额：人民币 ¥、美元 $；小于 1 时保留 4 位小数，其余 2 位；未知显示 —。 */
export function formatMoney(amount: number | null | undefined, currency?: string): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—'
  const symbol = currency === 'USD' ? '$' : currency && currency !== 'CNY' ? `${currency} ` : '¥'
  const abs = Math.abs(amount)
  const digits = abs > 0 && abs < 1 ? 4 : 2
  return `${symbol}${amount.toFixed(digits)}`
}
