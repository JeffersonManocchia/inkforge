/**
 * 文本差异（用于 AI 润色对照：左侧原文标出被删改处，右侧润色稿标出新增/改写处）。
 * 先按行对齐，再对同一位置被改写的行做字级差异；纯函数，无 DOM 依赖。
 */

export interface DiffSegment {
  type: 'same' | 'ins' | 'del'
  text: string
}

export interface DiffStats {
  added: number
  removed: number
}

export interface SideBySideDiff {
  left: DiffSegment[]
  right: DiffSegment[]
  stats: DiffStats
  changed: boolean
}

function pushSeg(out: DiffSegment[], type: DiffSegment['type'], text: string) {
  if (!text) return
  const last = out[out.length - 1]
  if (last && last.type === type) last.text += text
  else out.push({ type, text })
}

function compactSegments(segs: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = []
  for (const s of segs) pushSeg(out, s.type, s.text)
  return out
}

/**
 * 字符级差异：返回 same/del/ins 片段（del 为原文有而新文无，ins 反之）。
 * 文本相同部分很大时先裁掉公共前后缀；中间 DP 规模过大时退化为整段替换。
 */
export function diffChars(a: string, b: string): DiffSegment[] {
  const A = a || ''
  const B = b || ''
  if (A === B) return A ? [{ type: 'same', text: A }] : []
  if (!A) return [{ type: 'ins', text: B }]
  if (!B) return [{ type: 'del', text: A }]

  let prefix = 0
  const maxPrefix = Math.min(A.length, B.length)
  while (prefix < maxPrefix && A.charCodeAt(prefix) === B.charCodeAt(prefix)) prefix++
  let suffix = 0
  const maxSuffix = Math.min(A.length, B.length) - prefix
  while (
    suffix < maxSuffix &&
    A.charCodeAt(A.length - 1 - suffix) === B.charCodeAt(B.length - 1 - suffix)
  ) {
    suffix++
  }
  const aMid = A.slice(prefix, A.length - suffix)
  const bMid = B.slice(prefix, B.length - suffix)
  const out: DiffSegment[] = []
  if (prefix) pushSeg(out, 'same', A.slice(0, prefix))
  if (!aMid) {
    pushSeg(out, 'ins', bMid)
  } else if (!bMid) {
    pushSeg(out, 'del', aMid)
  } else if (aMid.length * bMid.length > 400_000) {
    // 差异区太大：不做逐字比对，避免界面卡顿
    pushSeg(out, 'del', aMid)
    pushSeg(out, 'ins', bMid)
  } else {
    const n = aMid.length
    const m = bMid.length
    const w = m + 1
    const dp = new Uint32Array((n + 1) * (m + 1))
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] =
          aMid.charCodeAt(i) === bMid.charCodeAt(j)
            ? dp[(i + 1) * w + j + 1] + 1
            : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (aMid.charCodeAt(i) === bMid.charCodeAt(j)) {
        pushSeg(out, 'same', aMid[i])
        i++
        j++
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        pushSeg(out, 'del', aMid[i])
        i++
      } else {
        pushSeg(out, 'ins', bMid[j])
        j++
      }
    }
    while (i < n) pushSeg(out, 'del', aMid[i++])
    while (j < m) pushSeg(out, 'ins', bMid[j++])
  }
  if (suffix) pushSeg(out, 'same', A.slice(A.length - suffix))
  return compactSegments(out)
}

interface LineOp {
  type: 'same' | 'del' | 'ins'
  a?: string
  b?: string
}

function diffLineOps(a: string[], b: string[]): LineOp[] {
  const n = a.length
  const m = b.length
  if (n * m > 1_000_000) {
    // 行数过多：只裁公共前后缀，中间整块标为删除+新增
    const ops: LineOp[] = []
    let p = 0
    while (p < n && p < m && a[p] === b[p]) {
      ops.push({ type: 'same', a: a[p], b: b[p] })
      p++
    }
    let s = 0
    while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) s++
    for (let i = p; i < n - s; i++) ops.push({ type: 'del', a: a[i] })
    for (let j = p; j < m - s; j++) ops.push({ type: 'ins', b: b[j] })
    for (let k = n - s; k < n; k++) ops.push({ type: 'same', a: a[k], b: b[k - n + m] })
    return ops
  }
  const w = m + 1
  const dp = new Uint32Array((n + 1) * (m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] =
        a[i] === b[j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
    }
  }
  const ops: LineOp[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', a: a[i], b: b[j] })
      i++
      j++
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      ops.push({ type: 'del', a: a[i++] })
    } else {
      ops.push({ type: 'ins', b: b[j++] })
    }
  }
  while (i < n) ops.push({ type: 'del', a: a[i++] })
  while (j < m) ops.push({ type: 'ins', b: b[j++] })
  return ops
}

function countChars(segs: DiffSegment[], type: 'ins' | 'del'): number {
  let n = 0
  for (const s of segs) {
    if (s.type !== type) continue
    for (const ch of s.text) if (ch !== '\n' && ch !== '\r') n++
  }
  return n
}

/** 生成左右对照的分段（保留换行）；left 中 del 高亮，right 中 ins 高亮。 */
export function diffSideBySide(original: string, revised: string): SideBySideDiff {
  const a = (original || '').replace(/\r\n/g, '\n')
  const b = (revised || '').replace(/\r\n/g, '\n')
  const ops = diffLineOps(a.split('\n'), b.split('\n'))
  const leftLines: DiffSegment[][] = []
  const rightLines: DiffSegment[][] = []

  let idx = 0
  while (idx < ops.length) {
    if (ops[idx].type === 'same') {
      const line = ops[idx].a ?? ''
      leftLines.push([{ type: 'same', text: line }])
      rightLines.push([{ type: 'same', text: line }])
      idx++
      continue
    }
    // 收集连续的变化块
    const dels: string[] = []
    const ins: string[] = []
    while (idx < ops.length && ops[idx].type !== 'same') {
      if (ops[idx].type === 'del') dels.push(ops[idx].a ?? '')
      else ins.push(ops[idx].b ?? '')
      idx++
    }
    const pairs = Math.min(dels.length, ins.length)
    for (let k = 0; k < pairs; k++) {
      const segs = diffChars(dels[k], ins[k])
      const l: DiffSegment[] = []
      const r: DiffSegment[] = []
      for (const s of segs) {
        if (s.type === 'same') {
          l.push({ type: 'same', text: s.text })
          r.push({ type: 'same', text: s.text })
        } else if (s.type === 'del') l.push({ type: 'del', text: s.text })
        else r.push({ type: 'ins', text: s.text })
      }
      leftLines.push(l.length ? l : [{ type: 'same', text: '' }])
      rightLines.push(r.length ? r : [{ type: 'same', text: '' }])
    }
    // 仅新增/仅删除的行：只出现在对应一侧（左右文本各自保持完整原文/润色稿）
    for (let k = pairs; k < dels.length; k++) leftLines.push([{ type: 'del', text: dels[k] }])
    for (let k = pairs; k < ins.length; k++) rightLines.push([{ type: 'ins', text: ins[k] }])
  }

  const joinLines = (lines: DiffSegment[][]): DiffSegment[] => {
    const out: DiffSegment[] = []
    lines.forEach((segs, i) => {
      if (i > 0) pushSeg(out, 'same', '\n')
      for (const s of segs) pushSeg(out, s.type, s.text)
    })
    return out
  }
  const left = joinLines(leftLines)
  const right = joinLines(rightLines)
  const added = countChars(right, 'ins')
  const removed = countChars(left, 'del')
  return { left, right, stats: { added, removed }, changed: added > 0 || removed > 0 }
}
