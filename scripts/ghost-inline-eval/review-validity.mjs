#!/usr/bin/env node
/**
 * 内联幽灵文字 · 人工盲评 vs LLM 裁判 同批样本一致性校验
 *
 * 读取 out/review-30-key.json、out/review-30-scores.json 与 out/judge-judge-*.json，
 * 对同一批 30 条候选比较作者评分（可采纳度 1–5）与 glm-4-flash 裁判的四维总均分。
 *
 * 用法：
 *   node scripts/ghost-inline-eval/review-validity.mjs \
 *     [--scores out/review-30-scores.json] [--key out/review-30-key.json] [--no-write]
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(__dirname, 'out')

function parseArgs(argv) {
  const out = { scores: path.join(OUT, 'review-30-scores.json'), key: path.join(OUT, 'review-30-key.json'), write: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--scores') out.scores = argv[++i]
    else if (a === '--key') out.key = argv[++i]
    else if (a === '--no-write') out.write = false
    else throw new Error(`未知参数：${a}`)
  }
  return out
}

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const fmt = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')
function pearson(x, y) {
  const mx = mean(x)
  const my = mean(y)
  let a = 0
  let b = 0
  let c = 0
  for (let i = 0; i < x.length; i++) {
    a += (x[i] - mx) * (y[i] - my)
    b += (x[i] - mx) ** 2
    c += (y[i] - my) ** 2
  }
  return b && c ? a / Math.sqrt(b * c) : 0
}
function rank(a) {
  const s = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0])
  const r = new Array(a.length)
  for (let i = 0; i < s.length; i++) r[s[i][1]] = i + 1
  return r
}

function judgeFilesForRun(run) {
  let files = []
  try {
    files = fs.readdirSync(OUT)
  } catch {
    return ''
  }
  const pick = (re) => {
    const hit = files.filter((f) => re.test(f)).sort()
    return hit.length ? path.join(OUT, hit[hit.length - 1]) : ''
  }
  if (run.startsWith('full47c')) return pick(/^judge-judge-full47c2-\d+\.json$/)
  if (run.startsWith('full1')) return pick(/^judge-judge-full1-\d+\.json$/)
  if (run.startsWith('br2')) return pick(/^judge-judge-br2-\d+\.json$/)
  if (run.startsWith('br3')) return pick(/^judge-judge-br3-\d+\.json$/)
  if (run.startsWith('b10')) return pick(/^judge-judge-b10-\d+\.json$/)
  return ''
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const key = JSON.parse(await fsp.readFile(args.key, 'utf8'))
  const scoresRaw = JSON.parse(await fsp.readFile(args.scores, 'utf8'))
  const list = Array.isArray(scoresRaw) ? scoresRaw : scoresRaw.scores || []
  const authorById = new Map()
  for (const r of list) {
    const sc = Number(r.score)
    if (r.id && Number.isFinite(sc) && sc >= 1 && sc <= 5) authorById.set(String(r.id), sc)
  }

  const judgeCache = new Map()
  const rows = []
  for (const it of key.items || []) {
    const author = authorById.get(String(it.id))
    if (author === undefined) continue
    const jf = judgeFilesForRun(String(it.run || ''))
    let judgeRows = judgeCache.get(jf)
    if (!judgeRows) {
      judgeRows = jf && fs.existsSync(jf) ? JSON.parse(fs.readFileSync(jf, 'utf8')).results || [] : []
      judgeCache.set(jf, judgeRows)
    }
    const hit = judgeRows.find(
      (r) =>
        String(r.cutId) === String(it.cutId) &&
        r.group === it.group &&
        String(r.text || '').trim() === String(it.text || '').trim(),
    )
    const llm = hit ? (hit.coherence + hit.styleFit + hit.consistency + hit.accept) / 4 : null
    rows.push({ id: it.id, model: it.model, group: it.group, run: it.run, text: it.text, author, llm })
  }

  const paired = rows.filter((r) => r.llm !== null)
  const a = paired.map((r) => r.author)
  const l = paired.map((r) => r.llm)
  const ge4 = (arr) => arr.filter((v) => v >= 4).length
  const ge3 = (arr) => arr.filter((v) => v >= 3).length
  const summary = {
    total: rows.length,
    matched: paired.length,
    author: { mean: mean(a), median: [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)], ge4: ge4(a), ge3: ge3(a) },
    llm: { mean: mean(l), ge4: ge4(l), ge3: ge3(l) },
    pearson: pearson(a, l),
    spearman: pearson(rank(a), rank(l)),
    rows,
  }

  const L = []
  L.push('# 人工盲评 vs LLM 裁判：同批样本一致性')
  L.push('')
  L.push(`- 匹配：${summary.matched}/${summary.total} 条（按 切点 + 组别 + 文本 精确匹配）`)
  L.push('')
  L.push('| 指标 | 作者本人 | glm-4-flash 裁判 |')
  L.push('|---|---|---|')
  L.push(`| 均分（1–5） | ${fmt(summary.author.mean)} | ${fmt(summary.llm.mean)} |`)
  L.push(`| ≥4 分条数 | ${summary.author.ge4} / ${summary.matched} (${fmt((summary.author.ge4 / Math.max(1, summary.matched)) * 100, 1)}%) | ${summary.llm.ge4} / ${summary.matched} (${fmt((summary.llm.ge4 / Math.max(1, summary.matched)) * 100, 1)}%) |`)
  L.push(`| ≥3 分条数 | ${summary.author.ge3} / ${summary.matched} (${fmt((summary.author.ge3 / Math.max(1, summary.matched)) * 100, 1)}%) | ${summary.llm.ge3} / ${summary.matched} (${fmt((summary.llm.ge3 / Math.max(1, summary.matched)) * 100, 1)}%) |`)
  L.push('')
  L.push(`- 作者评分与裁判总分的 Pearson r = ${fmt(summary.pearson)}，Spearman ρ = ${fmt(summary.spearman)}`)
  L.push('')
  L.push('| 样本 | 模型 | 组别 | 作者分 | 裁判均分 | 候选 |')
  L.push('|---|---|---|---|---|---|')
  for (const r of [...rows].sort((x, y) => x.author - y.author || (x.llm ?? 0) - (y.llm ?? 0))) {
    L.push(`| ${r.id} | ${r.model} | ${r.group} | ${r.author} | ${r.llm === null ? '-' : fmt(r.llm)} | ${String(r.text).replace(/\|/g, '\\|').slice(0, 30)} |`)
  }
  L.push('')
  const md = L.join('\n')
  console.log(md)

  if (args.write) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    await fsp.writeFile(path.join(OUT, `review-validity-${stamp}.md`), md + '\n', 'utf8')
    await fsp.writeFile(path.join(OUT, `review-validity-${stamp}.json`), JSON.stringify({ createdAt: new Date().toISOString(), ...summary }, null, 2), 'utf8')
    console.log(`已写入：${path.join(OUT, `review-validity-${stamp}.md`)}`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
