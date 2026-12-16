import assert from 'node:assert/strict'
import test from 'node:test'
import { AI_PROVIDERS, customProviderBase, findAiProvider, isCustomProviderId } from './providers.js'
import { modelFreeTag } from './models.js'
import {
  currencyLabel,
  explainQuotaError,
  formatMoney,
  parseDeepSeekQuota,
  parseMoonshotQuota,
  parseOpenRouterQuota,
  parseQuota,
  parseSiliconFlowQuota,
  quotaEndpointFor,
  toAmount,
} from './quota.js'

test('AI_PROVIDERS 预设齐全且 id 唯一、额度能力标注正确', () => {
  const ids = AI_PROVIDERS.map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ['zhipu', 'hunyuan', 'siliconflow', 'deepseek', 'bailian', 'kimi', 'openrouter', 'ollama']) {
    assert.ok(findAiProvider(id), `缺少预设 ${id}`)
  }
  const supported = AI_PROVIDERS.filter((p) => p.quota.supported).map((p) => p.id).sort()
  assert.deepEqual(supported, ['deepseek', 'kimi', 'openrouter', 'siliconflow'])
  assert.equal(findAiProvider('ollama')?.requiresKey, false)
  // 混元预设：OpenAI 兼容地址 + 0 元档模型，余额只读控制台
  const hy = findAiProvider('hunyuan')!
  assert.equal(hy.baseUrl, 'https://api.hunyuan.cloud.tencent.com/v1')
  assert.equal(hy.requiresKey, true)
  assert.equal(hy.quota.supported, false)
  assert.ok(hy.models.includes('hunyuan-lite'))
  assert.ok(hy.models.includes(hy.defaultModel))
  // 静态 custom 预设已移除，改为应用内动态添加
  assert.equal(findAiProvider('custom'), undefined)
  const c = customProviderBase({ id: 'custom-abc', name: '我的中转站' })
  assert.equal(c.id, 'custom-abc')
  assert.equal(c.baseUrl, '')
  assert.equal(c.quota.supported, false)
  assert.equal(isCustomProviderId('custom-abc'), true)
  assert.equal(isCustomProviderId('deepseek'), false)
})

test('quotaEndpointFor 按 Base URL 的 origin 拼接相对端点，完整端点保持固定', () => {
  const ds = findAiProvider('deepseek')!
  assert.equal(quotaEndpointFor(ds, 'https://api.deepseek.com'), 'https://api.deepseek.com/user/balance')
  assert.equal(quotaEndpointFor(ds, 'https://api.deepseek.com/v1'), 'https://api.deepseek.com/user/balance')
  // 指向本地 mock / 镜像时同样走该站点
  assert.equal(quotaEndpointFor(ds, 'http://127.0.0.1:8787/v1'), 'http://127.0.0.1:8787/user/balance')

  const sf = findAiProvider('siliconflow')!
  assert.equal(quotaEndpointFor(sf, 'https://api.siliconflow.cn/v1/'), 'https://api.siliconflow.cn/v1/user/info')
  assert.equal(quotaEndpointFor(sf, 'https://api.siliconflow.com/v1'), 'https://api.siliconflow.com/v1/user/info')

  const kimi = findAiProvider('kimi')!
  assert.equal(quotaEndpointFor(kimi, 'https://api.moonshot.cn/v1'), 'https://api.moonshot.cn/v1/users/me/balance')

  const or = findAiProvider('openrouter')!
  assert.equal(quotaEndpointFor(or, 'https://openrouter.ai/api/v1'), 'https://openrouter.ai/api/v1/credits')
  assert.equal(quotaEndpointFor(or, 'https://mirror.example/v1'), 'https://openrouter.ai/api/v1/credits')

  assert.equal(quotaEndpointFor(findAiProvider('zhipu')!, 'https://open.bigmodel.cn/api/paas/v4'), null)
  assert.equal(quotaEndpointFor(findAiProvider('hunyuan')!, 'https://api.hunyuan.cloud.tencent.com/v1'), null)
  assert.equal(quotaEndpointFor(customProviderBase({ id: 'custom-abc', name: 'x' }), 'http://localhost:8080/v1'), null)
  assert.equal(quotaEndpointFor(ds, 'not-a-url'), null)
})

