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
        <button class="btn primary sm" :disabled="loadingAll || !providers.length" @click="refreshAll(false)">
          {{ loadingAll ? '正在刷新…' : '↻ 刷新全部额度' }}
        </button>
        <button class="btn sm" data-action="add-provider" @click="startAdd">＋ 添加自定义服务</button>
      </div>
      <div class="hint ai-side-tip">{{ refreshHint || '只读查询余额，不调用模型、不扣费。Key 只存在本机。' }}</div>

      <div class="ai-provider-list">
        <div v-if="!providers.length" class="hint" style="padding: 6px 2px">{{ loadError ? '读取配置失败' : '加载中…' }}</div>
        <div
          v-for="p in providers"
          :key="p.id"
          class="ai-provider"
          :class="{ active: !adding && p.id === selectedId }"
          :data-provider="p.id"
          @click="selectProvider(p.id)"
        >
          <div class="row">
            <b :title="p.name">{{ p.name }}</b>
            <div style="flex: 1"></div>
            <span v-if="!p.builtin" class="ai-tag">自定义</span>
            <span v-if="p.id === activeProviderId" class="ai-tag ok" title="当前默认 AI 服务（核对 / 润色 / 取名默认使用）">默认</span>
            <span v-if="!p.requiresKey" class="ai-tag">免 Key</span>
            <span v-else-if="p.hasKey && p.id !== activeProviderId" class="ai-tag ok">已配置</span>
            <span v-else-if="!p.hasKey" class="ai-tag">未配置</span>
          </div>
          <div class="ai-provider-quota">
            <template v-if="p.quota.supported">
              <template v-if="snapshots[p.id]?.ok">
                <span class="ai-mini-total">{{ snapTotalText(p.id) }}</span>
                <span class="hint">{{ p.quota.label }}</span>
              </template>
              <span v-else-if="snapshots[p.id] && !snapshots[p.id]!.ok" class="ai-err-mini">查询失败 · 点击查看</span>
              <span v-else class="hint">{{ p.hasKey ? '尚未查询，点击查看' : '保存 Key 后可查余额' }}</span>
            </template>
            <span v-else class="hint">{{ p.model || p.quota.label }}</span>
          </div>
        </div>
      </div>
    </aside>

    <!-- 新增自定义服务 -->
    <section v-if="adding" class="ai-main">
      <div class="ai-head">
        <div>
          <h2>添加自定义 AI 服务</h2>
          <div class="hint">
            任何兼容 OpenAI 协议（<code>/chat/completions</code> + Bearer 鉴权）的服务都能接入：中转站、企业网关、本地 LM Studio / vLLM 等。
            创建后可在配置里从 <code>/models</code> 拉取模型列表，也可手动添加模型。
          </div>
        </div>
      </div>

      <div class="ai-card">
        <div class="field">
          <label>服务名称</label>
          <input v-model="addForm.name" data-field="add-name" maxlength="40" placeholder="例如：我的中转站 / 本地 LM Studio" />
        </div>
        <div class="field">
          <label>Base URL（OpenAI 兼容地址，必填）</label>
          <input
            v-model="addForm.baseUrl"
            data-field="add-baseUrl"
            spellcheck="false"
            placeholder="https://…/v1（本地示例：http://127.0.0.1:1234/v1）"
          />
        </div>
        <div class="field">
          <label>API Key（可选；本地免鉴权端点可留空）</label>
          <input
            v-model="addForm.apiKey"
            data-field="add-key"
            type="password"
            autocomplete="off"
            spellcheck="false"
            placeholder="粘贴密钥值本身（不是密钥的 ID / 名称）"
          />
        </div>
        <div class="field">
          <label>默认模型（可选；创建后可拉取模型列表或手动添加）</label>
          <input v-model="addForm.model" data-field="add-model" spellcheck="false" placeholder="例如：deepseek-chat / gpt-4o-mini" />
        </div>
        <div class="row">
          <button class="btn primary sm" data-action="create-provider" :disabled="creating" @click="createProvider">
            {{ creating ? '创建中…' : '创建服务' }}
          </button>
          <button class="btn sm" data-action="cancel-add" @click="cancelAdd">取消</button>
          <span v-if="addError" class="hint ai-save-msg err" data-role="add-error">{{ addError }}</span>
        </div>
      </div>

      <div class="ai-foot">
        自定义服务的名称、Base URL、Key 与模型列表都保存在本机配置文件；Key 只显示脱敏值，不会进入草稿或云同步。
        自定义端点暂无统一的余额查询接口（左侧显示「不支持查询」）；如需查余额请选对应的内置预设。
      </div>
    </section>

    <!-- 服务详情与配置 -->
    <section v-else class="ai-main" :data-provider-detail="current?.id || ''">
      <template v-if="current && draft">
        <div class="ai-head">
          <div>
            <h2>
              {{ current.name }}
              <span v-if="current.id === activeProviderId" class="ai-tag ok" data-role="active-tag">默认服务</span>
              <span class="ai-tag" :class="{ ok: current.quota.supported }">{{ current.quota.supported ? '余额可查' : '仅控制台查看' }}</span>
              <span v-if="!current.builtin" class="ai-tag">自定义服务</span>
            </h2>
            <div class="hint">{{ current.freeNote }}</div>
          </div>
          <div class="row" style="flex-wrap: wrap; justify-content: flex-end">
            <button
              v-if="current.id !== activeProviderId"
              class="btn sm primary"
              data-action="set-active"
              :disabled="settingActive || !canBeActive(current)"
              :title="canBeActive(current) ? 'AI 核对 / 润色 / AI 取名默认使用该服务与模型' : '请先保存 API Key 再设为默认'"
              @click="setActive(current.id)"
            >{{ settingActive ? '设置中…' : '设为默认' }}</button>
            <button v-if="current.keyUrl" class="btn sm" @click="openUrl(current.keyUrl)">获取 API Key ↗</button>
            <button v-if="current.consoleUrl" class="btn sm" @click="openUrl(current.consoleUrl)">额度控制台 ↗</button>
          </div>
        </div>

        <!-- 额度查询 -->
        <div class="ai-card ai-quota-card">
          <div class="row" style="align-items: flex-start">
            <div>
              <div class="sec-title" style="margin: 0">剩余额度</div>
              <div v-if="current.quota.supported" class="hint" style="margin-top: 3px">{{ current.quota.note }}</div>
            </div>
            <div style="flex: 1"></div>
            <button
              v-if="current.quota.supported"
              class="btn primary sm"
              :data-action="'query-' + current.id"
              :disabled="busyId === current.id || (current.requiresKey && !current.hasKey)"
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
              {{ current.requiresKey && !current.hasKey ? '先在下方填写并保存 API Key，保存后会自动查询一次。' : '点击右上方「查询额度」读取当前余额。' }}
            </div>
          </template>
          <div v-else class="ai-note">
            <span>{{ current.quota.note }}</span>
            <button v-if="current.consoleUrl" class="btn sm" @click="openUrl(current.consoleUrl)">打开控制台查看 ↗</button>
          </div>
        </div>

        <!-- 接入配置 -->
        <div class="ai-card">
          <div class="sec-title" style="margin-top: 0">接入配置（BYOK · 可动态修改）</div>

          <template v-if="current.builtin">
            <ol v-if="current.requiresKey" class="ai-steps">
              <li>
                到
                <button v-if="current.keyUrl" class="ai-link" @click="openUrl(current.keyUrl)">{{ current.short }} 开放平台 ↗</button>
                <span v-else>服务商控制台</span>
                用手机号注册并完成实名（多数厂商要求），在控制台创建 API Key。
              </li>
              <li>把 <b>密钥值本身</b> 粘贴到下方保存（不是密钥的 ID / 名称）；Key 只写入本机配置文件，不进入云同步与导出。</li>
              <li v-if="current.quota.supported">保存后会自动查询一次余额；之后可随时点「查询额度」或左侧「刷新全部额度」。</li>
              <li v-else>当前厂商暂无余额查询接口，可在「模型」处点「拉取模型列表」读取可用模型，或手动添加模型 ID。</li>
            </ol>
            <div v-else class="hint" style="margin-bottom: 8px">
              本机 Ollama 不需要 API Key；请先在本机启动 <code>ollama serve</code> 并拉取对应模型，再点「拉取模型列表」。
            </div>
          </template>
          <div v-else class="hint" style="margin-bottom: 8px">
            自定义服务：名称、Base URL、模型与 Key 都由你填写。本地免鉴权端点（如 LM Studio）可以不填 Key；其他端点请粘贴密钥值本身。
          </div>

          <div v-if="!current.builtin" class="field">
            <label>服务名称</label>
            <input v-model="draft.name" :data-field="'name-' + current.id" maxlength="40" placeholder="服务名称" />
          </div>

          <div v-if="current.requiresKey" class="field">
            <label>
              API Key（只填密钥值本身）
              <span v-if="current.hasKey" class="ai-key-saved">已保存：{{ current.keyMasked }}</span>
            </label>
            <div class="row">
              <input
                v-model="keyDraft[current.id]"
                type="password"
                autocomplete="off"
                spellcheck="false"
                :data-field="'key-' + current.id"
                :placeholder="current.hasKey ? '已保存（留空保持不变；输入新 Key 可替换）' : '粘贴 API Key / SecretKey 本身，例如 sk-…'"
              />
              <button class="btn primary sm" :data-action="'save-key-' + current.id" @click="saveKey(current.id)">保存 Key</button>
              <button v-if="current.hasKey" class="btn sm danger" :data-action="'clear-key-' + current.id" @click="clearKey(current.id)">清除</button>
            </div>
            <div class="hint">
              填的是创建 API Key 时生成的<b>密钥值</b>（常见形如 <code>sk-…</code>；混元旧版控制台里是 SecretId 旁边那串 SecretKey），
              <b>不是</b>密钥的 ID / 名称，也不要填腾讯云 CAM 的 SecretId。填错时通常提示 401 无权限。
            </div>
          </div>

          <div class="field">
            <label>当前模型（下拉选择；修改后点「保存配置」生效）</label>
            <div class="row">
              <select v-model="draft.model" :data-field="'model-' + current.id">
                <option v-if="!draft.model || !draft.models.includes(draft.model)" :value="draft.model">
                  {{ draft.model || '（未选择模型，请先拉取或添加）' }}
                </option>
                <option v-for="m in draft.models" :key="m" :value="m">{{ m }}{{ freeTag(m) ? `（${freeTag(m)}）` : '' }}</option>
              </select>
              <button
                class="btn sm"
                :data-action="'fetch-models-' + current.id"
                :disabled="fetchingModelsId === current.id"
                @click="fetchModels(current.id)"
              >
                {{ fetchingModelsId === current.id ? '拉取中…' : '↻ 拉取模型列表' }}
              </button>
            </div>
            <div class="hint">
              「拉取模型列表」会请求该服务商的 <code>/models</code> 接口（只读、不扣费），并与下面列表合并；
              列表里带 <span class="ai-free-tag">免费</span> 标记的是按公开规则长期免费的模型（如智谱 GLM-*-Flash、混元 hunyuan-lite、OpenRouter :free 等），其余模型可能计费，最终以厂商控制台为准。
            </div>
          </div>

          <div class="field">
            <label>可选模型（{{ draft.models.length }} 个；点击选用，× 移除）</label>
            <div class="ai-model-chips" :data-role="'models-' + current.id">
              <span v-if="!draft.models.length" class="hint">还没有模型：点上方「拉取模型列表」，或在下方手动添加模型 ID。</span>
              <span v-for="m in draft.models" :key="m" class="ai-model-chip" :class="{ active: m === draft.model }">
                <button type="button" class="ai-chip-main" :title="'选用 ' + m" @click="pickModel(m)">{{ m }}</button>
                <span v-if="freeTag(m)" class="ai-free-tag" :class="{ local: freeTag(m) === '本地' }" :title="freeTag(m) === '本地' ? '本机推理，无 API 费用' : '按公开规则为免费档模型，限速与可用性以厂商控制台为准'">{{ freeTag(m) }}</span>
                <button type="button" class="ai-chip-x" title="从列表移除" @click="removeModel(current.id, m)">×</button>
              </span>
            </div>
            <div class="row ai-model-add">
              <input
                v-model="modelAdd[current.id]"
                :data-field="'add-model-' + current.id"
                spellcheck="false"
                placeholder="手动添加模型 ID，例如 deepseek-chat"
                @keyup.enter="addModel(current.id)"
              />
              <button class="btn sm" :data-action="'add-model-' + current.id" @click="addModel(current.id)">＋ 添加</button>
            </div>
          </div>

          <div class="field">
            <label>Base URL（OpenAI 兼容{{ current.builtin ? '；留空则恢复官方默认地址' : '；必填' }}）</label>
            <div class="row">
              <input
                v-model="draft.baseUrl"
                spellcheck="false"
                :data-field="'base-' + current.id"
                :placeholder="current.defaultBaseUrl || 'https://…/v1'"
              />
              <button v-if="current.baseUrl" class="btn sm" title="打开当前 Base URL" @click="openUrl(current.baseUrl)">打开 ↗</button>
            </div>
            <div class="hint">默认：<code>{{ current.defaultBaseUrl || '（自定义服务需自行填写）' }}</code></div>
          </div>

          <div class="row">
            <button class="btn primary sm" :data-action="'save-config-' + current.id" @click="saveProvider(current.id)">保存配置</button>
            <button v-if="current.builtin" class="btn sm" :data-action="'reset-' + current.id" @click="resetProvider(current.id)">
              恢复默认地址 / 模型
            </button>
            <button v-else class="btn sm danger" :data-action="'remove-' + current.id" @click="removeProvider(current.id)">
              删除此服务
            </button>
            <span v-if="dirty" class="hint ai-dirty">有未保存修改</span>
            <span v-if="saveMsg[current.id]" class="hint ai-save-msg" :class="{ err: saveErr[current.id] }">{{ saveMsg[current.id] }}</span>
          </div>
        </div>

        <div class="ai-card ai-capabilities">
          <div class="sec-title" style="margin-top: 0">AI 写作能力入口（统一复用这里的默认服务与模型）</div>
          <ul class="ai-steps">
            <li><b>节点完成度核对</b>：小说节点窗口 → 选中节点并关联章节（可多选）→「AI 核对完成度」。多章会自动分批（每批 ≤6 章 / ≤6500 字），证据必须为正文原文摘录，点「采纳」才会勾选。</li>
            <li><b>全章润色 / 选区润色</b>：主窗口编辑区顶部工具栏。左右对照显示改动，确认后整章替换会自动保留原稿副本章节并写入时光机；选区只替换选中文字。</li>
            <li><b>AI 取名</b>：取名器窗口勾选「AI 取名（同时生成）」，与本地名字同数量、同分类规则。</li>
            <li><b>AI 续写（卡文辅助）</b>：主窗口编辑区顶部工具栏「AI 续写」→ 独立确认窗口左右对照原文与续写，可改篇幅（约 300 / 600 / 1000 字）并重新续写；只有确认后才追加到章节末尾（追加前写时光机），未确认关闭自动保存为同卷副本「原标题（AI续写）」，不改原文；只发送原文末尾约 3,600 字与本章关联节点、人物名单参考。</li>
            <li><b>灵感随笔归纳与串联</b>：灵感随笔窗口 →「AI 归纳」→ 选范围（勾选的随笔 / 全书灵感 / 全书设定总览）→ 预览后「保存为新灵感副本」。只读灵感、大纲、人物关系、节点与章节标题（不读正文全文），素材超过约 4,000 tokens 会自动分块提取再汇总；每条要点校验并标注来源，只新增带「AI 生成」标签的副本，不改原始内容。</li>
            <li><b>词组补全（本地词库，不调用 AI）</b>：主窗口编辑区顶部工具栏「词组补全」开关（默认关闭）。根据本书人物卡（姓名、别名、势力）、小说节点（关联项与关键词）和已写正文，在本机抽取人名、地名、术语与高频短词组；输入到词条前缀时在光标下方提示，Tab 采纳 / ↑↓ 切换 / Esc 关闭，继续输入即消失。完全离线、不发送正文、不消耗 token，也不受这里的服务与额度影响。</li>
          </ul>
        </div>

        <div class="ai-foot">
          说明：额度查询与「拉取模型列表」只是向服务商发送只读 GET 请求，不会调用模型，也不会产生推理费用；
          只有在你点击「AI 核对 / 润色 / AI 续写 / AI 取名 / AI 归纳」时才会调用模型并生成推理费用（免费档模型通常为 0 元）。
          「词组补全」为纯本地词库功能，不调用模型、不联网。
          显示的是查询时的账户余额 / 授信；免费额度、资源包与到期时间以各厂商控制台为准（免费档清单与限速会调整）。
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import {
  currencyLabel,
  formatMoney,
  modelFreeTag,
  type AiProviderPublicState,
  type QuotaSnapshot,
} from '@inkforge/core'

