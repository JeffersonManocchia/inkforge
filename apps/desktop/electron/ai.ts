import { app, ipcMain, shell } from 'electron'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AI_PROVIDERS,
  CUSTOM_PROVIDER_ID_PREFIX,
  customProviderBase,
  explainQuotaError,
  findAiProvider,
  isCustomProviderId,
  mergeModelIds,
  modelsEndpointFor,
  parseModelList,
  parseQuota,
  quotaEndpointFor,
  type AiProviderPreset,
  type AiProviderPublicState,
  type QuotaSnapshot,
} from '@inkforge/core'

/**
 * M2-A（BYOK）本机配置与额度 / 模型列表查询（仅主进程）。
 * - 密钥只落在本机配置文件，不下发渲染进程、不进入草稿 JSON / 云同步 / 导出。
 * - 服务商列表是动态的：内置预设 + 用户在应用内添加的自定义 OpenAI 兼容服务；
 *   每家都可覆盖 Base URL / 模型列表 / 当前模型。
 * - 额度查询与模型列表都是只读 GET，不会触发推理或扣费；每次请求超时 10 秒。
 */

interface StoredProvider {
  apiKey?: string
  baseUrl?: string
  model?: string
  /** 用户编辑过的模型列表；空 / 不存时回落到预设默认列表（自定义服务不存则为空列表） */
  models?: string[]
}

interface CustomProviderDef {
  id: string
  name: string
  createdAt: number
}

interface StoredConfig {
  version: 2
  providers: Record<string, StoredProvider>
  customProviders: CustomProviderDef[]
}

interface ConfigResponse {
  ok: boolean
  providers?: AiProviderPublicState[]
  error?: string
}

const HTTP_TIMEOUT_MS = 10_000

function aiConfigFile(): string {
  const override = process.env.INKFORGE_DATA_DIR
  const dir = override ? join(override, 'ai') : join(app.getPath('userData'), 'ai')
  return join(dir, 'config.json')
}

let writeChain: Promise<unknown> = Promise.resolve()

function cleanModelsList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return mergeModelIds(value).slice(0, 300)
}

function cleanStoredProvider(v: unknown): StoredProvider {
  const obj = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const item: StoredProvider = {}
  if (typeof obj.apiKey === 'string' && obj.apiKey.trim()) item.apiKey = obj.apiKey.trim()
  if (typeof obj.baseUrl === 'string' && obj.baseUrl.trim()) item.baseUrl = obj.baseUrl.trim().replace(/\/+$/, '')
  if (typeof obj.model === 'string' && obj.model.trim()) item.model = obj.model.trim()
  const models = cleanModelsList(obj.models)
  if (models.length) item.models = models
  return item
}

