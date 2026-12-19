#!/usr/bin/env node
/**
 * 内联幽灵文字 · B 轮评测汇总（免费模型重复采样 + 20 切点扩展集 + LLM 盲评）
 *
 * 读取 scripts/ghost-inline-eval/out/ 下的 full-*.json 与 judge-*.json：
 *  - 12 切点集：glm-4-flash 三轮（full1 / br2 / br3）→ 每切点每组 3 个样本
 *  - 20 切点集：glm-4-flash 一轮（b10）
 *  - LLM 盲评：对应判分文件（judge-full1 / judge-br2 / judge-br3 / judge-b10）
 *
 * 输出：
 *  - 控制台 Markdown 摘要；out/analyze-<tag>-<stamp>.md 与 .json
 *  - 配对差（实验组 − baseline）的 95% bootstrap CI（按切点重采样）与符号翻转置换检验 p 值
 *  - 重复性：同一（切点, 组）三轮输出完全相同的比例
 *
 * 用法：node scripts/ghost-inline-eval/analyze.mjs [--tag b] [--no-write]
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(__dirname, 'out')
const GROUPS = ['baseline', 'memory', 'style', 'all']

function parseArgs(argv) {
  const out = { tag: 'b', write: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--tag') out.tag = argv[++i]
    else if (a === '--no-write') out.write = false
    else throw new Error(`未知参数：${a}`)
  }
  return out
}

function listOut() {
  try {
    return fs.readdirSync(OUT).sort()
  } catch {
    return []
  }
}
const FILES = listOut()
const latest = (re) => {
  const hit = FILES.filter((f) => re.test(f))
  return hit.length ? path.join(OUT, hit[hit.length - 1]) : ''
}
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const sd = (a) => {
  if (a.length < 2) return 0
  const m = mean(a)
  return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - 1))
}
const pct = (n, d) => (d ? (n / d) * 100 : 0)
const percentile = (nums, p) => {
  if (!nums.length) return 0
  const arr = [...nums].sort((a, b) => a - b)
  return arr[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * p)))]
}
function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}
function bootstrapCI(values, B = 4000, seed = 20261219) {
  if (!values.length) return [0, 0]
  const rand = rng(seed)
  const means = []
  for (let b = 0; b < B; b++) {
    let s = 0
    for (let i = 0; i < values.length; i++) s += values[Math.floor(rand() * values.length)]
    means.push(s / values.length)
  }
  means.sort((a, b) => a - b)
  return [percentile(means, 0.025), percentile(means, 0.975)]
}
function signFlipP(values, B = 10000, seed = 20261219) {
  if (!values.length) return 1
  const observed = Math.abs(mean(values))
  if (observed < 1e-12) return 1
  const rand = rng(seed)
  let ge = 0
  for (let b = 0; b < B; b++) {
    let s = 0
    for (let i = 0; i < values.length; i++) s += rand() < 0.5 ? -values[i] : values[i]
    if (Math.abs(s / values.length) >= observed - 1e-12) ge++
  }
  return (ge + 1) / (B + 1)
}

function predSummary(rows) {
  const valid = rows.filter((r) => !r.error)
  const ok = valid.filter((r) => !r.empty)
  const lat = ok.map((r) => r.latencyMs || 0)
  const usage = rows.reduce((a, r) => ({ prompt: a.prompt + (r.usage?.prompt || 0), completion: a.completion + (r.usage?.completion || 0) }), { prompt: 0, completion: 0 })
  return {
    n: rows.length,
    valid: valid.length,
    errors: rows.length - valid.length,
    empties: valid.length - ok.length,
    hit4Pct: pct(valid.filter((r) => r.hit4).length, valid.length),
    hit8Pct: pct(valid.filter((r) => r.hit8).length, valid.length),
    hit10Pct: pct(valid.filter((r) => r.hit10).length, valid.length),
    avgLcp: mean(valid.map((r) => r.lcp || 0)),
    diceMean: mean(valid.map((r) => r.dice || 0)),
    avgLen: mean(valid.map((r) => r.predLen || 0)),
    latencyP50: percentile(lat, 0.5),
    exactSamePct: null,
    uniquePredAvg: null,
    usage,
  }
}

function loadRuns() {
  const base = latest(/^full-full1-\d+-\d+\.json$/)
  const r2 = latest(/^full-br2-\d+-\d+\.json$/)
  const r3 = latest(/^full-br3-\d+-\d+\.json$/)
  const big = latest(/^full-b10-\d+-\d+\.json$/)
  const runs12 = [base, r2, r3].filter(Boolean).map((p) => ({ path: p, name: path.basename(p), data: readJson(p) }))
  const runBig = big ? { path: big, name: path.basename(big), data: readJson(big) } : null
  return { runs12, runBig }
}

function analyzeSet(runs, label) {
  const first = runs[0].data
  const groups = first.config.groups || GROUPS
  const cutIds = first.cuts.map((c) => c.id)
  // 每个轮次每组的 pred 行
  const perRun = runs.map((r) => {
    const out = {}
    for (const g of groups) {
      out[g] = cutIds.map((cid) => r.data.predictions[`${cid}|${g}`]).filter(Boolean)
    }
    return { name: r.name, data: r.data, byGroup: out }
  })
  // 验证切点一致
  const sameCuts = runs.every((r) => {
    const cuts = r.data.cuts
    return cuts.length === first.cuts.length && cuts.every((c, i) => c.cut === first.cuts[i].cut && c.chapterTitle === first.cuts[i].chapterTitle)
  })

  const summaryByRun = {}
  for (const pr of perRun) {
    summaryByRun[pr.name] = {}
    for (const g of groups) summaryByRun[pr.name][g] = predSummary(pr.byGroup[g])
  }

  // 合并所有轮次：整体与按切点均值
  const pooled = {}
  const perCut = {} // perCut[g][cutId] = { lcp:[], dice:[], len:[], hit4:[], hit8:[] }
  for (const g of groups) {
    const all = perRun.flatMap((pr) => pr.byGroup[g])
    pooled[g] = predSummary(all)
    perCut[g] = {}
    for (const cid of cutIds) {
      const rows = perRun.map((pr) => pr.data.predictions[`${cid}|${g}`]).filter(Boolean)
      perCut[g][cid] = {
        lcp: rows.map((r) => (r.error ? null : r.lcp || 0)).filter((v) => v !== null),
        dice: rows.map((r) => (r.error ? null : r.dice || 0)).filter((v) => v !== null),
        len: rows.map((r) => (r.error ? null : r.predLen || 0)).filter((v) => v !== null),
        hit4: rows.map((r) => (r.error ? null : !!r.hit4)).filter((v) => v !== null),
        texts: rows.map((r) => (r.error ? null : String(r.pred || '').trim())).filter((v) => v !== null),
        lat: rows.map((r) => r.latencyMs || 0),
      }
    }
  }
  // 重复性
  const repeat = {}
  for (const g of groups) {
    let same = 0
    let total = 0
    let uniqSum = 0
    let sameLen = 0
    for (const cid of cutIds) {
      const texts = perCut[g][cid].texts
      if (texts.length < 2) continue
      total++
      const uniq = new Set(texts)
      uniqSum += uniq.size
      if (uniq.size === 1) same++
      if (new Set(texts.map((t) => t.length)).size === 1) sameLen++
    }
    repeat[g] = {
      groups: total,
      exactSamePct: pct(same, total),
      avgUniquePreds: total ? uniqSum / total : 0,
    }
    pooled[g].exactSamePct = repeat[g].exactSamePct
    pooled[g].uniquePredAvg = repeat[g].avgUniquePreds
  }

  // 配对差（实验组 − baseline）：以切点为单位的均值
  const diffs = {}
  for (const g of groups.filter((x) => x !== 'baseline')) {
    const dlcp = []
    const ddice = []
    const dlen = []
    const dhit4 = []
    for (const cid of cutIds) {
      const a = perCut[g][cid]
      const b = perCut.baseline[cid]
      if (!a.lcp.length || !b.lcp.length) continue
      dlcp.push(mean(a.lcp) - mean(b.lcp))
      ddice.push(mean(a.dice) - mean(b.dice))
      dlen.push(mean(a.len) - mean(b.len))
      dhit4.push(mean(a.hit4.map((x) => (x ? 1 : 0))) - mean(b.hit4.map((x) => (x ? 1 : 0))))
    }
    const mk = (v) => ({ mean: mean(v), ci95: bootstrapCI(v), p: signFlipP(v), n: v.length })
    diffs[g] = { avgLcp: mk(dlcp), dice: mk(ddice), avgLen: mk(dlen), hit4Pct: mk(dhit4.map((x) => x * 100)) }
  }

  // 汇总（每切点均值 ± 切点 SD）
  const cutMeans = {}
  for (const g of groups) {
    const pick = (k) =>
      cutIds
        .map((cid) => {
          const arr = perCut[g][cid][k]
          return arr.length ? mean(arr) : null
        })
        .filter((v) => v !== null)
    const lcps = pick('lcp')
    const dices = pick('dice')
    const lens = pick('len')
    const hit4s = pick('hit4').map((x) => (x ? 1 : 0))
    cutMeans[g] = {
      nCuts: lcps.length,
      avgLcp: mean(lcps),
      avgLcpSD: sd(lcps),
      diceMean: mean(dices),
      diceSD: sd(dices),
      hit4Pct: pct(hit4s.filter((x) => x === 1).length, hit4s.length),
      avgLen: mean(lens),
      avgLenSD: sd(lens),
    }
  }

  return { label, sameCuts, runs: runs.map((r) => r.name), groups, cutIds, summaryByRun, pooled, cutMeans, repeat, diffs }
}

function loadJudges() {
  const specs = [
    { key: '12切点·第1轮', re: /^judge-judge-full1-\d+\.json$/ },
    { key: '12切点·第2轮', re: /^judge-judge-br2-\d+\.json$/ },
    { key: '12切点·第3轮', re: /^judge-judge-br3-\d+\.json$/ },
    { key: '20切点扩展集', re: /^judge-judge-b10-\d+\.json$/ },
  ]
  const out = []
  for (const s of specs) {
    const p = latest(s.re)
    if (p) out.push({ key: s.key, path: path.basename(p), data: readJson(p) })
  }
  return out
}

function summarizeJudge(j) {
  const groups = ['baseline', 'memory', 'style', 'all']
  const results = j.results || []
  const paired = new Set(j.pairedCuts || [...new Set(results.map((r) => r.cutId))])
  const rows = results.filter((r) => paired.has(r.cutId))
  const out = {}
  for (const g of groups) {
    const gr = rows.filter((r) => r.group === g)
    const avg = (k) => mean(gr.map((r) => r[k]).filter((v) => typeof v === 'number'))
    out[g] = {
      n: gr.length,
      coherence: avg('coherence'),
      styleFit: avg('styleFit'),
      consistency: avg('consistency'),
      accept: avg('accept'),
      acceptGe4Pct: pct(gr.filter((r) => r.accept >= 4).length, gr.length),
      overall: (avg('coherence') + avg('styleFit') + avg('consistency') + avg('accept')) / 4,
    }
  }
  return { pairedCuts: [...paired], summary: out, results: rows }
}

function analyzeJudges(judges) {
  const perSet = judges.map((j) => {
    const s = summarizeJudge(j.data)
    // 配对差（accept / overall），单位：切点
    const cuts = [...new Set(s.results.map((r) => r.cutId))]
    const cutMean = (g, k) => {
      const vals = cuts.map((cid) => {
        const r = s.results.find((x) => x.cutId === cid && x.group === g)
        return r && typeof r[k] === 'number' ? r[k] : null
      }).filter((v) => v !== null)
      return mean(vals)
    }
    const diffs = {}
    for (const g of ['memory', 'style', 'all']) {
      const da = []
      const doverall = []
      for (const cid of cuts) {
        const gb = s.results.find((x) => x.cutId === cid && x.group === g)
        const bb = s.results.find((x) => x.cutId === cid && x.group === 'baseline')
        if (!gb || !bb) continue
        da.push((gb.accept || 0) - (bb.accept || 0))
        doverall.push(((gb.coherence + gb.styleFit + gb.consistency + gb.accept) / 4) - ((bb.coherence + bb.styleFit + bb.consistency + bb.accept) / 4))
      }
      const mk = (v) => ({ mean: mean(v), ci95: bootstrapCI(v), p: signFlipP(v), n: v.length })
      diffs[g] = { accept: mk(da), overall: mk(doverall) }
    }
    return { key: j.key, file: j.path, pairedCuts: s.pairedCuts.length, summary: s.summary, diffs }
  })

  // 合并 12 切点三轮（judge-full1 / br2 / br3）：按切点×轮的所有评分行汇总，同时按切点先平均再平均
  const three = perSet.filter((x) => x.key.startsWith('12切点'))
  let pooled = null
  if (three.length) {
    const allResults = []
    for (const j of judges.filter((jj) => jj.key.startsWith('12切点'))) allResults.push(...(j.data.results || []))
    const groups = ['baseline', 'memory', 'style', 'all']
    pooled = {}
    for (const g of groups) {
      const gr = allResults.filter((r) => r.group === g)
      const avg = (k) => mean(gr.map((r) => r[k]).filter((v) => typeof v === 'number'))
      pooled[g] = {
        n: gr.length,
        coherence: avg('coherence'),
        styleFit: avg('styleFit'),
        consistency: avg('consistency'),
        accept: avg('accept'),
        acceptGe4Pct: pct(gr.filter((r) => r.accept >= 4).length, gr.length),
        overall: (avg('coherence') + avg('styleFit') + avg('consistency') + avg('accept')) / 4,
      }
    }
  }
  return { perSet, pooled }
}

function fmt(x, d = 2) {
  return Number.isFinite(x) ? x.toFixed(d) : '-'
}

function renderMarkdown(fullSets, judgeSets, judges) {
  const L = []
  L.push('# B 轮评测汇总（自动统计）')
  L.push('')
  L.push(`生成时间：${new Date().toISOString()}`)
  L.push('')
  for (const s of fullSets) {
    if (!s) continue
    L.push(`## ${s.label}`)
    L.push('')
    if (!s.sameCuts) L.push('> ⚠️ 各轮次切点不完全一致，请核对。')
    L.push(`- 轮次：${s.runs.join('、')}`)
    L.push(`- 切点数：${s.cutIds.length}`)
    L.push('')
    L.push('| 组别 | 有效条数 | hit4% | hit8% | hit10% | 平均LCP | 切点LCP均值±SD | Dice | 均长(字) | 抽取重复率% | 平均不同候选/切点 |')
    L.push('|---|---|---|---|---|---|---|---|---|---|---|')
    for (const g of s.groups) {
      const p = s.pooled[g]
      const c = s.cutMeans[g]
      L.push(`| ${g} | ${p.valid}/${p.n} | ${fmt(p.hit4Pct, 1)} | ${fmt(p.hit8Pct, 1)} | ${fmt(p.hit10Pct, 1)} | ${fmt(p.avgLcp)} | ${fmt(c.avgLcp)}±${fmt(c.avgLcpSD)} | ${fmt(p.diceMean, 3)} | ${fmt(p.avgLen, 1)} | ${fmt(s.repeat[g].exactSamePct, 1)} | ${fmt(s.repeat[g].avgUniquePreds, 2)} |`)
    }
    L.push('')
    L.push('配对差（同切点、跨轮取均值后，实验组 − baseline；95% bootstrap CI；符号翻转置换检验 p）：')
    L.push('')
    L.push('| 对比 | 指标 | 差值均值 | 95% CI | 置换 p | 切点数 |')
    L.push('|---|---|---|---|---|---|')
    for (const g of Object.keys(s.diffs)) {
      for (const k of ['avgLcp', 'dice', 'hit4Pct', 'avgLen']) {
        const d = s.diffs[g][k]
        L.push(`| ${g} − baseline | ${k} | ${fmt(d.mean, k === 'avgLcp' || k === 'dice' ? 2 : 1)} | [${fmt(d.ci95[0], 2)}, ${fmt(d.ci95[1], 2)}] | ${fmt(d.p, 3)} | ${d.n} |`)
      }
    }
    L.push('')
  }
  if (judgeSets && judgeSets.perSet?.length) {
    L.push('## LLM 盲评（glm-4-flash 裁判，1–5 分）')
    L.push('')
    for (const js of judgeSets.perSet) {
      L.push(`### ${js.key}（${js.file}，完整配对切点 ${js.pairedCuts} 个）`)
      L.push('')
      L.push('| 组别 | N | 衔接 | 文风 | 设定一致 | 可采纳 | ≥4分占比% | 总均分 |')
      L.push('|---|---|---|---|---|---|---|---|')
      for (const g of ['baseline', 'memory', 'style', 'all']) {
        const v = js.summary[g]
        L.push(`| ${g} | ${v.n} | ${fmt(v.coherence)} | ${fmt(v.styleFit)} | ${fmt(v.consistency)} | ${fmt(v.accept)} | ${fmt(v.acceptGe4Pct, 1)} | ${fmt(v.overall)} |`)
      }
      L.push('')
      L.push('| 对比 | 指标 | 差值均值 | 95% CI | 置换 p | 切点数 |')
      L.push('|---|---|---|---|---|---|')
      for (const g of Object.keys(js.diffs)) {
        for (const k of ['accept', 'overall']) {
          const d = js.diffs[g][k]
          L.push(`| ${g} − baseline | ${k} | ${fmt(d.mean)} | [${fmt(d.ci95[0])}, ${fmt(d.ci95[1])}] | ${fmt(d.p, 3)} | ${d.n} |`)
        }
      }
      L.push('')
    }
    if (judgeSets.pooled) {
      L.push('### 12 切点 × 三轮合并（全部评分行按组汇总）')
      L.push('')
      L.push('| 组别 | N | 衔接 | 文风 | 设定一致 | 可采纳 | ≥4分占比% | 总均分 |')
      L.push('|---|---|---|---|---|---|---|---|')
      for (const g of ['baseline', 'memory', 'style', 'all']) {
        const v = judgeSets.pooled[g]
        L.push(`| ${g} | ${v.n} | ${fmt(v.coherence)} | ${fmt(v.styleFit)} | ${fmt(v.consistency)} | ${fmt(v.accept)} | ${fmt(v.acceptGe4Pct, 1)} | ${fmt(v.overall)} |`)
      }
      L.push('')
    }
  } else {
    L.push('## LLM 盲评')
    L.push('')
    L.push('（未找到 judge-*.json，跳过）')
    L.push('')
  }
  L.push('> 说明：N 小（切点数 12–20），所有 p 值与 CI 仅作方向性参考；免费档 glm-4-flash 的重复采样存在相关性与模型自偏好限制。')
  L.push('')
  return L.join('\n')
}

const args = parseArgs(process.argv.slice(2))
const { runs12, runBig } = loadRuns()
if (!runs12.length) {
  console.error('未找到 full-full1-*.json 结果')
  process.exit(1)
}
const set12 = analyzeSet(runs12, runs12.length > 1 ? `12 切点 · glm-4-flash · ${runs12.length} 轮重复采样` : '12 切点 · glm-4-flash（仅 1 轮）')
const setBig = runBig ? analyzeSet([runBig], '20 切点扩展集 · glm-4-flash · 1 轮') : null
const judges = loadJudges()
const judgeSets = judges.length ? analyzeJudges(judges) : { perSet: [], pooled: null }
const md = renderMarkdown([set12, setBig], judgeSets, judges)
console.log(md)
if (args.write) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
  const mdPath = path.join(OUT, `analyze-${args.tag}-${stamp}.md`)
  const jsonPath = path.join(OUT, `analyze-${args.tag}-${stamp}.json`)
  await fsp.writeFile(mdPath, md, 'utf8')
  await fsp.writeFile(
    jsonPath,
    JSON.stringify({ createdAt: new Date().toISOString(), set12, setBig, judges: judgeSets, judgeFiles: judges.map((j) => j.path) }, null, 2),
    'utf8',
  )
  console.log(`已写入：${mdPath}\n已写入：${jsonPath}`)
}
