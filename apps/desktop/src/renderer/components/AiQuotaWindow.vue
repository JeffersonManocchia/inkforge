<template>
  <div class="ai-window">
    <aside class="ai-side">
      <div class="row">
        <span class="sec-title" style="margin: 0">AI 服务与额度</span>
        <div style="flex: 1"></div>
        <span class="hint">{{ configuredCount }} 家已配置</span>
      </div>
      <button v-if="loadError" class="btn sm danger" @click="reloadConfig">重载配置（{{ loadError }}）</button>
      <div class="row">
        <button class="btn primary sm" :disabled="loadingAll" @click="refreshAll(false)">
          {{ loadingAll ? '正在刷新…' : '↻ 刷新全部额度' }}
        </button>
        <span class="hint">{{ refreshHint }}</span>
      </div>
      <div class="hint ai-side-tip">只读查询余额，不调用模型、不扣费。Key 只存在本机。</div>

      <div class="ai-provider-list">
        <div
          v-for="p in providers"
          :key="p.id"
          class="ai-provider"
          :class="{ active: p.id === selectedId }"
          :data-provider="p.id"
          @click="selectedId = p.id"
        >
          <div class="row">
            <b>{{ p.name }}</b>
            <div style="flex: 1"></div>
            <span v-if="!p.requiresKey" class="ai-tag">免 Key</span>
            <span v-else-if="hasKey(p.id)" class="ai-tag ok">已配置</span>
            <span v-else class="ai-tag">未配置</span>
          </div>
          <div class="ai-provider-quota">
            <template v-if="p.quota.supported">
              <template v-if="snapOk(p.id)">
                <span class="ai-mini-total">{{ snapTotalText(p.id) }}</span>
                <span class="hint">{{ p.quota.label }}</span>
              </template>
              <span v-else-if="snapshots[p.id] && !snapshots[p.id]!.ok" class="ai-err-mini">查询失败 · 点击查看</span>
              <span v-else class="hint">{{ hasKey(p.id) ? '尚未查询，点击查看' : '保存 Key 后可查余额' }}</span>
            </template>
            <span v-else class="hint">{{ p.quota.label }}</span>
          </div>
        </div>
      </div>
    </aside>

    <section v-if="current" class="ai-main">
      <div class="ai-head">
        <div>
          <h2>
            {{ current.name }}
            <span class="ai-tag" :class="{ ok: current.quota.supported }">{{ current.quota.supported ? '余额可查' : '仅控制台查看' }}</span>
          </h2>
          <div class="hint">{{ current.freeNote }}</div>
        </div>
        <div class="row">
          <button v-if="current.keyUrl" class="btn sm" @click="openUrl(current.keyUrl)">获取 API Key ↗</button>
          <button v-if="current.consoleUrl" class="btn sm" @click="openUrl(current.consoleUrl)">额度控制台 ↗</button>
        </div>
      </div>

      <!-- 额度查询 -->
      <div class="ai-card ai-quota-card">
        <div class="row" style="align-items: flex-start">
          <div>
            <div class="sec-title" style="margin: 0">剩余额度</div>
            <div class="hint" style="margin-top: 3px">{{ current.quota.note }}</div>
          </div>
          <div style="flex: 1"></div>
          <button
            v-if="current.quota.supported"
            class="btn primary sm"
            :data-action="'query-' + current.id"
            :disabled="busyId === current.id || (current.requiresKey && !hasKey(current.id))"
            @click="query(current.id)"
          >
            {{ busyId === current.id ? '查询中…' : '查询额度' }}
          </button>
        </div>

        <template v-if="current.quota.supported">
          <div v-if="snap && snap.ok" class="ai-quota-result">
            <div class="ai-total">
              {{ formatMoney(snap.total, snap.currency) }}
              <span class="ai-total-unit">{{ current.quota.label }} · {{ currencyLabel(snap.currency) }}</span>
            </div>
            <div class="ai-items">
              <div v-for="it in snap.items" :key="it.key + it.label" class="ai-item">
                <span class="hint">{{ it.label }}</span>
                <b>{{ formatMoney(it.amount, snap.currency) }}</b>
              </div>
            </div>
            <div class="hint">
              查询时间 {{ fmtTime(snap.fetchedAt) }} · 来自 {{ current.name }} 官方接口{{ snap.note ? ' · ' + snap.note : '' }}
            </div>
          </div>
          <div v-else-if="snap && !snap.ok" class="ai-error" data-role="quota-error">
            {{ snap.error }}
            <span class="hint">（{{ fmtTime(snap.fetchedAt) }}）</span>
          </div>
          <div v-else class="hint">
            {{ current.requiresKey && !hasKey(current.id) ? '先在下方填写并保存 API Key，保存后会自动查询一次。' : '点击右上方「查询额度」读取当前余额。' }}
          </div>
        </template>
        <div v-else class="ai-note">
          <span>{{ current.quota.note }}</span>
          <button v-if="current.consoleUrl" class="btn sm" @click="openUrl(current.consoleUrl)">打开控制台查看 ↗</button>
        </div>
      </div>

      <!-- 接入配置 -->
      <div class="ai-card">
        <div class="sec-title" style="margin-top: 0">接入配置（BYOK）</div>
        <ol v-if="current.requiresKey" class="ai-steps">
          <li>
            到
            <button v-if="current.keyUrl" class="ai-link" @click="openUrl(current.keyUrl)">{{ current.short }} 开放平台 ↗</button>
            <span v-else>服务商控制台</span>
            用手机号注册并完成实名（多数厂商要求），在控制台创建并复制 API Key。
          </li>
          <li>把 Key 粘贴到下方保存；Key 只写入本机配置文件，不进入云同步与导出。</li>
          <li v-if="current.quota.supported">保存后会自动查询一次余额；之后可随时点「查询额度」或左侧「刷新全部额度」。</li>
        </ol>
        <div v-else class="hint" style="margin-bottom: 8px">
          本机 Ollama 不需要 API Key；请先在本机启动 <code>ollama serve</code> 并拉取对应模型。
        </div>

        <div v-if="current.requiresKey" class="field">
          <label>
            API Key
            <span v-if="hasKey(current.id)" class="ai-key-saved">已保存：{{ keyMasked(current.id) }}</span>
          </label>
          <div class="row">
            <input
              v-model="keyDraft[current.id]"
              type="password"
              autocomplete="off"
              spellcheck="false"
              :data-field="'key-' + current.id"
              :placeholder="hasKey(current.id) ? '已保存（留空保持不变；输入新 Key 可替换）' : '粘贴 API Key，例如 sk-…'"
            />
            <button class="btn primary sm" :data-action="'save-key-' + current.id" @click="saveKey(current.id)">保存 Key</button>
            <button v-if="hasKey(current.id)" class="btn sm danger" @click="clearKey(current.id)">清除</button>
          </div>
        </div>

        <div class="row ai-config-row">
          <div class="field" style="flex: 1">
            <label>模型（默认模型，可手填控制台里的模型 ID）</label>
            <input
              v-model="modelDraft[current.id]"
              :list="'ai-models-' + current.id"
              spellcheck="false"
              :data-field="'model-' + current.id"
              :placeholder="current.defaultModel || '模型 ID'"
            />
            <datalist :id="'ai-models-' + current.id">
              <option v-for="m in current.models" :key="m" :value="m"></option>
            </datalist>
          </div>
          <div class="field" style="flex: 1.3">
            <label>Base URL（OpenAI 兼容；留空则用官方默认）</label>
            <input
              v-model="baseDraft[current.id]"
              spellcheck="false"
              :data-field="'base-' + current.id"
              :placeholder="current.baseUrl || 'https://…/v1'"
            />
          </div>
        </div>

        <div class="row">
          <button class="btn primary sm" :data-action="'save-config-' + current.id" @click="saveProvider(current.id)">保存配置</button>
          <button class="btn sm" @click="resetProvider(current.id)">恢复默认地址 / 模型</button>
          <span v-if="saveMsg[current.id]" class="hint ai-save-msg" :class="{ err: saveErr[current.id] }">{{ saveMsg[current.id] }}</span>
        </div>
      </div>

      <div class="ai-foot">
        说明：额度查询只是向厂商发送一条只读请求，不会调用模型，也不会产生推理费用。显示的是查询时的账户余额 / 授信；免费额度、资源包与到期时间以各厂商控制台为准（免费档清单与限速会调整）。
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import {
  AI_PROVIDERS,
  currencyLabel,
  formatMoney,
  type QuotaSnapshot,
} from '@inkforge/core'

