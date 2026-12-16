import assert from 'node:assert/strict'
import test from 'node:test'
import { diffChars, diffSideBySide } from './textDiff.js'

test('diffChars 字符级差异', () => {
  assert.deepEqual(diffChars('abc', 'abc'), [{ type: 'same', text: 'abc' }])
  assert.deepEqual(diffChars('', '新'), [{ type: 'ins', text: '新' }])
  assert.deepEqual(diffChars('旧', ''), [{ type: 'del', text: '旧' }])
  const ops = diffChars('他走进了房间', '他缓缓走进了屋子')
  const left = ops.filter((o) => o.type !== 'ins').map((o) => o.text).join('')
  const right = ops.filter((o) => o.type !== 'del').map((o) => o.text).join('')
  assert.equal(left, '他走进了房间')
  assert.equal(right, '他缓缓走进了屋子')
  assert.ok(ops.some((o) => o.type === 'ins' && o.text.includes('缓缓')))
  assert.ok(ops.some((o) => o.type === 'del' && o.text.includes('房间')))
})

test('diffSideBySide 段落对齐 + 行内高亮', () => {
  const a = '第一段不变。\n他走进了房间。\n第三段保留。'
  const b = '第一段不变。\n他缓缓走进了屋子。\n第三段保留。'
  const d = diffSideBySide(a, b)
  assert.equal(d.changed, true)
  assert.equal(d.left.map((s) => s.text).join(''), a)
  assert.equal(d.right.map((s) => s.text).join(''), b)
  assert.equal(d.stats.removed, 2) // 房间→屋子：删 2 字
  assert.ok(d.stats.added >= 2)
  assert.ok(d.left.some((s) => s.type === 'del'))
  assert.ok(d.right.some((s) => s.type === 'ins'))
  // 完全一致
  const same = diffSideBySide(a, a)
  assert.equal(same.changed, false)
  assert.equal(same.stats.added, 0)
  assert.equal(same.stats.removed, 0)
})

test('diffSideBySide 段落增删保持左右行对齐', () => {
  const a = '甲\n乙\n丙'
  const b = '甲\n新增段\n乙\n丙'
  const d = diffSideBySide(a, b)
  assert.equal(d.changed, true)
  assert.equal(d.left.map((s) => s.text).join(''), a)
  assert.equal(d.right.map((s) => s.text).join(''), b)
  assert.equal(d.right.filter((s) => s.type === 'ins').map((s) => s.text).join(''), '新增段')
  const d2 = diffSideBySide(a, '甲\n丙')
  assert.equal(d2.left.map((s) => s.text).join(''), a)
  assert.equal(d2.right.map((s) => s.text).join(''), '甲\n丙')
  assert.equal(d2.left.filter((s) => s.type === 'del').map((s) => s.text).join(''), '乙')
})