async function loadStored(): Promise<StoredConfig> {
  try {
    const raw = await readFile(aiConfigFile(), 'utf-8')
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return { version: 2, providers: {}, customProviders: [] }

    const customProviders: CustomProviderDef[] = []
    const customSeen = new Set<string>()
    if (Array.isArray(parsed.customProviders)) {
      for (const d of parsed.customProviders) {
        if (!d || typeof d !== 'object') continue
        const rec = d as Record<string, unknown>
        const id = typeof rec.id === 'string' ? rec.id : ''
        const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 40) : ''
        if (!isCustomProviderId(id) || !name || customSeen.has(id) || findAiProvider(id)) continue
        customSeen.add(id)
        customProviders.push({
          id,
          name,
          createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now(),
        })
      }
    }

    const providers: Record<string, StoredProvider> = {}
    const rawProviders =
      parsed.providers && typeof parsed.providers === 'object' ? (parsed.providers as Record<string, unknown>) : {}
    for (const [id, v] of Object.entries(rawProviders)) {
      if (!v || typeof v !== 'object') continue
      // v1 迁移：旧版静态「custom」预设里的配置转成一条自定义服务，避免升级后丢 Key
      if (id === 'custom' && !findAiProvider('custom')) {
        const item = cleanStoredProvider(v)
        if (!item.apiKey && !item.baseUrl) continue
        let migratedId = `${CUSTOM_PROVIDER_ID_PREFIX}legacy`
        let n = 1
        while (customSeen.has(migratedId) || findAiProvider(migratedId)) migratedId = `${CUSTOM_PROVIDER_ID_PREFIX}legacy-${++n}`
        customSeen.add(migratedId)
        customProviders.push({ id: migratedId, name: '自定义服务（旧配置）', createdAt: Date.now() })
        providers[migratedId] = item
        continue
      }
      if (!findAiProvider(id) && !customSeen.has(id)) continue
      const item = cleanStoredProvider(v)
      if (Object.keys(item).length) providers[id] = item
    }
    return { version: 2, providers, customProviders }
  } catch {
    return { version: 2, providers: {}, customProviders: [] }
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

/**
 * 串行读-改-写：避免连续保存配置时后写被先写覆盖。
 * fn 抛错时不落盘，错误原样抛给 IPC 调用方。
 */
function withConfig<T>(fn: (cfg: StoredConfig) => T | Promise<T>): Promise<T> {
  const run = writeChain
    .catch(() => undefined)
    .then(async () => {
      const cfg = await loadStored()
      const result = await fn(cfg)
      await saveStored(cfg)
      return result
    })
  writeChain = run.catch(() => undefined)
  return run
}

function maskKey(key: string): string {
  if (!key) return ''
  if (key.length <= 8) return '••••'
  return `${key.slice(0, 3)}••••${key.slice(-4)}`
}

/** 内置预设（Ollama 垫底）在前，用户自定义服务按其创建顺序排在 Ollama 之前。 */
function buildProviderList(cfg: StoredConfig): AiProviderPreset[] {
  const builtins = AI_PROVIDERS.filter((p) => p.id !== 'ollama')
  const ollama = AI_PROVIDERS.filter((p) => p.id === 'ollama')
  const customs = [...cfg.customProviders]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((d) => customProviderBase(d))
  return [...builtins, ...customs, ...ollama]
}

function toPublicState(preset: AiProviderPreset, st: StoredProvider): AiProviderPublicState {
  const baseUrl = st.baseUrl || preset.baseUrl
  const models = mergeModelIds(st.models && st.models.length ? st.models : preset.models)
  const model = st.model || preset.defaultModel || models[0] || ''
  return {
    id: preset.id,
    name: preset.name,
    short: preset.short,
    builtin: !!findAiProvider(preset.id),
    requiresKey: preset.requiresKey,
    baseUrl,
    defaultBaseUrl: preset.baseUrl,
    customBaseUrl: !!st.baseUrl && st.baseUrl !== preset.baseUrl,
    model,
    defaultModel: preset.defaultModel,
    models,
    defaultModels: [...preset.models],
    ...(preset.keyUrl ? { keyUrl: preset.keyUrl } : {}),
    ...(preset.consoleUrl ? { consoleUrl: preset.consoleUrl } : {}),
    freeNote: preset.freeNote,
    quota: preset.quota,
    hasKey: typeof st.apiKey === 'string' && st.apiKey.length > 0,
    keyMasked: maskKey(st.apiKey ?? ''),
  }
}

function publicProviders(cfg: StoredConfig): AiProviderPublicState[] {
  return buildProviderList(cfg).map((preset) => toPublicState(preset, cfg.providers[preset.id] ?? {}))
}

function resolvePreset(cfg: StoredConfig, providerId: string): AiProviderPreset | undefined {
  const builtin = findAiProvider(providerId)
  if (builtin) return builtin
  const def = cfg.customProviders.find((d) => d.id === providerId)
  return def ? customProviderBase(def) : undefined
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

type HttpJsonResult =
  | { ok: true; status: number; raw: unknown }
  | { ok: false; status?: number; raw?: unknown; error: string }

/** 主进程只读 GET + JSON 解析；统一处理 10 秒超时与网络错误。 */
async function httpGetJson(url: string, headers: Record<string, string>): Promise<HttpJsonResult> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), HTTP_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(url, { method: 'GET', headers, signal: ctrl.signal, redirect: 'follow' })
  } catch {
    if (ctrl.signal.aborted) {
      return { ok: false, error: `请求超时（${HTTP_TIMEOUT_MS / 1000} 秒），请检查网络或代理设置` }
    }
    return { ok: false, error: `无法连接 ${hostOf(url)}，请检查网络、代理或 Base URL` }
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

  if (!res.ok) {
    return { ok: false, status: res.status, raw, error: explainQuotaError(res.status, raw) }
  }
  return { ok: true, status: res.status, raw }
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
  const cfg = await loadStored()
  const preset = resolvePreset(cfg, providerId)
  if (!preset) return errorSnapshot(providerId, '未知的 AI 服务商')
  if (!preset.quota.supported) {
    return errorSnapshot(providerId, preset.quota.note || '该服务商暂未提供公开的余额查询接口')
  }

  const st = cfg.providers[providerId] ?? {}
  if (preset.requiresKey && !st.apiKey) return errorSnapshot(providerId, '尚未配置 API Key，请先保存 Key')

  const baseUrl = st.baseUrl || preset.baseUrl
  const url = quotaEndpointFor(preset, baseUrl)
  if (!url) return errorSnapshot(providerId, 'Base URL 无效，无法推导额度查询地址')

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (st.apiKey) headers.Authorization = `Bearer ${st.apiKey}`

  const res = await httpGetJson(url, headers)
  if (!res.ok) return errorSnapshot(providerId, res.error, res.status)

  try {
    const parsed = parseQuota(preset.id, res.raw)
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

/** 用已保存的 Base URL + Key 拉取 OpenAI 兼容的模型列表（只读 GET）。 */
async function fetchModels(
  providerId: string
): Promise<{ ok: true; models: string[]; endpoint: string } | { ok: false; error: string; httpStatus?: number }> {
  const cfg = await loadStored()
  const preset = resolvePreset(cfg, providerId)
  if (!preset) return { ok: false, error: '未知的 AI 服务商' }
  const st = cfg.providers[providerId] ?? {}
  const baseUrl = st.baseUrl || preset.baseUrl
  const url = modelsEndpointFor(baseUrl)
  if (!url) return { ok: false, error: 'Base URL 无效，请先填写合法的 http(s) 地址并保存' }
  // 内置厂商必须有 Key 才去拉；自定义服务允许不填 Key（例如本地 LM Studio），由服务端决定是否 401
  if (!st.apiKey && preset.requiresKey && findAiProvider(providerId)) {
    return { ok: false, error: '尚未配置 API Key，请先保存 Key 再拉取模型列表' }
  }

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (st.apiKey) headers.Authorization = `Bearer ${st.apiKey}`

  const res = await httpGetJson(url, headers)
  if (!res.ok) {
    return {
      ok: false,
      error: `获取模型列表失败：${res.error}`,
      ...(res.status !== undefined ? { httpStatus: res.status } : {}),
    }
  }
  try {
    const models = parseModelList(res.raw)
    if (!models.length) return { ok: false, error: '接口返回了 0 个模型，请手动添加模型 ID' }
    return { ok: true, models, endpoint: url }
  } catch (err) {
    return { ok: false, error: `获取模型列表失败：${err instanceof Error ? err.message : String(err)}` }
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
  if (value === null || value === undefined) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, error: 'Base URL 格式不正确' }
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return { ok: true, value: null }
  if (trimmed.length > 500) return { ok: false, error: 'Base URL 过长' }
  try {
    const u = new URL(trimmed)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Base URL 仅支持 http:// 或 https://' }
  } catch {
    return { ok: false, error: 'Base URL 不是合法地址（示例：https://api.deepseek.com 或 https://…/v1）' }
  }
  return { ok: true, value: trimmed }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function registerAiIpc(): void {
  ipcMain.handle('ai:get-config', async (): Promise<ConfigResponse> => {
    const cfg = await loadStored()
    return { ok: true, providers: publicProviders(cfg) }
  })

  /** 保存某家服务商的 Key / Base URL / 当前模型 / 模型列表；自定义服务还可改名称。未传入的字段保持原值。 */
  ipcMain.handle('ai:save-provider', async (_e, providerId: unknown, patch: unknown): Promise<ConfigResponse> => {
    if (typeof providerId !== 'string' || !providerId) return { ok: false, error: '缺少服务商标识' }
    const p = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
    try {
      const providers = await withConfig((c) => {
        const builtin = findAiProvider(providerId)
        const customDef = c.customProviders.find((d) => d.id === providerId)
        if (!builtin && !customDef) throw new Error('未知的 AI 服务商')
        const preset = builtin ?? customProviderBase(customDef!)
        const merged: StoredProvider = { ...(c.providers[providerId] ?? {}) }

        if ('apiKey' in p) {
          const cleaned = cleanKey(p.apiKey)
          if (!cleaned.ok) throw new Error(cleaned.error)
          if (cleaned.value) merged.apiKey = cleaned.value
          else delete merged.apiKey
        }
        if ('baseUrl' in p) {
          const cleaned = cleanBaseUrl(p.baseUrl)
          if (!cleaned.ok) throw new Error(cleaned.error)
          const defBase = preset.baseUrl.replace(/\/+$/, '')
          if (cleaned.value) {
            if (cleaned.value === defBase) delete merged.baseUrl
            else merged.baseUrl = cleaned.value
          } else if (builtin) {
            delete merged.baseUrl
          } else {
            throw new Error('自定义服务必须填写 Base URL')
          }
        }
        if ('model' in p) {
          if (typeof p.model !== 'string') throw new Error('模型名格式不正确')
          const model = p.model.trim()
          if (model.length > 200) throw new Error('模型名过长')
          if (!model || model === preset.defaultModel) delete merged.model
          else merged.model = model
        }
        if ('models' in p) {
          if (!Array.isArray(p.models)) throw new Error('模型列表格式不正确')
          const models = cleanModelsList(p.models)
          const sameAsPreset =
            models.length === preset.models.length && models.every((m, i) => m === preset.models[i])
          if (!models.length || sameAsPreset) delete merged.models
          else merged.models = models
        }
        if ('name' in p) {
          if (builtin) throw new Error('内置服务名称不可修改')
          const name = typeof p.name === 'string' ? p.name.trim() : ''
          if (!name) throw new Error('服务名称不能为空')
          if (name.length > 40) throw new Error('服务名称过长（最多 40 字）')
          customDef!.name = name
        }

        if (Object.keys(merged).length) c.providers[providerId] = merged
        else delete c.providers[providerId]
        return publicProviders(c)
      })
      return { ok: true, providers }
    } catch (err) {
      return { ok: false, error: errText(err) }
    }
  })

  /** 新增自定义 OpenAI 兼容服务。 */
  ipcMain.handle(
    'ai:add-provider',
    async (_e, payload: unknown): Promise<ConfigResponse & { id?: string }> => {
      const p = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
      const name = typeof p.name === 'string' ? p.name.trim() : ''
      if (!name) return { ok: false, error: '请填写服务名称' }
      if (name.length > 40) return { ok: false, error: '服务名称过长（最多 40 字）' }
      const baseUrlRes = cleanBaseUrl(p.baseUrl)
      if (!baseUrlRes.ok) return { ok: false, error: baseUrlRes.error }
      if (!baseUrlRes.value) return { ok: false, error: '请填写 Base URL（OpenAI 兼容地址，如 https://…/v1）' }
      const keyRes = cleanKey(p.apiKey)
      if (!keyRes.ok) return { ok: false, error: keyRes.error }
      if ('models' in p && p.models !== null && p.models !== undefined && !Array.isArray(p.models)) {
        return { ok: false, error: '模型列表格式不正确' }
      }
      let models = cleanModelsList(p.models)
      let model = typeof p.model === 'string' ? p.model.trim() : ''
      if (model.length > 200) return { ok: false, error: '模型名过长' }
      if (!model && models.length) model = models[0]
      if (model && !models.includes(model)) models = mergeModelIds([model], models)

      try {
        const created = await withConfig((c) => {
          const stamp = Date.now().toString(36)
          let id = `${CUSTOM_PROVIDER_ID_PREFIX}${stamp}`
          let n = 1
          while (c.customProviders.some((d) => d.id === id) || findAiProvider(id)) {
            id = `${CUSTOM_PROVIDER_ID_PREFIX}${stamp}-${++n}`
          }
          c.customProviders.push({ id, name, createdAt: Date.now() })
          const st: StoredProvider = { baseUrl: baseUrlRes.value! }
          if (keyRes.value) st.apiKey = keyRes.value
          if (models.length) st.models = models
          if (model) st.model = model
          c.providers[id] = st
          return { id, providers: publicProviders(c) }
        })
        return { ok: true, id: created.id, providers: created.providers }
      } catch (err) {
        return { ok: false, error: `创建失败：${errText(err)}` }
      }
    }
  )

  /** 删除自定义服务（连同其 Key 与本地缓存）。内置预设不可删除。 */
  ipcMain.handle('ai:remove-provider', async (_e, providerId: unknown): Promise<ConfigResponse> => {
    if (typeof providerId !== 'string' || !isCustomProviderId(providerId) || findAiProvider(providerId)) {
      return { ok: false, error: '只能删除自定义服务' }
    }
    try {
      const providers = await withConfig((c) => {
        const before = c.customProviders.length
        c.customProviders = c.customProviders.filter((d) => d.id !== providerId)
        if (c.customProviders.length === before) throw new Error('该自定义服务不存在')
        delete c.providers[providerId]
        return publicProviders(c)
      })
      return { ok: true, providers }
    } catch (err) {
      return { ok: false, error: errText(err) }
    }
  })

  /** 拉取某家服务商的模型列表（GET {baseUrl}/models，只读）。 */
  ipcMain.handle('ai:fetch-models', async (_e, providerId: unknown) => {
    if (typeof providerId !== 'string' || !providerId) return { ok: false, error: '缺少服务商标识' }
    return fetchModels(providerId)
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