interface ProviderState {
  hasKey: boolean
  keyMasked: string
  baseUrl: string
  customBaseUrl: boolean
  model: string
}

interface ConfigResp {
  ok: boolean
  providers?: Record<string, ProviderState>
  error?: string
}

interface SnapshotResp {
  ok: boolean
  providerId: string
  currency: string
  total: number | null
  items: { key: string; label: string; amount: number | null }[]
  note?: string
  error?: string
  httpStatus?: number
  fetchedAt: number
}

const SNAP_LS_KEY = 'inkforge.ai.quota.v1'
const providers = AI_PROVIDERS
const selectedId = ref(providers[0].id)
const config = reactive<Record<string, ProviderState>>({})
const keyDraft = reactive<Record<string, string>>({})
const baseDraft = reactive<Record<string, string>>({})
const modelDraft = reactive<Record<string, string>>({})
const snapshots = reactive<Record<string, QuotaSnapshot>>({})
const saveMsg = reactive<Record<string, string>>({})
const saveErr = reactive<Record<string, boolean>>({})
const busyId = ref('')
const loadingAll = ref(false)
const refreshHint = ref('')
const loadError = ref('')

for (const p of providers) {
  config[p.id] = {
    hasKey: false,
    keyMasked: '',
    baseUrl: p.baseUrl,
    customBaseUrl: false,
    model: p.defaultModel,
  }
  keyDraft[p.id] = ''
  baseDraft[p.id] = p.baseUrl
  modelDraft[p.id] = p.defaultModel
}

