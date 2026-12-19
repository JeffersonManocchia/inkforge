#!/usr/bin/env node
/**
 * 离线回放实测 · L0 本地词库补全探针（不调用任何模型，纯本地统计）
 *
 * 目的：验证「优先做短词组 / 本地词库」这一层的上限：只使用光标之前已写的正文（严格无泄漏）
 * 统计高频 2–5 字中文词组作为词库，模拟打字过程中「已输入后缀 → 自动补全下一字 / 补全 2–5 字短语」，
 * 统计对真实后文 30 字中每个位置的覆盖率。
 *
 * 用法：node scripts/ghost-inline-eval/lexicon.mjs --summary out/summary-full1-xxx.json --draft apps/desktop/drafts/autosave.json
 * （切点位置取自 summary 的 cuts；如无 summary 可 --cuts 1494,1609,... 并只扫单章）
 */
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..', '..')

function parseArgs(argv) {
  const out = {
    draft: path.join(REPO_ROOT, 'apps', 'desktop', 'drafts', 'autosave.json'),
    summary: '',
    minCount: 2,
    maxN: 5,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--draft') out.draft = argv[++i]
    else if (a === '--summary') out.summary = argv[++i]
    else if (a === '--min-count') out.minCount = Number(argv[++i])
    else if (a === '--max-n') out.maxN = Number(argv[++i])
    else throw new Error(`未知参数：${a}`)
  }
  if (!out.summary) throw new Error('需提供 --summary <summary-*.json>')
  return out
}

const CJK = /^[\u4e00-\u9fff]+$/

function extractChapters(draft) {
  const kept = []
  for (const book of draft.books || []) {
    for (const vol of book.volumes || []) {
      for (const ch of vol.chapters || []) {
        const title = String(ch.title || '').trim()
        const content = String(ch.content || '').replace(/\r\n?/g, '\n').trim()
        if (!content || content.length < 900) continue
        if (/AI续写|润色前原稿/.test(title)) continue
        const head = content.replace(/\s+/g, '').slice(0, 120)
        if (kept.some((k) => k.content.replace(/\s+/g, '').includes(head.slice(0, 60)))) continue
        kept.push({ bookTitle: book.title || '', chapterTitle: title, content })
      }
    }
  }
  return kept
}

function buildLexicon(priorText, minCount, maxN) {
  const cc = priorText.replace(/[^\u4e00-\u9fff]/g, '|')
  const counts = new Map()
  for (let n = 2; n <= maxN; n++) {
    for (let i = 0; i + n <= cc.length; i++) {
      const g = cc.slice(i, i + n)
      if (g.includes('|')) continue
      counts.set(g, (counts.get(g) || 0) + 1)
    }
  }
  return [...counts.entries()].filter(([, c]) => c >= minCount).map(([g]) => g)
}

function probe(priorText, actual, lexicon, minCount) {
  // 用后缀索引加速：key 为词组前 1–3 字
  const byPrefix = new Map()
  for (const w of lexicon) {
    for (let k = 1; k <= Math.min(3, w.length - 1); k++) {
      const key = w.slice(0, k)
      let arr = byPrefix.get(key)
      if (!arr) byPrefix.set(key, (arr = []))
      arr.push(w)
    }
  }
  const positions = []
  for (let i = 0; i < actual.length; i++) {
    const ch = actual[i]
    if (!/[\u4e00-\u9fff]/.test(ch)) {
      positions.push({ i, hit: false, why: 'non-cjk' })
      continue
    }
    let hit = null
    for (let k = 3; k >= 1 && !hit; k--) {
      if (i - k < 0) continue
      const suffix = actual.slice(i - k, i)
      if (!CJK.test(suffix)) continue
      const cands = byPrefix.get(suffix) || []
      for (const w of cands) {
        if (w.length > k && w[k] === ch) {
          hit = { phrase: w, k }
          break
        }
      }
    }
    positions.push({ i, hit: !!hit, phrase: hit?.phrase || '', k: hit?.k || 0 })
  }
  const cjkPositions = positions.filter((p) => p.why !== 'non-cjk')
  const hits = cjkPositions.filter((p) => p.hit)
  const first10 = positions.filter((p) => p.i < 10 && p.why !== 'non-cjk')
  const first10Hits = first10.filter((p) => p.hit)
  return {
    positions: positions.length,
    cjkPositions: cjkPositions.length,
    coveragePct: cjkPositions.length ? (hits.length / cjkPositions.length) * 100 : 0,
    first10CoveragePct: first10.length ? (first10Hits.length / first10.length) * 100 : 0,
    maxPhraseLen: hits.reduce((m, p) => Math.max(m, p.phrase.length), 0),
    samples: hits.slice(0, 6).map((p) => ({ at: p.i, phrase: p.phrase })),
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const draft = JSON.parse(await fsp.readFile(args.draft, 'utf8'))
  const summary = JSON.parse(await fsp.readFile(args.summary, 'utf8'))
  const chapters = extractChapters(draft)
  const rows = []
  for (const c of summary.cuts || []) {
    const ch = chapters.find((x) => x.chapterTitle === c.chapterTitle)
    if (!ch) continue
    const content = ch.content
    const actual = content.slice(c.cut).replace(/\s+/g, '').slice(0, 30)
    const prior = content.slice(0, c.cut)
    const lexicon = buildLexicon(prior, args.minCount, args.maxN)
    const r = probe(prior, actual, lexicon, args.minCount)
    rows.push({ id: c.id, chapterTitle: c.chapterTitle, cut: c.cut, lexiconSize: lexicon.length, ...r })
    delete r.positions
  }
  const agg = {
    n: rows.length,
    avgCoveragePct: rows.reduce((a, r) => a + r.coveragePct, 0) / Math.max(1, rows.length),
    avgFirst10CoveragePct: rows.reduce((a, r) => a + r.first10CoveragePct, 0) / Math.max(1, rows.length),
    maxPhraseLen: rows.reduce((m, r) => Math.max(m, r.maxPhraseLen), 0),
    rows,
  }
  const outPath = path.join(
    __dirname,
    'out',
    `lexicon-${path.basename(args.summary, '.json')}.json`,
  )
  await fsp.writeFile(outPath, JSON.stringify(agg, null, 2), 'utf8')
  console.log(`L0 本地词库探针（minCount=${args.minCount}, 2–${args.maxN} 字词组）`)
  console.log('切点 | 章节 | 词库规模 | 后30字CJK位置数 | 命中覆盖率% | 前10字覆盖率% | 最长词组')
  for (const r of rows) {
    console.log(
      `${r.id} | ${r.chapterTitle} | ${r.lexiconSize} | ${r.cjkPositions} | ${r.coveragePct.toFixed(1)} | ${r.first10CoveragePct.toFixed(1)} | ${r.maxPhraseLen}`,
    )
  }
  console.log(`\n平均覆盖率 ${agg.avgCoveragePct.toFixed(1)}%（前10字 ${agg.avgFirst10CoveragePct.toFixed(1)}%）；最长词组 ${agg.maxPhraseLen} 字`)
  console.log(`明细：${outPath}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
