import { app, ipcMain, shell } from 'electron'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AI_PROVIDERS,
  explainQuotaError,
  findAiProvider,
  parseQuota,
  quotaEndpointFor,
  type QuotaSnapshot,
} from '@inkforge/core'

/**
 * M2-A（BYOK）本机配置与额度查询（仅主进程）。
 * - 密钥只落在本机配置文件，不下发渲染进程、不进入草稿 JSON / 云同步 / 导出。
 * - 额度查询是只读 GET，不会触发推理或扣费；每家超时 10 秒。
 */

interface StoredProvider {
  apiKey?: string
  baseUrl?: string
  model?: string
}

interface StoredConfig {
  version: 1
  providers: Record<string, StoredProvider>
}

interface PublicProviderState {
  hasKey: boolean
  keyMasked: string
  baseUrl: string
  customBaseUrl: boolean
  model: string
}

const QUOTA_TIMEOUT_MS = 10_000

function aiConfigFile(): string {
  const override = process.env.INKFORGE_DATA_DIR
  const dir = override ? join(override, 'ai') : join(app.getPath('userData'), 'ai')
  return join(dir, 'config.json')
}

let writeChain: Promise<unknown> = Promise.resolve()

async function loadStored(): Promise<StoredConfig> {
  try {
    const raw = await readFile(aiConfigFile(), 'utf-8')
    const parsed = JSON.parse(raw) as Partial<StoredConfig> | null
    const providers: Record<string, StoredProvider> = {}
    if (parsed && typeof parsed === 'object' && parsed.providers && typeof parsed.providers === 'object') {
      for (const [id, v] of Object.entries(parsed.providers)) {
        if (!findAiProvider(id) || !v || typeof v !== 'object') continue
        const item: StoredProvider = {}
        if (typeof v.apiKey === 'string' && v.apiKey) item.apiKey = v.apiKey
        if (typeof v.baseUrl === 'string' && v.baseUrl) item.baseUrl = v.baseUrl
        if (typeof v.model === 'string' && v.model) item.model = v.model
        if (Object.keys(item).length) providers[id] = item
      }
    }
    return { version: 1, providers }
  } catch {
    return { version: 1, providers: {} }
  }
}

async function saveStored(cfg: StoredConfig): Promise<void> {
  const file = aiConfigFile()
  const dir = join(file, '..')
  await mkdir(dir, { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(cfg, null, 2), 'utf-8')
  await rename(tmp, file)
}

/** 串行写入，避免连续保存配置时后写被先写覆盖。 */
function updateStored(mutator: (cfg: StoredConfig) => void): Promise<StoredConfig> {
  const run = writeChain
    .catch(() => undefined)
    .then(async () => {
      const cfg = await loadStored()
      mutator(cfg)
      await saveStored(cfg)
      return cfg
    })
  writeChain = run.catch(() => undefined)
  return run
}

function maskKey(key: string): string {
  if (!key) return ''
  if (key.length <= 8) return '••••'
  return `${key.slice(0, 3)}••••${key.slice(-4)}`
}

function publicProviders(cfg: StoredConfig): Record<string, PublicProviderState> {
  const out: Record<string, PublicProviderState> = {}
  for (const preset of AI_PROVIDERS) {
    const st = cfg.providers[preset.id] ?? {}
    out[preset.id] = {
      hasKey: typeof st.apiKey === 'string' && st.apiKey.length > 0,
      keyMasked: maskKey(st.apiKey ?? ''),
      baseUrl: st.baseUrl || preset.baseUrl,
      customBaseUrl: !!st.baseUrl && st.baseUrl !== preset.baseUrl,
      model: st.model || preset.defaultModel,
    }
  }
  return out
}

function errorSnapshot(providerId: string, error: string, httpStatus?: number, fetchedAt = Date.now()): QuotaSnapshot {
  return {
    ok: false,
    providerId,
    currency: '',
    total: null,
    items: [],
    error,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    fetchedAt,
  }
}

async function queryQuota(providerId: string): Promise<QuotaSnapshot> {
  const preset = findAiProvider(providerId)
  if (!preset) return errorSnapshot(providerId, '未知的 AI 服务商')
  if (!preset.quota.supported) return errorSnapshot(providerId, preset.quota.note || '该厂商暂未提供公开的余额查询接口')

  const cfg = await loadStored()
  const st = cfg.providers[providerId] ?? {}
  if (preset.requiresKey && !st.apiKey) return errorSnapshot(providerId, '尚未配置 API Key，请先在下方保存 Key')

  const baseUrl = st.baseUrl || preset.baseUrl
  const url = quotaEndpointFor(preset, baseUrl)
  if (!url) return errorSnapshot(providerId, 'Base URL 无效，无法推导额度查询地址')

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (st.apiKey) headers.Authorization = `Bearer ${st.apiKey}`

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), QUOTA_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(url, { method: 'GET', headers, signal: ctrl.signal, redirect: 'follow' })
  } catch (err) {
    const e = err as { name?: string; message?: string }
    if (e?.name === 'AbortError' || ctrl.signal.aborted) {
      return errorSnapshot(providerId, `请求超时（${QUOTA_TIMEOUT_MS / 1000} 秒），请检查网络或代理设置`)
    }
    let host = ''
    try {
      host = new URL(url).host
    } catch {
      host = url
    }
    return errorSnapshot(providerId, `无法连接 ${host}，请检查网络、代理或 Base URL`)
  } finally {
    clearTimeout(timer)
  }

  let text = ''
  try {
    text = (await res.text()).slice(0, 200_000)
  } catch {
    text = ''
  }
  let raw: unknown = text
  try {
    raw = text ? JSON.parse(text) : null
  } catch {
    raw = text
  }

  if (!res.ok) return errorSnapshot(providerId, explainQuotaError(res.status, raw), res.status)
  try {
    const parsed = parseQuota(providerId, raw)
    return {
      ok: true,
      providerId,
      currency: parsed.currency,
      total: parsed.total,
      items: parsed.items,
      ...(parsed.note ? { note: parsed.note } : {}),
      fetchedAt: Date.now(),
    }
  } catch (err) {
    return errorSnapshot(providerId, err instanceof Error ? err.message : String(err))
  }
}