test('parseDeepSeekQuota 解析总余额/赠金/充值（字符串金额）', () => {
  const p = parseDeepSeekQuota({
    is_available: true,
    balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }],
  })
  assert.equal(p.currency, 'CNY')
  assert.equal(p.total, 110)
  assert.deepEqual(
    p.items.map((i) => [i.key, i.amount]),
    [
      ['total', 110],
      ['grant', 10],
      ['cash', 100],
    ]
  )
  assert.equal(p.note, undefined)

  const low = parseDeepSeekQuota({
    is_available: false,
    balance_infos: [{ currency: 'CNY', total_balance: '0.00', granted_balance: '0.00', topped_up_balance: '0.00' }],
  })
  assert.equal(low.total, 0)
  assert.match(low.note ?? '', /余额不足/)

  const multi = parseDeepSeekQuota({
    is_available: true,
    balance_infos: [
      { currency: 'CNY', total_balance: '5.00', granted_balance: '0', topped_up_balance: '5.00' },
      { currency: 'USD', total_balance: '2.50', granted_balance: '0', topped_up_balance: '2.50' },
    ],
  })
  assert.equal(multi.items.length, 4)
  assert.equal(multi.items[3].amount, 2.5)
  assert.match(multi.items[3].label, /USD/)

  assert.throws(() => parseDeepSeekQuota({ balance_infos: [] }), /没有余额信息/)
  assert.throws(() => parseDeepSeekQuota(null), /没有余额信息/)
})

test('parseSiliconFlowQuota 解析 totalBalance / chargeBalance / balance 并处理业务错误码', () => {
  const p = parseSiliconFlowQuota({
    code: 20000,
    message: 'Ok',
    status: true,
    data: { balance: '0.88', chargeBalance: '88.00', totalBalance: '88.88' },
  })
  assert.equal(p.total, 88.88)
  assert.equal(p.currency, 'CNY')
  assert.deepEqual(
    p.items.map((i) => i.amount),
    [88.88, 88, 0.88]
  )
  assert.throws(() => parseSiliconFlowQuota({ code: 20015, message: 'Invalid token' }), /Invalid token/)
  assert.throws(() => parseSiliconFlowQuota({ code: 20000, data: {} }), /totalBalance/)
  assert.throws(() => parseSiliconFlowQuota('oops'), /格式异常/)
})

test('parseMoonshotQuota 解析可用余额/代金券/现金并处理业务错误码', () => {
  const p = parseMoonshotQuota({
    code: 0,
    data: { available_balance: 49.58894, voucher_balance: 46.58893, cash_balance: 3.00001 },
    status: true,
  })
  assert.equal(p.total, 49.58894)
  assert.equal(p.currency, 'CNY')
  assert.equal(p.items[1].amount, 46.58893)
  assert.equal(p.items[2].amount, 3.00001)
  assert.throws(() => parseMoonshotQuota({ code: 123, error: { message: 'invalid key' } }), /invalid key/)
  assert.throws(() => parseMoonshotQuota({ code: 0, data: {} }), /available_balance/)
})

test('parseOpenRouterQuota 计算剩余额度 = total_credits − total_usage（美元）', () => {
  const p = parseOpenRouterQuota({ data: { total_credits: 100.5, total_usage: 25.75 } })
  assert.equal(p.total, 74.75)
  assert.equal(p.currency, 'USD')
  assert.deepEqual(
    p.items.map((i) => [i.key, i.amount]),
    [
      ['total', 74.75],
      ['limit', 100.5],
      ['used', 25.75],
    ]
  )
  // 小数精度：0.3 - 0.1 不应出现 0.19999999999999998
  const q = parseOpenRouterQuota({ data: { total_credits: 0.3, total_usage: 0.1 } })
  assert.equal(q.total, 0.2)
  assert.throws(() => parseOpenRouterQuota({}), /没有 data/)
  assert.throws(() => parseOpenRouterQuota({ data: {} }), /total_credits/)
})

