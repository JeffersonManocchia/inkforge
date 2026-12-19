#!/usr/bin/env node
/**
 * 内联幽灵文字 · B 轮人工盲评结果统计
 *
 * 把评分页导出的 JSON 与密钥文件（out/review-30-key.json）合并，按模型 / 组别汇总。
 * 用法：
 *   node scripts/ghost-inline-eval/review-analyze.mjs --scores <导出的 review-30-scores.json>
 *   （--key 默认取 out/review-30-key.json；--no-write 不落盘）
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(__dirname, 'out')

function parseArgs(argv) {
  const out = { scores: '', key: path.join(OUT, 'review-30-key.json'), write: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--scores') out.scores = argv[++i]
    else if (a === '--key') out.key = argv[++i]
    else if (a === '--no-write') out.write = false
    else throw new Error(`未知参数：${a}`)
  }
  if (!out.scores) throw new Error('缺少 --scores <评分 JSON 路径>（或直接把文件放到 out/review-30-scores.json）')
  return out
}

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const median = (a) => {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const pct = (n, d) => (d ? (n / d) * 100 : 0)
const fmt = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')

function normalizeScores(raw) {
  const out = new Map()
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.scores) ? raw.scores : raw && typeof raw === 'object' ? Object.entries(raw).map(([id, v]) => (typeof v === 'object' ? { id, ...v } : { id, score: v })) : []
  for (const r of list) {
    if (!r || typeof r !== 'object') continue
    const id = String(r.id || '').trim()
    const score = Number(r.score)
    if (!id) continue
    if (Number.isFinite(score) && score >= 1 && score <= 5) out.set(id, { score, note: String(r.note || '').slice(0, 300) })
    else out.set(id, { score: null, note: String(r.note || '').slice(0, 300) })
  }
  return out
}

function summarize(scores) {
  const valid = scores.filter((s) => s.score !== null)
  const vals = valid.map((s) => s.score)
  return {
    n: valid.length,
    mean: mean(vals),
    median: median(vals),
    ge4Pct: pct(vals.filter((v) => v >= 4).length, vals.length),
    ge3Pct: pct(vals.filter((v) => v >= 3).length, vals.length),
    dist: [1, 2, 3, 4, 5].map((k) => vals.filter((v) => v === k).length),
  }
}

function table(L, title, rows, col = '') {
  L.push(`### ${title}`)
  L.push('')
  L.push(`| ${col || '分组'} | N | 均分 | 中位数 | ≥4分% | ≥3分% | 分布(1/2/3/4/5) |`)
  L.push('|---|---|---|---|---|---|---|')
  for (const r of rows) {
    L.push(`| ${r.label} | ${r.n} | ${fmt(r.mean)} | ${fmt(r.median, 1)} | ${fmt(r.ge4Pct, 1)} | ${fmt(r.ge3Pct, 1)} | ${r.dist.join(' / ')} |`)
  }
  L.push('')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const key = JSON.parse(fs.readFileSync(path.resolve(args.key), 'utf8'))
  const rawScores = JSON.parse(fs.readFileSync(path.resolve(args.scores), 'utf8'))
  const scoreMap = normalizeScores(rawScores)
  const rows = []
  const missing = []
  for (const item of key.items || []) {
    const sc = scoreMap.get(item.id)
    if (!sc) {
      missing.push(item.id)
      continue
    }
    rows.push({ ...item, score: sc.score, note: sc.note })
  }
  const valid = rows.filter((r) => r.score !== null)

  const byModel = {}
  for (const r of valid) (byModel[r.model] ||= []).push(r)
  const byGroup = {}
  for (const r of valid) (byGroup[r.group] ||= []).push(r)
  const byCell = {}
  for (const r of valid) (byCell[`${r.model} / ${r.group}`] ||= []).push(r)

  const groups = ['baseline', 'memory', 'style', 'all']
  const models = [...new Set(key.items.map((i) => i.model))]

  const L = []
  L.push('# 人工盲评结果统计（可采纳度 1–5 分）')
  L.push('')
  L.push(`- 评分文件：${path.basename(args.scores)}；密钥：${path.basename(args.key)}`)
  L.push(`- 统计时间：${new Date().toISOString()}`)
  L.push(`- 已评 ${valid.length} / ${(key.items || []).length} 条${missing.length ? `；缺少评分：${missing.join(', ')}` : ''}`)
  L.push('')
  const overall = summarize(valid)
  table(L, '总体', [{ label: '全部', ...overall }])
  table(L, '按模型', models.map((m) => ({ label: m, ...summarize(byModel[m] || []) })))
  table(L, '按组别', groups.map((g) => ({ label: g, ...summarize(byGroup[g] || []) })))
  table(L, '按 模型 × 组别（样本量小，仅描述）', models.flatMap((m) => groups.map((g) => ({ label: `${m} / ${g}`, ...summarize(byCell[`${m} / ${g}`] || []) }))))
  // 组别相对 baseline 的人工均分差（非配对，描述性）
  L.push('### 相对 baseline 的均分差（描述性，非配对）')
  L.push('')
  L.push('| 范围 | memory | style | all |')
  L.push('|---|---|---|---|')
  const baseAll = summarize(byGroup['baseline'] || []).mean
  L.push(`| 全部模型 | ${fmt(summarize(byGroup['memory'] || []).mean - baseAll)} | ${fmt(summarize(byGroup['style'] || []).mean - baseAll)} | ${fmt(summarize(byGroup['all'] || []).mean - baseAll)} |`)
  for (const m of models) {
    const b = summarize(byModel[m]?.filter((x) => x.group === 'baseline') || []).mean
    L.push(`| ${m} | ${fmt(summarize(byModel[m]?.filter((x) => x.group === 'memory') || []).mean - b)} | ${fmt(summarize(byModel[m]?.filter((x) => x.group === 'style') || []).mean - b)} | ${fmt(summarize(byModel[m]?.filter((x) => x.group === 'all') || []).mean - b)} |`)
  }
  L.push('')
  const notes = valid.filter((r) => r.note)
  if (notes.length) {
    L.push('### 备注摘录')
    L.push('')
    for (const n of notes) L.push(`- ${n.id}（${n.score} 分）：${n.note}`)
    L.push('')
  }
  L.push('> 说明：每条独立评分、无配对设计，N=30，仅作方向性参考。')
  L.push('')
  const md = L.join('\n')
  console.log(md)
  const result = {
    createdAt: new Date().toISOString(),
    scoresFile: path.basename(args.scores),
    keyFile: path.basename(args.key),
    answered: valid.length,
    total: (key.items || []).length,
    missing,
    overall,
    byModel: Object.fromEntries(models.map((m) => [m, summarize(byModel[m] || [])])),
    byGroup: Object.fromEntries(groups.map((g) => [g, summarize(byGroup[g] || [])])),
    byCell: Object.fromEntries(models.flatMap((m) => groups.map((g) => [`${m} / ${g}`, summarize(byCell[`${m} / ${g}`] || [])]))),
    rows: valid.map((r) => ({ id: r.id, model: r.model, group: r.group, run: r.run, cutKey: r.cutKey, score: r.score, note: r.note })),
  }
  if (args.write) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
    const mdPath = path.join(OUT, `review-analysis-${stamp}.md`)
    const jsonPath = path.join(OUT, `review-analysis-${stamp}.json`)
    await fsp.writeFile(mdPath, md, 'utf8')
    await fsp.writeFile(jsonPath, JSON.stringify(result, null, 2), 'utf8')
    console.log(`已写入：${mdPath}\n已写入：${jsonPath}`)
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err)
  process.exit(1)
})
