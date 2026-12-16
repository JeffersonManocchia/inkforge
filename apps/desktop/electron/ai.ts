import { app, ipcMain, shell } from 'electron'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AI_PROVIDERS,
  CUSTOM_PROVIDER_ID_PREFIX,
  chatEndpointFor,
  congestionFallbackModel,
  customProviderBase,
  explainChatError,
  extractAiErrorMessage,
  explainQuotaError,
  findAiProvider,
  isCustomProviderId,
  mergeModelIds,
  modelsEndpointFor,
  parseChatCompletion,
  parseModelList,
  parseQuota,
  quotaEndpointFor,
  shouldDisableThinking,
  type AiProviderPreset,
  type AiProviderPublicState,
  type ChatMessage,
  type ChatUsage,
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
  /** 默认 AI 服务：AI 核对 / 润色 / 取名等能力未指定服务商时使用 */
  activeProviderId?: string
}

interface ConfigResponse {
  ok: boolean
  providers?: AiProviderPublicState[]
  activeProviderId?: string
  error?: string
}

const HTTP_TIMEOUT_MS = 10_000
/** AI 生成（核对 / 润色 / 取名）可能较慢，单独给 120 秒超时 */
const CHAT_TIMEOUT_MS = 120_000
/** 正在进行的 AI 请求，用于窗口关闭时按 requestId 取消（释放厂商并发额度） */
const activeChats = new Map<string, AbortController>()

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
    const activeRaw = typeof parsed.activeProviderId === 'string' ? parsed.activeProviderId : ''
    const activeProviderId =
      activeRaw && (findAiProvider(activeRaw) || customSeen.has(activeRaw)) ? activeRaw : undefined
    return {
      version: 2,
      providers,
      customProviders,
      ...(activeProviderId ? { activeProviderId } : {}),
    }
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

/** 服务是否已可用于调用模型：需要 Key 的服务商必须已保存 Key；本机 Ollama / 免鉴权自定义服务可直接用。 */
function providerReady(cfg: StoredConfig, preset: AiProviderPreset): boolean {
  if (!findAiProvider(preset.id)) return true // 自定义服务：是否要 Key 由该端点决定
  if (!preset.requiresKey) return true
  const key = cfg.providers[preset.id]?.apiKey
  return typeof key === 'string' && key.length > 0
}

/** 当前生效的默认服务：配置的 activeProviderId 可用则用之，否则回落到列表中第一个可用服务。 */
function resolveActiveProviderId(cfg: StoredConfig): string | undefined {
  if (cfg.activeProviderId) {
    const preset = resolvePreset(cfg, cfg.activeProviderId)
    if (preset && providerReady(cfg, preset)) return preset.id
  }
  const list = buildProviderList(cfg)
  return list.find((p) => providerReady(cfg, p))?.id
}

function configResponse(cfg: StoredConfig): ConfigResponse {
  return {
    ok: true,
    providers: publicProviders(cfg),
    activeProviderId: resolveActiveProviderId(cfg) ?? '',
  }
}

