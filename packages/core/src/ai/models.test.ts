import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeModelIds, modelsEndpointFor, parseModelList } from './models.js'

test('modelsEndpointFor 保留 Base URL 路径前缀并拼 /models', () => {
  assert.equal(modelsEndpointFor('https://api.deepseek.com'), 'https://api.deepseek.com/models')
  assert.equal(modelsEndpointFor('https://api.deepseek.com/'), 'https://api.deepseek.com/models')
  assert.equal(modelsEndpointFor('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/models')
  assert.equal(modelsEndpointFor('https://api.siliconflow.cn/v1/'), 'https://api.siliconflow.cn/v1/models')
  assert.equal(
    modelsEndpointFor('https://api.hunyuan.cloud.tencent.com/v1'),
    'https://api.hunyuan.cloud.tencent.com/v1/models'
  )
  assert.equal(modelsEndpointFor('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434/v1/models')
  // 带查询串时忽略查询串
  assert.equal(modelsEndpointFor('https://relay.example/v1?x=1'), 'https://relay.example/v1/models')
  assert.equal(modelsEndpointFor(''), null)
  assert.equal(modelsEndpointFor('not-a-url'), null)
  assert.equal(modelsEndpointFor('ftp://example.com/v1'), null)
})

test('parseModelList 解析 OpenAI 兼容 data[].id、Ollama models[].name 与字符串数组', () => {
  assert.deepEqual(
    parseModelList({ object: 'list', data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] }),
    ['deepseek-flash', 'deepseek-v4-pro']
  )
  assert.deepEqual(
    parseModelList({ models: [{ name: 'qwen3:8b' }, { model: 'qwen3:4b' }, 'llama3' ] }),
    ['qwen3:8b', 'qwen3:4b', 'llama3']
  )
  assert.deepEqual(parseModelList([' a ', 'a', '', 'b', 123, { id: 'c' }]), ['a', 'b', 'c'])
  assert.deepEqual(parseModelList({ data: [] }), [])
  // 超长模型名被丢弃
  assert.deepEqual(parseModelList({ data: [{ id: 'x'.repeat(201) }, { id: 'ok' }] }), ['ok'])
  assert.throws(() => parseModelList({ error: 'nope' }), /缺少 data 或 models/)
  assert.throws(() => parseModelList(null), /格式异常/)
})

test('mergeModelIds 保序去重并过滤非字符串/空白/超长', () => {
  assert.deepEqual(mergeModelIds(['a', 'b'], ['b', 'c', '  c  ', '', 'x'.repeat(201)], undefined, [1, 'd']), [
    'a',
    'b',
    'c',
    'd',
  ])
  assert.deepEqual(mergeModelIds(), [])
})
