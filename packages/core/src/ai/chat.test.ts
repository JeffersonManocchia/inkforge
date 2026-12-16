import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chatEndpointFor,
  explainChatError,
  extractAiErrorMessage,
  parseChatCompletion,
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