/** 保存后维护默认服务：当前默认仍可用则保留；否则优先切到刚配置好的服务，再否则回落到任一可用服务。 */
function ensureActive(cfg: StoredConfig, preferredId?: string): void {
  const currentOk = (() => {
    if (!cfg.activeProviderId) return false
    const p = resolvePreset(cfg, cfg.activeProviderId)
    return !!p && providerReady(cfg, p)
  })()
  if (currentOk) return
  if (preferredId) {
    const pref = resolvePreset(cfg, preferredId)
    if (pref && providerReady(cfg, pref)) {
      cfg.activeProviderId = preferredId
      return
    }
  }
  const fallback = buildProviderList(cfg).find((p) => providerReady(cfg, p))
  if (fallback) cfg.activeProviderId = fallback.id
  else delete cfg.activeProviderId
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

interface ChatResponse {
  ok: boolean
  content?: string
  providerId?: string
  providerName?: string
  model?: string
  finishReason?: string
  usage?: ChatUsage
  error?: string
  httpStatus?: number
  /** 因主模型免费通道拥堵（429/1305）自动改用备用模型时，记录原模型 ID */
  fallbackFrom?: string
}

/** 校验并清洗发往模型的对话消息（只接受 system/user/assistant，限制条数与总字数）。 */
function cleanChatMessages(
  input: unknown
): { ok: true; messages: ChatMessage[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || !input.length) return { ok: false, error: '缺少对话消息' }
  if (input.length > 40) return { ok: false, error: '消息条数过多' }
  const out: ChatMessage[] = []
  let total = 0
  for (const item of input) {
    if (!item || typeof item !== 'object') return { ok: false, error: '消息格式不正确' }
    const o = item as Record<string, unknown>
    const role = o.role
    if (role !== 'system' && role !== 'user' && role !== 'assistant') {
      return { ok: false, error: '消息角色只能是 system / user / assistant' }
    }
    if (typeof o.content !== 'string' || !o.content.trim()) return { ok: false, error: '消息内容不能为空' }
    if (o.content.length > 80_000) return { ok: false, error: '单条消息过长（最多 8 万字）' }
    total += o.content.length
    if (total > 160_000) return { ok: false, error: '发送给 AI 的文本过长，请分批或缩小范围' }
    out.push({ role, content: o.content })
  }
  return { ok: true, messages: out }
}

export function registerAiIpc(): void {
  ipcMain.handle('ai:get-config', async (): Promise<ConfigResponse> => {
    const cfg = await loadStored()
    return configResponse(cfg)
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
        let keySaved = false

        if ('apiKey' in p) {
          const cleaned = cleanKey(p.apiKey)
          if (!cleaned.ok) throw new Error(cleaned.error)
          if (cleaned.value) {
            merged.apiKey = cleaned.value
            keySaved = true
          } else delete merged.apiKey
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
        ensureActive(c, keySaved ? providerId : undefined)
        return configResponse(c)
      })
      return providers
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
          ensureActive(c, id)
          return { id, response: configResponse(c) }
        })
        return { ...created.response, id: created.id }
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
      const response = await withConfig((c) => {
        const before = c.customProviders.length
        c.customProviders = c.customProviders.filter((d) => d.id !== providerId)
        if (c.customProviders.length === before) throw new Error('该自定义服务不存在')
        delete c.providers[providerId]
        if (c.activeProviderId === providerId) delete c.activeProviderId
        ensureActive(c)
        return configResponse(c)
      })
      return response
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

  /** 设置默认 AI 服务（AI 核对 / 润色 / 取名等未指定服务商时使用）。 */
  ipcMain.handle('ai:set-active-provider', async (_e, providerId: unknown) => {
    if (typeof providerId !== 'string' || !providerId) return { ok: false, error: '缺少服务商标识' }
    try {
      const response = await withConfig((c) => {
        const preset = resolvePreset(c, providerId)
        if (!preset) throw new Error('未知的 AI 服务商')
        if (!providerReady(c, preset)) throw new Error('请先为该服务保存 API Key，再设为默认')
        c.activeProviderId = providerId
        return configResponse(c)
      })
      return response
    } catch (err) {
      return { ok: false, error: errText(err) }
    }
  })

  /**
   * AI 对话补全（由主进程携带 Key 转发，渲染进程拿不到明文 Key）。
   * 这是唯一会产生推理费用的接口：仅在用户点击核对 / 润色 / AI 取名时调用。
   */
  ipcMain.handle('ai:chat', async (_e, req: unknown) => {
    const payload = req && typeof req === 'object' ? (req as Record<string, unknown>) : {}
    const messages = cleanChatMessages(payload.messages)
    if (!messages.ok) return { ok: false, error: messages.error }
    const cfg = await loadStored()
    const wanted = typeof payload.providerId === 'string' && payload.providerId ? payload.providerId : ''
    const providerId = wanted || resolveActiveProviderId(cfg) || ''
    if (!providerId) {
      return {
        ok: false,
        error: '还没有可用的 AI 服务：请先在「AI 额度」窗口保存任一厂商的 API Key（免费档可用智谱 GLM-4-Flash / 混元 hunyuan-lite 等）。',
      }
    }
    const preset = resolvePreset(cfg, providerId)
    if (!preset) return { ok: false, error: '未知的 AI 服务商' }
    const st = cfg.providers[providerId] ?? {}
    if (findAiProvider(providerId) && preset.requiresKey && !st.apiKey) {
      return { ok: false, error: `「${preset.short}」尚未配置 API Key，请先在「AI 额度」窗口保存 Key。` }
    }
    const baseUrl = st.baseUrl || preset.baseUrl
    const url = chatEndpointFor(baseUrl)
    if (!url) return { ok: false, error: 'Base URL 无效，无法推导 /chat/completions 地址' }
    const models = mergeModelIds(st.models && st.models.length ? st.models : preset.models)
    const model = st.model || preset.defaultModel || models[0] || ''
    if (!model) return { ok: false, error: '该服务还没有可用模型：请先在「AI 额度」窗口拉取模型列表或手动选择模型' }

    const temperature =
      typeof payload.temperature === 'number' && Number.isFinite(payload.temperature)
        ? Math.max(0, Math.min(2, payload.temperature))
        : undefined
    const maxTokensRaw = typeof payload.maxTokens === 'number' && Number.isFinite(payload.maxTokens) ? payload.maxTokens : 2048
    const maxTokens = Math.max(64, Math.min(16384, Math.round(maxTokensRaw)))
    const makeBody = (modelId: string): Record<string, unknown> => {
      const b: Record<string, unknown> = {
        model: modelId,
        messages: messages.messages,
        stream: false,
        max_tokens: maxTokens,
      }
      if (temperature !== undefined) b.temperature = temperature
      // 智谱 GLM-4.5+ / GLM-4.7-Flash 默认开启深度思考，会把 max_tokens 全花在 reasoning_content 上，
      // 导致正文为空或等待数十秒；这里显式关闭思考，只拿正文结果。
      if (shouldDisableThinking(providerId, modelId)) b.thinking = { type: 'disabled' }
      return b
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
    if (st.apiKey) headers.Authorization = `Bearer ${st.apiKey}`

    const requestId =
      typeof payload.requestId === 'string' && payload.requestId.length > 0 && payload.requestId.length <= 80
        ? payload.requestId
        : ''
    const ctrl = new AbortController()
    if (requestId) activeChats.set(requestId, ctrl)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, CHAT_TIMEOUT_MS)
    const abortError = (): string =>
      timedOut
        ? `AI 请求超时（${CHAT_TIMEOUT_MS / 1000} 秒）：文本可能过长或免费档排队较慢，请缩小范围（例如改用选区润色）或换用其他模型后重试`
        : '已取消本次 AI 请求'
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms)
        ctrl.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t)
            resolve()
          },
          { once: true }
        )
      })

    // 429（如智谱 1305 免费通道访问量过大）属于瞬时错误：短暂等待后多次重试；
    // 主模型是智谱 GLM-4.7-Flash 时，仍拥堵则自动改用同厂商免费备用模型 GLM-4-Flash。
    const fallbackModel = congestionFallbackModel(providerId, model)
    const attempts: Array<{ model: string; delayMs: number }> = [
      { model, delayMs: 0 },
      { model, delayMs: 900 },
      { model, delayMs: 1800 },
      { model, delayMs: 3000 },
    ]
    if (fallbackModel) {
      attempts.push({ model: fallbackModel, delayMs: 800 }, { model: fallbackModel, delayMs: 1600 })
    }

    let res: Response | null = null
    let raw: unknown = null
    let usedModel = model
    let fallbackFrom = ''
    try {
      for (const attempt of attempts) {
        if (attempt.delayMs > 0) {
          await wait(attempt.delayMs)
          if (ctrl.signal.aborted) return { ok: false, error: abortError() }
        }
        let r: Response
        try {
          r = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(makeBody(attempt.model)),
            signal: ctrl.signal,
          })
        } catch {
          if (ctrl.signal.aborted) return { ok: false, error: abortError() }
          return { ok: false, error: `无法连接 ${hostOf(url)}，请检查网络、代理或 Base URL` }
        }
        let text = ''
        try {
          text = await r.text()
        } catch {
          if (ctrl.signal.aborted) return { ok: false, error: abortError() }
          text = ''
        }
        let parsedRaw: unknown = text
        try {
          parsedRaw = text ? JSON.parse(text) : null
        } catch {
          parsedRaw = text
        }
        res = r
        raw = parsedRaw
        usedModel = attempt.model
        if (attempt.model !== model) fallbackFrom = model
        if (r.status === 429) {
          const detail = extractAiErrorMessage(parsedRaw)
          // 余额不足 / 欠费（如 1113）换模型或重试都没用，直接返回提示
          if (/1113|余额不足|欠费|无可用资源包/.test(detail)) break
          // 其余 429（限流 / 1305 访问量过大）继续下一次重试或备用模型
          continue
        }
        break
      }
    } finally {
      clearTimeout(timer)
      if (requestId) activeChats.delete(requestId)
    }
    if (!res) return { ok: false, error: 'AI 请求失败（未收到响应）' }
    if (!res.ok) {
      return { ok: false, error: explainChatError(res.status, raw), httpStatus: res.status }
    }
    try {
      const parsed = parseChatCompletion(raw)
      const out: ChatResponse = {
        ok: true,
        content: parsed.content,
        providerId,
        providerName: preset.name,
        model: parsed.model || usedModel,
        finishReason: parsed.finishReason,
        usage: parsed.usage,
        ...(fallbackFrom ? { fallbackFrom } : {}),
      }
      return out
    } catch (err) {
      return { ok: false, error: errText(err) }
    }
  })

  /** 取消进行中的 AI 请求（续写窗口关闭 / 重新打开时调用，释放免费模型的并发占用）。 */
  ipcMain.handle('ai:chat-abort', (_e, requestId: unknown) => {
    if (typeof requestId === 'string' && requestId) activeChats.get(requestId)?.abort()
    return { ok: true }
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