interface ConfigResp {
  ok: boolean
  providers?: AiProviderPublicState[]
  activeProviderId?: string
  error?: string
}

interface AddResp extends ConfigResp {
  id?: string
}

interface FetchModelsResp {
  ok: boolean
  models?: string[]
  endpoint?: string
  error?: string
}

interface Draft {
  name: string
  baseUrl: string
  model: string
  models: string[]
}

const SNAP_LS_KEY = 'inkforge.ai.quota.v1'

const providers = ref<AiProviderPublicState[]>([])
const activeProviderId = ref('')
const settingActive = ref(false)
const selectedId = ref('')
const drafts = reactive<Record<string, Draft>>({})
const keyDraft = reactive<Record<string, string>>({})
const modelAdd = reactive<Record<string, string>>({})
const snapshots = reactive<Record<string, QuotaSnapshot>>({})
const saveMsg = reactive<Record<string, string>>({})
const saveErr = reactive<Record<string, boolean>>({})
const busyId = ref('')
const fetchingModelsId = ref('')
const loadingAll = ref(false)
const refreshHint = ref('')
const loadError = ref('')

const adding = ref(false)
const creating = ref(false)
const addError = ref('')
const addForm = reactive({ name: '', baseUrl: '', apiKey: '', model: '' })

const EMPTY_DRAFT: Draft = { name: '', baseUrl: '', model: '', models: [] }