const current = computed(() => providers.find((p) => p.id === selectedId.value) || providers[0])
const snap = computed(() => snapshots[selectedId.value])
const configuredCount = computed(() => providers.filter((p) => p.requiresKey && config[p.id]?.hasKey).length)

const flashTimers = new Map<string, ReturnType<typeof setTimeout>>()
function flash(id: string, msg: string, err = false) {
  saveMsg[id] = msg
  saveErr[id] = err
  const prev = flashTimers.get(id)
  if (prev) clearTimeout(prev)
  flashTimers.set(
    id,
    setTimeout(() => {
      saveMsg[id] = ''
      saveErr[id] = false
    }, 4000)
  )
}

function hasKey(id: string): boolean {
  return !!config[id]?.hasKey
}
function keyMasked(id: string): string {
  return config[id]?.keyMasked || ''
}
function snapOk(id: string): boolean {
  return !!snapshots[id]?.ok
}
function snapTotalText(id: string): string {
  const s = snapshots[id]
  return s ? formatMoney(s.total, s.currency) : '—'
}

function applyConfig(res: ConfigResp | undefined | null) {
  if (!res || !res.ok || !res.providers) return
  for (const p of providers) {
    const st = res.providers[p.id]
    if (!st) continue
    config[p.id] = { ...st }
    baseDraft[p.id] = st.baseUrl || ''
    modelDraft[p.id] = st.model || p.defaultModel
  }
}

async function reloadConfig() {
  loadError.value = ''
  try {
    const res = (await window.inkforge?.aiGetConfig()) as ConfigResp | undefined
    if (!res || !res.ok) {
      loadError.value = res?.error || '读取配置失败'
      return
    }
    applyConfig(res)
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  }
}

function loadSnapshots() {
  try {
    const raw = localStorage.getItem(SNAP_LS_KEY)
    if (!raw) return
    const data = JSON.parse(raw) as Record<string, QuotaSnapshot>
    for (const p of providers) {
      const s = data?.[p.id]
      if (s && p.quota.supported && typeof s.fetchedAt === 'number' && Array.isArray(s.items)) {
        snapshots[p.id] = s
      }
    }
  } catch {
    /* 忽略损坏的本地缓存 */
  }
}

