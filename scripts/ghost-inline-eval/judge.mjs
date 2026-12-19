#!/usr/bin/env node
/**
 * 离线回放实测 · 盲评裁判（针对 run.mjs 产出的 full-*.json）
 *
 * 对每个切点，把 4 组候选（baseline / memory / style / all）打乱顺序、隐藏组名，
 * 交给裁判模型按 4 个维度 1–5 分打分：
 *   coherence   衔接自然度（紧接前文最后一句，语义与语法连贯）
 *   styleFit    文风贴合度（句长、用词、语气与前文是否接近）
 *   consistency 设定一致性（人物/称呼/已知信息不矛盾，不凭空造关键新人名）
 *   accept      可采纳度（若作为打字幽灵提示，是否愿意按 Tab 或稍改后用）
 *
 * 用法：
 *   node scripts/ghost-inline-eval/judge.mjs --full scripts/ghost-inline-eval/out/full-full1-xxx.json \
 *     --judge-model glm-4.7-flash --tag judge-full1
 *
 * 结果写入 out/judge-<tag>-<时间>.json（含原文，被 .gitignore 忽略）并打印汇总。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function parseArgs(argv) {
  const out = {
    full: '',
    judgeModel: 'glm-4.7-flash',
    provider: 'zhipu',
    config: process.env.APPDATA
      ? path.join(process.env.APPDATA, '@inkforge', 'desktop', 'ai', 'config.json')
      : path.join(os.homedir(), 'AppData', 'Roaming', '@inkforge', 'desktop', 'ai', 'config.json'),
    tag: '',
    temperature: 0.2,
    maxTokens: 900,
    retries: 5,
    contextTail: 500,
    concurrency: 2,
    timeoutMs: 60000,
    baseUrl: '',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--full') out.full = next()
    else if (a === '--judge-model') out.judgeModel = next()
    else if (a === '--provider') out.provider = next()
    else if (a === '--config') out.config = next()
    else if (a === '--tag') out.tag = next()
    else if (a === '--temperature') out.temperature = Number(next())
    else if (a === '--max-tokens') out.maxTokens = Number(next())
    else if (a === '--retries') out.retries = Number(next())
    else if (a === '--context-tail') out.contextTail = Number(next())
    else if (a === '--concurrency') out.concurrency = Number(next())
    else if (a === '--base-url') out.baseUrl = next()
    else throw new Error(`未知参数：${a}`)
  }
  if (!out.full) throw new Error('缺少 --full <full-*.json>')
  if (!out.tag) out.tag = 'judge'
  return out
}

const BASE_URLS = { zhipu: 'https://open.bigmodel.cn/api/paas/v4' }

function isThinkingModel(provider, model) {
  return provider === 'zhipu' && /^glm-(?:4\.[5-9]|5)(?:[.\-]|$)/i.test(String(model || ''))
}

async function loadAi({ configPath, provider, model, baseUrl }) {
  const cfg = JSON.parse(await fsp.readFile(configPath, 'utf8'))
  const p = (cfg.providers || {})[provider]
  if (!p) throw new Error(`配置里没有服务商 ${provider}`)
  const key = String(p.apiKey || '').trim()
  if (!key) throw new Error(`服务商 ${provider} 尚未配置 API Key`)
  const base = String(baseUrl || p.baseUrl || BASE_URLS[provider] || '').replace(/\/+$/, '')
  if (!base) throw new Error(`无法确定 ${provider} 的 Base URL`)
  return { url: /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`, key, model }
}

function classify(status, bodyText) {
  let code = ''
  let message = ''
  try {
    const j = JSON.parse(bodyText)
    const e = j.error || j
    code = String(e.code ?? '')
    message = String(e.message ?? '')
  } catch {
    message = bodyText.slice(0, 200)
  }
  const blob = `${code} ${message} ${bodyText}`
  if (code === '1113' || /余额不足|insufficient.?balance|欠费/i.test(blob)) return { fatal: true, msg: '余额不足/欠费' }
  if (status === 401 || status === 403) return { fatal: true, msg: '鉴权失败' }
  if (status === 404) return { fatal: true, msg: '接口或模型不存在' }
  if (status === 429 || code === '1305' || code === '1302' || code === '1303' || /访问量过大|rate.?limit|too many requests|繁忙/i.test(blob)) {
    return { fatal: false, msg: code === '1305' ? '模型拥堵(1305)' : '限流(429)' }
  }
  if (status >= 500) return { fatal: false, msg: `服务端错误(${status})` }
  return { fatal: true, msg: `请求被拒绝(${status}) ${message.slice(0, 120)}` }
}

async function callChat(ai, messages, { temperature, maxTokens, retries, timeoutMs }) {
  const delays = [1200, 3500, 8000, 15000, 20000]
  let lastErr = null
  for (let attempt = 1; attempt <= retries; attempt++) {
    const started = Date.now()
    const body = { model: ai.model, messages, stream: false, max_tokens: maxTokens, temperature }
    if (isThinkingModel('zhipu', ai.model)) body.thinking = { type: 'disabled' }
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    try {
      const res = await fetch(ai.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ai.key}` },
        body: JSON.stringify(body),
        signal: ac.signal,
      })
      const text = await res.text()
      if (!res.ok) {
        const c = classify(res.status, text)
        const err = new Error(c.msg)
        if (c.fatal) throw Object.assign(err, { fatal: true })
        lastErr = err
        if (attempt < retries) {
          await sleep(delays[Math.min(attempt - 1, delays.length - 1)])
          continue
        }
        throw err
      }
      const json = JSON.parse(text)
      const content = ((json.choices || [])[0]?.message?.content) || ''
      return { content, usage: json.usage || {}, latencyMs: Date.now() - started, attempts: attempt }
    } catch (err) {
      if (err.fatal) throw err
      lastErr = err
      if (attempt < retries) {
        console.log(`  [retry] 第 ${attempt} 次失败：${String(err.message).slice(0, 80)}`)
        await sleep(delays[Math.min(attempt - 1, delays.length - 1)])
      }
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastErr || new Error('未知错误')
}

function hashStr(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function seededShuffle(arr, seed) {
  const a = [...arr]
  let s = seed || 1
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function extractJson(raw) {
  let s = String(raw || '').trim()
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('裁判输出不是 JSON')
  return JSON.parse(s.slice(start, end + 1))
}

function buildJudgeMessages({ contextTail, candidates }) {
  const sys = [
    '你是严格、客观的中文网络小说编辑，担任盲评裁判。你会看到一段「作者前文」和 4 个匿名的「续写候选」（A–D），它们各自独立地尝试紧接前文末尾写 8–25 字。',
    '请只根据文本本身评分，不要猜测候选来自哪里。评分标准（1–5 分，可用 0.5 分档）：',
    '- coherence 衔接自然度：紧接前文最后一句是否语法、语义连贯，不重复前文、不突兀跳转。',
    '- styleFit 文风贴合度：句长、用词、语气、叙事节奏是否与前文作者接近（前文偏长句铺排就不能写成干瘪短句；前文有口语对话就应有对话感）。',
    '- consistency 设定一致性：人物、称呼、已知事件与力量体系是否与前文矛盾，是否凭空捏造关键新人名/新设定。',
    '- accept 可采纳度：若这是作者打字时出现的幽灵提示，作者是否愿意直接按 Tab 采用或只改几个字就用（1=完全不会看，2=不会用，3=勉强可参考，4=稍改可用，5=可直接采用）。',
    '',
    '只输出严格 JSON，不要任何解释文字，格式：',
    '{"scores":[{"id":"A","coherence":3,"styleFit":3,"consistency":4,"accept":3,"reason":"不超过25字"}, ...]}',
    '必须对 A、B、C、D 各给一条，reason 简短。',
  ].join('\n')
  const list = candidates
    .map((c) => `${c.id}. ${c.text || '（空）'}`)
    .join('\n')
  const user = `【作者前文（末尾即光标位置）】\n${contextTail}\n\n【续写候选】\n${list}\n\n请按要求输出 JSON。`
  return [
    { role: 'system', content: sys },
    { role: 'user', content: user },
  ]
}

async function runPool(items, concurrency, worker) {
  let idx = 0
  const results = new Array(items.length)
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (true) {
      const my = idx++
      if (my >= items.length) break
      results[my] = await worker(items[my], my)
    }
  })
  await Promise.all(workers)
  return results
}

function mean(a) {
  return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0
}

function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(1, Math.min(5, n)) : null
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const fullPath = path.resolve(args.full)
  const full = JSON.parse(await fsp.readFile(fullPath, 'utf8'))
  const groups = full.config.groups || ['baseline', 'memory', 'style', 'all']
  const cuts = full.cuts || []
  if (!cuts.length) throw new Error('full 文件里没有 cuts')

  const ai = await loadAi({
    configPath: args.config,
    provider: args.provider,
    model: args.judgeModel,
    baseUrl: args.baseUrl,
  })
  console.log(`盲评：${cuts.length} 个切点 × ${groups.length} 组；裁判模型=${ai.model}；full=${path.basename(fullPath)}`)

  // 只评四组都有有效候选的切点，保证组间配对可比
  const usableCuts = cuts.filter((cut) =>
    groups.every((g) => {
      const p = full.predictions[`${cut.id}|${g}`]
      return p && !p.error && String(p.pred || '').trim()
    }),
  )
  console.log(`可用于盲评的完整切点：${usableCuts.length}/${cuts.length}`)
  // 为每个切点生成匿名映射
  const plans = usableCuts.map((cut) => {
    const entries = groups
      .map((g) => ({ group: g, text: full.predictions[`${cut.id}|${g}`]?.pred || '' }))
    const shuffled = seededShuffle(entries, hashStr(`${cut.id}|${cut.cut}|judge`))
    const labels = ['A', 'B', 'C', 'D', 'E', 'F']
    const candidates = shuffled.map((e, i) => ({ id: labels[i], group: e.group, text: e.text }))
    return { cut, candidates }
  })

  const results = []
  let fatal = ''
  for (let pi = 0; pi < plans.length; pi++) {
    const plan = plans[pi]
    if (fatal) break
    const contextTail = String(full.contextByCut?.[plan.cut.id] || '').slice(-args.contextTail)
    // full.json 未必带前文；若缺失则从 cuts 的 context 字段回退
    const ctx = contextTail || String(plan.cut.context || '').slice(-args.contextTail)
    const messages = buildJudgeMessages({
      contextTail: ctx || '（前文缺失）',
      candidates: plan.candidates,
    })
    // 单个切点解析失败或评分条数不全时，只重试该切点，不中止整轮；仅鉴权/余额类错误才中止
    let done = false
    let lastReason = ''
    for (let attempt = 1; attempt <= 3 && !done && !fatal; attempt++) {
      try {
        const r = await callChat(ai, messages, {
          temperature: args.temperature,
          maxTokens: args.maxTokens,
          retries: args.retries,
          timeoutMs: args.timeoutMs,
        })
        const parsed = extractJson(r.content)
        const byId = new Map(plan.candidates.map((c) => [c.id, c]))
        const scores = (parsed.scores || [])
          .map((s) => {
            const c = byId.get(String(s.id || '').trim().toUpperCase())
            if (!c) return null
            return {
              cutId: plan.cut.id,
              label: c.id,
              group: c.group,
              text: c.text,
              coherence: num(s.coherence),
              styleFit: num(s.styleFit),
              consistency: num(s.consistency),
              accept: num(s.accept),
              reason: String(s.reason || '').slice(0, 80),
            }
          })
          .filter(Boolean)
        if (scores.length < plan.candidates.length) {
          throw new Error(`评分条数不全：${scores.length}/${plan.candidates.length}`)
        }
        results.push(...scores)
        console.log(`  [${pi + 1}/${plans.length}] 切点 ${plan.cut.id} 已评 ${scores.length} 条（${r.latencyMs}ms）`)
        done = true
      } catch (err) {
        if (err && err.fatal) {
          fatal = String(err.message || err)
          console.error(`  [${pi + 1}/${plans.length}] 切点 ${plan.cut.id} 失败：${fatal}`)
          break
        }
        lastReason = String(err?.message || err)
        if (attempt < 3) {
          console.log(`  [${pi + 1}/${plans.length}] 切点 ${plan.cut.id} 第 ${attempt} 次判分无效（${lastReason.slice(0, 60)}），重试`)
          await sleep(1500 * attempt)
        }
      }
    }
    if (!done && !fatal) console.error(`  [${pi + 1}/${plans.length}] 切点 ${plan.cut.id} 连续 3 次判分无效，已跳过：${lastReason.slice(0, 80)}`)
  }

  // 只保留四组评分都完整的切点，保证配对可比
  const cutIds = [...new Set(results.map((r) => r.cutId))]
  const completeCuts = cutIds.filter((cid) => groups.every((g) => results.filter((r) => r.cutId === cid && r.group === g).length === 1))
  const droppedCuts = cutIds.filter((cid) => !completeCuts.includes(cid))
  if (droppedCuts.length) console.log(`评分不完整、已从汇总剔除的切点：${droppedCuts.join(', ')}`)
  const pairedResults = results.filter((r) => completeCuts.includes(r.cutId))

  // 汇总
  const groupsSummary = {}
  for (const g of groups) {
    const rows = pairedResults.filter((r) => r.group === g)
    const vals = (k) => rows.map((r) => r[k]).filter((v) => v !== null)
    const avg = (k) => mean(vals(k))
    groupsSummary[g] = {
      n: rows.length,
      coherence: avg('coherence'),
      styleFit: avg('styleFit'),
      consistency: avg('consistency'),
      accept: avg('accept'),
      acceptGe4Pct: rows.length ? (vals('accept').filter((v) => v >= 4).length / rows.length) * 100 : 0,
      acceptGe3Pct: rows.length ? (vals('accept').filter((v) => v >= 3).length / rows.length) * 100 : 0,
      overall: (avg('coherence') + avg('styleFit') + avg('consistency') + avg('accept')) / 4,
    }
  }

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
  const outName = `judge-${args.tag}-${stamp}.json`
  const outPath = path.join(__dirname, 'out', outName)
  await fsp.mkdir(path.dirname(outPath), { recursive: true })
  await fsp.writeFile(
    outPath,
    JSON.stringify(
      {
        judgeModel: ai.model,
        source: path.basename(fullPath),
        createdAt: new Date().toISOString(),
        fatal,
        pairedCuts: completeCuts,
        droppedCuts,
        groupsSummary,
        plans: plans.map((p) => ({ cutId: p.cut.id, chapterTitle: p.cut.chapterTitle, candidates: p.candidates })),
        results,
      },
      null,
      2,
    ),
    'utf8',
  )

  console.log('\n================ 盲评汇总（1–5 分） ================')
  console.log('组别 | N | 衔接 | 文风 | 一致性 | 可采纳 | ≥4分占比% | ≥3分占比% | 均分')
  console.log('--- | --- | --- | --- | --- | --- | --- | --- | ---')
  for (const g of groups) {
    const s = groupsSummary[g]
    console.log(
      `${g} | ${s.n} | ${s.coherence.toFixed(2)} | ${s.styleFit.toFixed(2)} | ${s.consistency.toFixed(2)} | ${s.accept.toFixed(2)} | ${s.acceptGe4Pct.toFixed(1)} | ${s.acceptGe3Pct.toFixed(1)} | ${s.overall.toFixed(2)}`,
    )
  }
  console.log(`\n明细：${outPath}`)
  if (fatal) console.log(`致命/中止原因：${fatal}`)
}

main().catch((err) => {
  console.error('运行失败：', err && err.stack ? err.stack : err)
  process.exit(1)
})