const current = computed<AiProviderPublicState | null>(
  () => providers.value.find((p) => p.id === selectedId.value) ?? providers.value[0] ?? null
)
const draft = computed<Draft>(() => drafts[current.value?.id ?? ''] ?? EMPTY_DRAFT)
const snap = computed(() => snapshots[selectedId.value])
const configuredCount = computed(() => providers.value.filter((p) => p.hasKey).length)
const dirty = computed(() => {
  const c = current.value
  const d = draft.value
  if (!c || !d || !drafts[c.id]) return false
  const normBase = (s: string) => (s || '').trim().replace(/\/+$/, '')
  if (normBase(d.baseUrl) !== normBase(c.baseUrl)) return true
  if ((d.model || '').trim() !== c.model) return true
  if (d.models.length !== c.models.length || d.models.some((m, i) => m !== c.models[i])) return true
  if (!c.builtin && d.name.trim() !== c.name) return true
  return false
})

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

function snapTotalText(id: string): string {
  const s = snapshots[id]
  return s ? formatMoney(s.total, s.currency) : '—'
}

/** 当前选中服务商下某模型的免费标注（'' / 免费 / 本地）。 */
function freeTag(modelId: string): string {
  return current.value ? modelFreeTag(current.value.id, modelId) : ''
}

/** 是否可设为默认服务：内置需 Key 的厂商要已保存 Key；自定义服务 / Ollama 可直接用。 */
function canBeActive(p: AiProviderPublicState): boolean {
  if (!p.builtin) return true
  if (!p.requiresKey) return true
  return p.hasKey
}

