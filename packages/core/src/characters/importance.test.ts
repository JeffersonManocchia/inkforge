import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHARACTER_IMPORTANCES,
  importanceLevel,
  importanceRadius,
  sortCharactersByImportance,
} from './importance.js'

test('角色重要性：档位完整并可按权重排序', () => {
  for (const k of ['男一', '女一', '男二', '女二', '配角', '重要配角']) {
    assert.ok(CHARACTER_IMPORTANCES.includes(k as (typeof CHARACTER_IMPORTANCES)[number]))
  }
  const list = [
    { name: '龙套甲', importance: '龙套' as const },
    { name: '未设' },
    { name: '男一甲', importance: '男一' as const },
    { name: '配角甲', importance: '配角' as const },
    { name: '女一甲', importance: '女一' as const },
  ]
  const sorted = sortCharactersByImportance(list).map((x) => x.name)
  assert.deepEqual(sorted, ['男一甲', '女一甲', '配角甲', '龙套甲', '未设'])
})

test('角色重要性：节点半径与级别随档位变化', () => {
  assert.ok(importanceRadius('男一') > importanceRadius('配角'))
  assert.ok(importanceRadius('配角') > importanceRadius('龙套'))
  assert.equal(importanceRadius(undefined), importanceRadius(''))
  assert.equal(importanceLevel('男一'), 'lead')
  assert.equal(importanceLevel('重要配角'), 'support')
  assert.equal(importanceLevel('龙套'), 'minor')
  assert.equal(importanceLevel(undefined), 'none')
})
