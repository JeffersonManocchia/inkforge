import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chatEndpointFor,
  congestionFallbackModel,
  explainChatError,
  extractAiErrorMessage,
  parseChatCompletion,
  shouldDisableThinking,
} from './chat.js'

test('chatEndpointFor 保留路径前缀并拼 /chat/completions', () => {
  assert.equal(chatEndpointFor('https://api.deepseek.com'), 'https://api.deepseek.com/chat/completions')
  assert.equal(chatEndpointFor('https://api.deepseek.com/v1/'), 'https://api.deepseek.com/v1/chat/completions')
  assert.equal(
    chatEndpointFor('https://open.bigmodel.cn/api/paas/v4'),
    'https://open.bigmodel.cn/api/paas/v4/chat/completions'
  )
  assert.equal(
    chatEndpointFor('http://127.0.0.1:11434/v1/chat/completions'),
    'http://127.0.0.1:11434/v1/chat/completions'
  )
  assert.equal(chatEndpointFor('ftp://x'), null)
  assert.equal(chatEndpointFor(''), null)
  assert.equal(chatEndpointFor('not a url'), null)
})

test('parseChatCompletion 解析字符串/分段内容与用量', () => {
  const r = parseChatCompletion({
    model: 'glm-4-flash',
    choices: [{ message: { role: 'assistant', content: '  润色后的文字  ' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
  })
  assert.equal(r.content, '润色后的文字')
  assert.equal(r.finishReason, 'stop')
  assert.equal(r.model, 'glm-4-flash')
  assert.deepEqual(r.usage, { promptTokens: 120, completionTokens: 30, totalTokens: 150 })
  const r2 = parseChatCompletion({
    choices: [{ message: { content: [{ type: 'text', text: '你' }, { type: 'text', text: '好' }] } }],
  })
  assert.equal(r2.content, '你好')
  assert.equal(r2.usage.totalTokens, 0)
  assert.throws(() => parseChatCompletion({}), /没有 choices/)
  assert.throws(() => parseChatCompletion({ choices: [{ message: { content: '   ' } }] }), /空内容/)
})

test('explainChatError 分类中文提示并附厂商原文', () => {
  const e401 = explainChatError(401, { error: { message: 'Invalid API key' } })
  assert.ok(e401.includes('密钥值本身'))
  assert.ok(e401.includes('Invalid API key'))
  const e429 = explainChatError(429, { error: { message: 'rate limit reached', code: '1302' } })
  assert.ok(e429.includes('限流'))
  assert.ok(e429.includes('rate limit reached'))
  const e404 = explainChatError(404, '')
  assert.ok(e404.includes('模型不存在'))
  assert.ok(explainChatError(502, {}).includes('暂时不可用'))
  assert.equal(extractAiErrorMessage('{"error":{"message":"bad model"}}'), 'bad model')
  assert.equal(extractAiErrorMessage('<html>502</html>'), '')
})

test('shouldDisableThinking 仅对智谱支持关闭思考的 GLM 模型生效', () => {
  assert.equal(shouldDisableThinking('zhipu', 'glm-4.7-flash'), true)
  assert.equal(shouldDisableThinking('zhipu', 'glm-4.5-air'), true)
  assert.equal(shouldDisableThinking('zhipu', 'glm-5.3-flashx'), true)
  assert.equal(shouldDisableThinking('zhipu', 'glm-4-flash'), false)
  assert.equal(shouldDisableThinking('deepseek', 'glm-4.7-flash'), false)
  assert.equal(shouldDisableThinking('zhipu', 'custom-model'), false)
})

test('explainChatError 区分智谱 1305 通道拥堵与 1113 余额不足', () => {
  const overload = explainChatError(429, { error: { code: '1305', message: '该模型当前访问量过大，请您稍后再试' } })
  assert.ok(overload.includes('访问量过大'))
  assert.ok(overload.includes('1305'))
  assert.ok(overload.includes('不是你的 API Key 或额度问题'))
  assert.ok(overload.includes('GLM-4-Flash'))
  const noBalance = explainChatError(429, { error: { code: '1113', message: '余额不足或无可用资源包' } })
  assert.ok(noBalance.includes('余额不足'))
  assert.ok(noBalance.includes('1113'))
  const plain = explainChatError(429, 'Too Many Requests')
  assert.ok(plain.includes('被限流'))
})

test('congestionFallbackModel 仅对智谱 GLM-4.7-Flash 给出免费备用模型', () => {
  assert.equal(congestionFallbackModel('zhipu', 'glm-4.7-flash'), 'glm-4-flash')
  assert.equal(congestionFallbackModel('zhipu', 'glm-4-flash'), null)
  assert.equal(congestionFallbackModel('zhipu', 'glm-4.7'), null)
  assert.equal(congestionFallbackModel('deepseek', 'glm-4.7-flash'), null)
})