async function setActive(id: string) {
  if (settingActive.value) return
  settingActive.value = true
  try {
    const res = (await window.inkforge?.aiSetActiveProvider(id)) as ConfigResp | undefined
    if (!res?.ok) {
      flash(id, res?.error || '设为默认失败', true)
      return
    }
    applyConfig(res)
    const p = providers.value.find((x) => x.id === id)
    flash(id, '已设为默认 AI 服务；核对 / 润色 / 取名都会使用它')
    refreshHint.value = `默认 AI 服务：${p?.name || id}`
  } catch (err) {
    flash(id, `设为默认失败：${err instanceof Error ? err.message : String(err)}`, true)
  } finally {
    settingActive.value = false
  }
}

function initDraft(p: AiProviderPublicState) {
  drafts[p.id] = {
    name: p.name,
    baseUrl: p.baseUrl,
    model: p.model,
    models: [...p.models],
  }
  if (!(p.id in keyDraft)) keyDraft[p.id] = ''
  if (!(p.id in modelAdd)) modelAdd[p.id] = ''
}

function syncDraft(p: AiProviderPublicState) {
  const d = drafts[p.id]
  if (!d) {
    initDraft(p)
    return
  }
  d.name = p.name
  d.baseUrl = p.baseUrl
  d.model = p.model
  d.models = [...p.models]
}