function persistSnapshots() {
  try {
    const out: Record<string, QuotaSnapshot> = {}
    for (const p of providers) {
      const s = snapshots[p.id]
      if (s) out[p.id] = s
    }
    localStorage.setItem(SNAP_LS_KEY, JSON.stringify(out))
  } catch {
    /* 存储满或被禁用时忽略 */
  }
}

async function query(id: string) {
  const preset = providers.find((p) => p.id === id)
  if (!preset || !preset.quota.supported) return
  busyId.value = id
  try {
    const res = (await window.inkforge?.aiQueryQuota(id)) as SnapshotResp | undefined
    if (res && typeof res === 'object' && typeof res.fetchedAt === 'number') {
      snapshots[id] = res as QuotaSnapshot
    } else {
      snapshots[id] = {
        ok: false,
        providerId: id,
        currency: '',
        total: null,
        items: [],
        error: '主进程没有返回查询结果',
        fetchedAt: Date.now(),
      }
    }
  } catch (err) {
    snapshots[id] = {
      ok: false,
      providerId: id,
      currency: '',
      total: null,
      items: [],
      error: `查询失败：${err instanceof Error ? err.message : String(err)}`,
      fetchedAt: Date.now(),
    }
  } finally {
    if (busyId.value === id) busyId.value = ''
    persistSnapshots()
  }
}

async function refreshAll(auto: boolean) {
  if (loadingAll.value) return
  const targets = providers.filter((p) => p.quota.supported && (!p.requiresKey || hasKey(p.id)))
  if (!targets.length) {
    if (!auto) refreshHint.value = '还没有已配置 Key 的可查厂商'
    return
  }
  loadingAll.value = true
  refreshHint.value = ''
  let okCount = 0
  let failCount = 0
  for (const p of targets) {
    await query(p.id)
    if (snapOk(p.id)) okCount++
    else failCount++
  }
  loadingAll.value = false
  refreshHint.value = `已刷新 ${targets.length} 家：${okCount} 家成功${failCount ? `，${failCount} 家失败` : ''}`
}

async function saveKey(id: string) {
  const raw = (keyDraft[id] || '').trim()
  if (!raw) {
    flash(id, '请先粘贴 API Key', true)
    return
  }
  const res = (await window.inkforge?.aiSaveProvider(id, { apiKey: raw })) as ConfigResp | undefined
  if (!res?.ok) {
    flash(id, res?.error || '保存失败', true)
    return
  }
  applyConfig(res)
  keyDraft[id] = ''
  flash(id, 'Key 已保存到本机')
  const preset = providers.find((p) => p.id === id)
  if (preset?.quota.supported) void query(id)
}

async function clearKey(id: string) {
  if (!window.confirm(`确定清除「${providers.find((p) => p.id === id)?.short || id}」的 API Key？`)) return
  const res = (await window.inkforge?.aiSaveProvider(id, { apiKey: '' })) as ConfigResp | undefined
  if (!res?.ok) {
    flash(id, res?.error || '清除失败', true)
    return
  }
  applyConfig(res)
  keyDraft[id] = ''
  delete snapshots[id]
  persistSnapshots()
  flash(id, '已清除 Key')
}

async function saveProvider(id: string) {
  const res = (await window.inkforge?.aiSaveProvider(id, {
    baseUrl: baseDraft[id] ?? '',
    model: modelDraft[id] ?? '',
  })) as ConfigResp | undefined
  if (!res?.ok) {
    flash(id, res?.error || '保存失败', true)
    return
  }
  applyConfig(res)
  flash(id, '配置已保存')
}

async function resetProvider(id: string) {
  const preset = providers.find((p) => p.id === id)
  if (!preset) return
  baseDraft[id] = preset.baseUrl
  modelDraft[id] = preset.defaultModel
  await saveProvider(id)
}

async function openUrl(url?: string) {
  if (!url) return
  try {
    await window.inkforge?.openExternal(url)
  } catch {
    /* 忽略无法打开外链 */
  }
}

function fmtTime(ts: number): string {
  if (!ts) return '—'
  return new Date(ts).toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

onMounted(async () => {
  loadSnapshots()
  await reloadConfig()
  void refreshAll(true)
})

onBeforeUnmount(() => {
  for (const t of flashTimers.values()) clearTimeout(t)
  flashTimers.clear()
})
</script>