function cleanKey(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === null || value === undefined) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, error: 'API Key 格式不正确' }
  const trimmed = value.trim()
  if (!trimmed) return { ok: true, value: null }
  if (trimmed.length > 512) return { ok: false, error: 'API Key 过长，请检查是否粘贴了多余内容' }
  if (/\s/.test(trimmed)) return { ok: false, error: 'API Key 不能包含空格或换行' }
  return { ok: true, value: trimmed }
}

function cleanBaseUrl(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (typeof value !== 'string') return { ok: false, error: 'Base URL 格式不正确' }
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return { ok: true, value: null }
  if (trimmed.length > 500) return { ok: false, error: 'Base URL 过长' }
  try {
    const u = new URL(trimmed)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Base URL 仅支持 http:// 或 https://' }
  } catch {
    return { ok: false, error: 'Base URL 不是合法地址（示例：https://api.deepseek.com）' }
  }
  return { ok: true, value: trimmed }
}

export function registerAiIpc(): void {
  ipcMain.handle('ai:get-config', async () => {
    const cfg = await loadStored()
    return { ok: true, providers: publicProviders(cfg) }
  })

  ipcMain.handle('ai:save-provider', async (_e, providerId: unknown, patch: unknown) => {
    if (typeof providerId !== 'string') return { ok: false, error: '缺少服务商标识' }
    const preset = findAiProvider(providerId)
    if (!preset) return { ok: false, error: '未知的 AI 服务商' }
    const p = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
    const next: StoredProvider = {}
    if ('apiKey' in p) {
      const cleaned = cleanKey(p.apiKey)
      if (!cleaned.ok) return { ok: false, error: cleaned.error }
      if (cleaned.value) next.apiKey = cleaned.value
    }
    if ('baseUrl' in p) {
      const cleaned = cleanBaseUrl(p.baseUrl)
      if (!cleaned.ok) return { ok: false, error: cleaned.error }
      if (cleaned.value && cleaned.value !== preset.baseUrl.replace(/\/+$/, '')) next.baseUrl = cleaned.value
    }
    if ('model' in p) {
      if (typeof p.model !== 'string') return { ok: false, error: '模型名格式不正确' }
      const model = p.model.trim()
      if (model.length > 200) return { ok: false, error: '模型名过长' }
      if (model && model !== preset.defaultModel) next.model = model
    }

    try {
      const cfg = await updateStored((c) => {
        const prev = c.providers[providerId] ?? {}
        // patch 未提供的字段保持原值（例如只保存 Key 时不动 Base URL / 模型）
        const merged: StoredProvider = { ...prev }
        if ('apiKey' in p) {
          if (next.apiKey) merged.apiKey = next.apiKey
          else delete merged.apiKey
        }
        if ('baseUrl' in p) {
          if (next.baseUrl) merged.baseUrl = next.baseUrl
          else delete merged.baseUrl
        }
        if ('model' in p) {
          if (next.model) merged.model = next.model
          else delete merged.model
        }
        if (Object.keys(merged).length) c.providers[providerId] = merged
        else delete c.providers[providerId]
      })
      return { ok: true, providers: publicProviders(cfg) }
    } catch (err) {
      return { ok: false, error: `保存配置失败：${err instanceof Error ? err.message : String(err)}` }
    }
  })

  ipcMain.handle('ai:query-quota', async (_e, providerId: unknown) => {
    if (typeof providerId !== 'string') return errorSnapshot('', '缺少服务商标识')
    return queryQuota(providerId)
  })

  /** 仅允许打开 http/https 外链（申请 Key、查看额度控制台）。 */
  ipcMain.handle('app:open-external', async (_e, url: unknown) => {
    if (typeof url !== 'string') return { ok: false }
    try {
      const u = new URL(url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false }
      await shell.openExternal(u.toString())
      return { ok: true }
    } catch {
      return { ok: false }
    }
  })
}