/** 应用主进程返回的完整服务商列表；syncId 指定要同步（覆盖）表单草稿的服务商。 */
function applyConfig(res: ConfigResp | undefined | null, syncId?: string): void {
  if (!res || !res.ok || !res.providers) return
  providers.value = res.providers
  if (typeof res.activeProviderId === 'string') activeProviderId.value = res.activeProviderId
  const ids = new Set<string>()
  for (const p of res.providers) {
    ids.add(p.id)
    if (!drafts[p.id]) initDraft(p)
    else if (syncId === '*' || syncId === p.id) syncDraft(p)
  }
  for (const id of Object.keys(drafts)) {
    if (!ids.has(id)) {
      delete drafts[id]
      delete keyDraft[id]
      delete modelAdd[id]
    }
  }
  if (!ids.has(selectedId.value)) selectedId.value = res.providers[0]?.id ?? ''
}

async function reloadConfig() {
  loadError.value = ''
  try {
    const res = (await window.inkforge?.aiGetConfig()) as ConfigResp | undefined
    if (!res || !res.ok) {
      loadError.value = res?.error || '读取配置失败'
      return
    }
    applyConfig(res, '*')
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  }
}

function loadSnapshots() {
  try {
    const raw = localStorage.getItem(SNAP_LS_KEY)
    if (!raw) return
    const data = JSON.parse(raw) as Record<string, QuotaSnapshot>
    if (!data || typeof data !== 'object') return
    for (const [id, s] of Object.entries(data)) {
      if (s && typeof s.fetchedAt === 'number' && Array.isArray(s.items)) snapshots[id] = s
    }
  } catch {
    /* 忽略损坏的本地缓存 */
  }
}