test('parseQuota 按厂商分派，不支持的厂商抛出明确错误', () => {
  assert.equal(
    parseQuota('deepseek', {
      balance_infos: [{ currency: 'CNY', total_balance: '1', granted_balance: '0', topped_up_balance: '1' }],
    }).total,
    1
  )
  assert.throws(() => parseQuota('zhipu', {}), /暂不支持/)
  assert.throws(() => parseQuota('hunyuan', {}), /暂不支持/)
  assert.throws(() => parseQuota('custom-abc', {}), /暂不支持/)
})

test('explainQuotaError 给出可操作的中文提示', () => {
  assert.match(explainQuotaError(401, { error: { message: 'Authentication Fails' } }), /API Key 无效/)
  assert.match(explainQuotaError(401, { error: { message: 'Authentication Fails' } }), /Authentication Fails/)
  assert.match(explainQuotaError(403, {}), /没有访问权限/)
  assert.match(explainQuotaError(404, {}), /查询地址不存在/)
  assert.match(explainQuotaError(429, {}), /限流/)
  assert.match(explainQuotaError(503, {}), /暂时不可用/)
  assert.match(explainQuotaError(400, 'bad request'), /bad request/)
  assert.equal(explainQuotaError(418, { foo: 'bar' }), '查询失败（HTTP 418）')
})

test('toAmount / formatMoney / currencyLabel', () => {
  assert.equal(toAmount(' 12.30 '), 12.3)
  assert.equal(toAmount(''), null)
  assert.equal(toAmount('abc'), null)
  assert.equal(toAmount(null), null)
  assert.equal(formatMoney(110, 'CNY'), '¥110.00')
  assert.equal(formatMoney(0.2, 'USD'), '$0.2000')
  assert.equal(formatMoney(74.75, 'USD'), '$74.75')
  assert.equal(formatMoney(null, 'CNY'), '—')
  assert.equal(formatMoney(1.5, 'EUR'), 'EUR 1.50')
  assert.equal(currencyLabel('CNY'), '人民币')
  assert.equal(currencyLabel('USD'), '美元')
  assert.equal(currencyLabel(''), '人民币')
})

test('modelFreeTag 标注已知免费/本地模型，无法判定的不臆测', () => {
  assert.equal(modelFreeTag('zhipu', 'glm-4-flash'), '免费')
  assert.equal(modelFreeTag('zhipu', 'glm-4.7-flash'), '免费')
  assert.equal(modelFreeTag('zhipu', 'glm-4-plus'), '')
  assert.equal(modelFreeTag('hunyuan', 'hunyuan-lite'), '免费')
  assert.equal(modelFreeTag('hunyuan', 'hunyuan-turbos-latest'), '')
  assert.equal(modelFreeTag('siliconflow', 'THUDM/GLM-4-9B-0414'), '免费')
  assert.equal(modelFreeTag('siliconflow', 'deepseek-ai/DeepSeek-V3'), '')
  assert.equal(modelFreeTag('openrouter', 'deepseek/deepseek-r1:free'), '免费')
  assert.equal(modelFreeTag('openrouter', 'openai/gpt-4o-mini'), '')
  assert.equal(modelFreeTag('ollama', 'qwen3:8b'), '本地')
  assert.equal(modelFreeTag('deepseek', 'deepseek-flash'), '')
  assert.equal(modelFreeTag('custom-x', 'whatever-free'), '')
  assert.equal(modelFreeTag('zhipu', ''), '')
})