function persistSnapshots() {
  try {
    const out: Record<string, QuotaSnapshot> = {}
    for (const p of providers.value) {
      const s = snapshots[p.id]
      if (s && p.quota.supported) out[p.id] = s
    }
    localStorage.setItem(SNAP_LS_KEY, JSON.stringify(out))
  } catch {
    /* 存储满或被禁用时忽略 */
  }
}

async function query(id: string) {
  const preset = providers.value.find((p) => p.id === id)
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

async function refreshAll(auto: boolean) {
  if (loadingAll.value) return
  const targets = providers.value.filter((p) => p.quota.supported && (!p.requiresKey || p.hasKey))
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
    if (snapshots[p.id]?.ok) okCount++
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
  const preset = providers.value.find((p) => p.id === id)
  if (preset?.quota.supported) void query(id)
}

async function clearKey(id: string) {
  const preset = providers.value.find((p) => p.id === id)
  if (!window.confirm(`确定清除「${preset?.short || id}」的 API Key？`)) return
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

/** 把当前表单草稿保存到主进程；返回是否成功。 */
async function persistDraft(
  id: string,
  opts: { silent?: boolean; successMsg?: string } = {}
): Promise<boolean> {
  const p = providers.value.find((x) => x.id === id)
  const d = drafts[id]
  if (!p || !d) return false
  // 必须传纯对象/纯数组：Vue 的 reactive Proxy 不能经 contextBridge 克隆（会报 An object could not be cloned）
  const patch: { baseUrl: string; model: string; models: string[]; name?: string } = {
    baseUrl: String(d.baseUrl || ''),
    model: String(d.model || ''),
    models: d.models.map((m) => String(m)),
  }
  if (!p.builtin) patch.name = String(d.name || '')
  try {
    const res = (await window.inkforge?.aiSaveProvider(id, patch)) as ConfigResp | undefined
    if (!res?.ok) {
      if (!opts.silent || res?.error) flash(id, res?.error || '保存失败', true)
      return false
    }
    applyConfig(res, id)
    if (!opts.silent) flash(id, opts.successMsg || '配置已保存')
    return true
  } catch (err) {
    flash(id, `保存失败：${err instanceof Error ? err.message : String(err)}`, true)
    return false
  }
}

async function saveProvider(id: string) {
  await persistDraft(id, { successMsg: '配置已保存' })
}

async function resetProvider(id: string) {
  const p = providers.value.find((x) => x.id === id)
  if (!p || !p.builtin) return
  drafts[id] = {
    name: p.name,
    baseUrl: p.defaultBaseUrl,
    model: p.defaultModel,
    models: [...p.defaultModels],
  }
  await persistDraft(id, { successMsg: '已恢复默认地址与模型列表' })
}

function pickModel(m: string) {
  if (!current.value) return
  const d = drafts[current.value.id]
  if (d) d.model = m
}

function addModel(id: string) {
  const d = drafts[id]
  if (!d) return
  const value = (modelAdd[id] || '').trim()
  if (!value) {
    flash(id, '请输入要添加的模型 ID', true)
    return
  }
  if (value.length > 200) {
    flash(id, '模型 ID 过长（最多 200 字）', true)
    return
  }
  if (!d.models.includes(value)) d.models.push(value)
  modelAdd[id] = ''
  if (!d.model) d.model = value
  flash(id, '已加入模型列表，点「保存配置」生效')
}

function removeModel(id: string, m: string) {
  const d = drafts[id]
  if (!d) return
  d.models = d.models.filter((x) => x !== m)
  if (d.model === m) d.model = d.models[0] || ''
}

async function fetchModels(id: string) {
  if (fetchingModelsId.value) return
  fetchingModelsId.value = id
  try {
    // 先把当前表单（Base URL / 模型 / 名称）落盘，拉取时使用最新地址
    const saved = await persistDraft(id, { silent: true })
    if (!saved) return
    const res = (await window.inkforge?.aiFetchModels(id)) as FetchModelsResp | undefined
    if (!res || !res.ok || !res.models) {
      flash(id, res?.error || '拉取模型列表失败', true)
      return
    }
    const d = drafts[id]
    if (!d) return
    let added = 0
    const merged = [...d.models]
    for (const m of res.models) {
      if (!merged.includes(m)) {
        merged.push(m)
        added++
      }
    }
    d.models = merged
    if (!d.model && merged.length) d.model = merged[0]
    const freeCount = res.models.filter((m) => !!modelFreeTag(id, m)).length
    const freeNote = freeCount ? `，其中标注免费/本地 ${freeCount} 个` : ''
    if (added > 0) {
      await persistDraft(id, {
        successMsg: `已拉取 ${res.models.length} 个模型${freeNote}，新增 ${added} 个，已保存`,
      })
    } else {
      flash(id, `已拉取 ${res.models.length} 个模型${freeNote}，均在当前列表中`)
    }
  } catch (err) {
    flash(id, `拉取模型列表失败：${err instanceof Error ? err.message : String(err)}`, true)
  } finally {
    if (fetchingModelsId.value === id) fetchingModelsId.value = ''
  }
}

function selectProvider(id: string) {
  adding.value = false
  selectedId.value = id
}

function startAdd() {
  adding.value = true
  addError.value = ''
  addForm.name = ''
  addForm.baseUrl = ''
  addForm.apiKey = ''
  addForm.model = ''
}

function cancelAdd() {
  adding.value = false
  addError.value = ''
}

async function createProvider() {
  if (creating.value) return
  const name = addForm.name.trim()
  const baseUrl = addForm.baseUrl.trim()
  if (!name) {
    addError.value = '请填写服务名称'
    return
  }
  if (!baseUrl) {
    addError.value = '请填写 Base URL（如 https://…/v1）'
    return
  }
  creating.value = true
  addError.value = ''
  try {
    const res = (await window.inkforge?.aiAddProvider({
      name,
      baseUrl,
      apiKey: addForm.apiKey.trim(),
      model: addForm.model.trim(),
    })) as AddResp | undefined
    if (!res?.ok || !res.id) {
      addError.value = res?.error || '创建失败'
      return
    }
    applyConfig(res, res.id)
    selectedId.value = res.id
    adding.value = false
    flash(res.id, '自定义服务已创建；可点「拉取模型列表」或手动添加模型')
  } catch (err) {
    addError.value = err instanceof Error ? err.message : String(err)
  } finally {
    creating.value = false
  }
}

async function removeProvider(id: string) {
  const p = providers.value.find((x) => x.id === id)
  if (!p || p.builtin) return
  if (!window.confirm(`确定删除自定义服务「${p.name}」？它保存的 Key、模型列表会一并从本机移除。`)) return
  const res = (await window.inkforge?.aiRemoveProvider(id)) as ConfigResp | undefined
  if (!res?.ok) {
    flash(id, res?.error || '删除失败', true)
    return
  }
  delete snapshots[id]
  const name = p.name
  selectedId.value = providers.value.find((x) => x.id !== id)?.id ?? ''
  applyConfig(res)
  persistSnapshots()
  refreshHint.value = `已删除自定义服务：${name}`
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
