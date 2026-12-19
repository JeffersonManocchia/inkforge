#!/usr/bin/env node
/**
 * 写作内联幽灵文字补全 · 第 0 步离线回放实测（仅本地运行，不写回任何草稿/配置）
 *
 * 做法：从作者已有章节里截取若干「句末切点」，只把切点前的前文给模型，让它续写紧接的 8–18 字；
 * 对比四组上下文注入的效果：
 *   baseline : 仅前文（800 字）+ 基本约束
 *   memory   : + 剧情记忆卡（由切点前、上下文窗口之前的前情压缩而来）
 *   style    : + 作者文风卡（统计归纳）+ 作者原句范例（不含切点之后内容）
 *   all      : + 记忆卡 + 文风卡 + 范例
 *
 * 指标：与真实后文的去空白/去前引号最长公共前缀（LCP）、hit4 / hit8 / hit10 / hit12、
 *       前缀片段在真实后 30 字内出现（contains4/8）、首短句命中（clauseHit）、二元组 Dice。
 *
 * 用法示例：
 *   node scripts/ghost-inline-eval/run.mjs --dry-run
 *   node scripts/ghost-inline-eval/run.mjs --cut-limit 1 --tag pilot
 *   node scripts/ghost-inline-eval/run.mjs --model glm-4-flash --cuts-per-chapter 6 --tag full
 *
 * 默认使用免费模型 glm-4-flash；Key 从本机 Inkforge 的 ai/config.json 读取，不打印、不落盘。
 * 真实结果（含小说原文）写入 scripts/ghost-inline-eval/out/（已被 .gitignore 忽略）。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..', '..')

const GROUPS = ['baseline', 'memory', 'style', 'all']

const PROVIDER_BASE_URLS = {
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  deepseek: 'https://api.deepseek.com',
  bailian: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  siliconflow: 'https://api.siliconflow.cn/v1',
  hunyuan: 'https://api.hunyuan.cloud.tencent.com/v1',
  moonshot: 'https://api.moonshot.cn/v1',
  openrouter: 'https://openrouter.ai/api/v1',
}

function parseArgs(argv) {
  const out = {
    provider: 'zhipu',
    model: 'glm-4-flash',
    draft: path.join(REPO_ROOT, 'apps', 'desktop', 'drafts', 'autosave.json'),
    config: process.env.APPDATA
      ? path.join(process.env.APPDATA, '@inkforge', 'desktop', 'ai', 'config.json')
      : path.join(os.homedir(), 'AppData', 'Roaming', '@inkforge', 'desktop', 'ai', 'config.json'),
    outDir: path.join(__dirname, 'out'),
    tag: '',
    cutsPerChapter: 6,
    contextChars: 800,
    temperature: 0.7,
    maxTokens: 64,
    concurrency: 2,
    cutLimit: 0,
    groups: GROUPS.join(','),
    dryRun: false,
    minRatio: 0.55,
    minGap: 150,
    retries: 5,
    baseUrl: '',
    timeoutMs: 45000,
    fillFrom: '',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--provider') out.provider = next()
    else if (a === '--model') out.model = next()
    else if (a === '--draft') out.draft = next()
    else if (a === '--config') out.config = next()
    else if (a === '--out') out.outDir = next()
    else if (a === '--tag') out.tag = next()
    else if (a === '--cuts-per-chapter') out.cutsPerChapter = Number(next())
    else if (a === '--context-chars') out.contextChars = Number(next())
    else if (a === '--temperature') out.temperature = Number(next())
    else if (a === '--max-tokens') out.maxTokens = Number(next())
    else if (a === '--concurrency') out.concurrency = Number(next())
    else if (a === '--cut-limit') out.cutLimit = Number(next())
    else if (a === '--groups') out.groups = next()
    else if (a === '--min-ratio') out.minRatio = Number(next())
    else if (a === '--min-gap') out.minGap = Number(next())
    else if (a === '--retries') out.retries = Number(next())
    else if (a === '--base-url') out.baseUrl = next()
    else if (a === '--timeout-ms') out.timeoutMs = Number(next())
    else if (a === '--fill-from') out.fillFrom = next()
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--help' || a === '-h') {
      console.log('见文件头部注释；--dry-run 不发起任何网络请求')
      process.exit(0)
    } else {
      throw new Error(`未知参数：${a}`)
    }
  }
  out.groups = out.groups.split(',').map((s) => s.trim()).filter((g) => GROUPS.includes(g))
  if (!out.groups.length) throw new Error('没有可用的 groups')
  if (!out.tag) out.tag = out.dryRun ? 'dryrun' : 'run'
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const compact = (s) => String(s || '').replace(/\s+/g, '')
const nowStamp = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function stripLeadDecor(s) {
  return String(s || '')
    .replace(/^[\u3000\s]+/, '')
    .replace(/^[“"「『]+/, '')
    .replace(/^[.…]+/, '')
}

function commonPrefix(a, b) {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] === b[i]) i++
  return i
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0
  const m = new Map()
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2)
    m.set(g, (m.get(g) || 0) + 1)
  }
  let inter = 0
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2)
    const c = m.get(g) || 0
    if (c > 0) {
      inter++
      m.set(g, c - 1)
    }
  }
  return (2 * inter) / (a.length - 1 + (b.length - 1))
}

function percentile(nums, p) {
  if (!nums.length) return 0
  const arr = [...nums].sort((x, y) => x - y)
  const idx = Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * p)))
  return arr[idx]
}

function cleanPrediction(raw) {
  let s = String(raw || '')
    .replace(/\r/g, '')
    .trim()
  s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim()
  const lines = s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
  if (lines.length) s = lines[0]
  s = s.replace(/^(续写|候选|补全|结果|回答|正文|输出)\s*[:：]\s*/, '')
  s = stripLeadDecor(s)
  s = s.replace(/[”"」』]+$/, '').trim()
  return s.slice(0, 40)
}

// ---------- 读取草稿与 AI 配置 ----------

async function loadDraft(draftPath) {
  const raw = await fsp.readFile(draftPath, 'utf8')
  return JSON.parse(raw)
}

function extractChapters(draft) {
  const kept = []
  const skipped = []
  for (const book of draft.books || []) {
    let order = 0
    for (const vol of book.volumes || []) {
      for (const ch of vol.chapters || []) {
        order++
        const title = String(ch.title || '').trim() || `第${order}章`
        const content = String(ch.content || '').replace(/\r\n?/g, '\n').trim()
        const meta = { bookId: book.id, bookTitle: book.title || '未命名', chapterId: ch.id, chapterTitle: title, order }
        if (!content) {
          skipped.push({ ...meta, reason: '空章' })
          continue
        }
        if (content.length < 900) {
          skipped.push({ ...meta, reason: `字数过少(${content.length})` })
          continue
        }
        if (/(AI续写|润色前原稿|AI续写)/.test(title)) {
          skipped.push({ ...meta, reason: 'AI 生成副本' })
          continue
        }
        // 跳过与已收录章节开头相同（副本/续写稿）
        const head = compact(content).slice(0, 120)
        const dup = kept.some((k) => compact(k.content).slice(0, 120) === head || compact(k.content).includes(head.slice(0, 60)))
        if (dup) {
          skipped.push({ ...meta, reason: '与已收录章节重复或为其续写副本' })
          continue
        }
        kept.push({ ...meta, content })
      }
    }
  }
  return { kept, skipped }
}

async function loadAiConfig({ configPath, provider, model, baseUrl }) {
  let cfg = null
  try {
    cfg = JSON.parse(await fsp.readFile(configPath, 'utf8'))
  } catch (err) {
    throw new Error(`读取 AI 配置失败：${configPath}（${err.message}）`)
  }
  const p = (cfg.providers || {})[provider]
  if (!p) throw new Error(`配置里没有服务商 ${provider}`)
  const key = String(p.apiKey || '').trim()
  if (!key) throw new Error(`服务商 ${provider} 尚未配置 API Key`)
  const base = String(baseUrl || p.baseUrl || PROVIDER_BASE_URLS[provider] || '').replace(/\/+$/, '')
  if (!base) throw new Error(`无法确定 ${provider} 的 Base URL`)
  const url = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`
  return { url, key, model: model || p.model || '', provider }
}

function isThinkingModel(provider, model) {
  return provider === 'zhipu' && /^glm-(?:4\.[5-9]|5)(?:[.\-]|$)/i.test(String(model || ''))
}

function classifyHttpError(status, bodyText) {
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
  if (code === '1113' || /余额不足|insufficient.?balance|欠费/i.test(blob)) return { kind: 'fatal', reason: '余额不足/欠费', code, message, status }
  if (status === 401 || status === 403) return { kind: 'fatal', reason: '鉴权失败', code, message, status }
  if (status === 404) return { kind: 'fatal', reason: '接口或模型不存在', code, message, status }
  if (status === 429 || code === '1305' || code === '1302' || code === '1303' || /访问量过大|rate.?limit|too many requests|繁忙/i.test(blob)) {
    return { kind: 'retry', reason: code === '1305' ? '模型拥堵(1305)' : '限流(429)', code, message, status }
  }
  if (status >= 500) return { kind: 'retry', reason: `服务端错误(${status})`, code, message, status }
  return { kind: 'fatal', reason: `请求被拒绝(${status})`, code, message, status }
}

async function callChat(ai, { messages, temperature, maxTokens, retries, timeoutMs, label }) {
  let lastErr = null
  const delays = [1200, 3500, 8000, 15000, 20000]
  for (let attempt = 1; attempt <= retries; attempt++) {
    const started = Date.now()
    const body = { model: ai.model, messages, stream: false, max_tokens: maxTokens }
    if (Number.isFinite(temperature)) body.temperature = temperature
    if (isThinkingModel(ai.provider, ai.model)) body.thinking = { type: 'disabled' }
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
        const cls = classifyHttpError(res.status, text)
        if (cls.kind === 'fatal') {
          const err = new Error(`${cls.reason}${cls.message ? `：${cls.message.slice(0, 160)}` : ''}`)
          err.fatal = true
          throw err
        }
        lastErr = new Error(`${cls.reason}${cls.message ? `：${cls.message.slice(0, 120)}` : ''}`)
        if (attempt < retries) {
          await sleep(delays[Math.min(attempt - 1, delays.length - 1)])
          continue
        }
        throw lastErr
      }
      const json = JSON.parse(text)
      const choice = (json.choices || [])[0] || {}
      const msg = choice.message || {}
      const content = typeof msg.content === 'string' ? msg.content : ''
      const usage = json.usage || {}
      return {
        text: content,
        finishReason: choice.finish_reason || '',
        usage: { prompt: Number(usage.prompt_tokens) || 0, completion: Number(usage.completion_tokens) || 0 },
        latencyMs: Date.now() - started,
        attempts: attempt,
      }
    } catch (err) {
      if (err.fatal) throw err
      lastErr = err
      if (attempt < retries) {
        const wait = delays[Math.min(attempt - 1, delays.length - 1)] + Math.floor(Math.random() * 400)
        console.log(`  [retry] ${label || ''} 第 ${attempt} 次失败：${String(err.message || err).slice(0, 120)}；${wait}ms 后重试`)
        await sleep(wait)
      }
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastErr || new Error('未知调用错误')
}

// ---------- 文风卡（统计 + 高频词组） ----------

function buildStyleCard(chapters) {
  const corpus = chapters.map((c) => c.content).join('\n')
  const totalChars = compact(corpus).length
  const paragraphs = corpus
    .split(/\n+/)
    .map((p) => p.replace(/^[\u3000\s]+|[\u3000\s]+$/g, '').trim())
    .filter((p) => p.length > 0)

  const sentences = []
  for (const para of paragraphs) {
    const parts = para.split(/[。！？!?…]+/)
    for (const part of parts) {
      const s = part.replace(/^[“”"「」『』\s\u3000]+|[“”"「」『』\s\u3000]+$/g, '')
      if (s.length > 0) sentences.push(s)
    }
  }
  const sentLens = sentences.map((s) => compact(s).length).filter((n) => n > 0)
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0)
  const avgSent = avg(sentLens)
  const medianSent = percentile(sentLens, 0.5)
  const shortPct = sentLens.length ? (sentLens.filter((n) => n <= 10).length / sentLens.length) * 100 : 0
  const longPct = sentLens.length ? (sentLens.filter((n) => n > 25).length / sentLens.length) * 100 : 0
  const midPct = Math.max(0, 100 - shortPct - longPct)

  const dialogueChars = (corpus.match(/[“"「『][^”"」』]*[”"」』]/g) || []).reduce((a, s) => a + compact(s).length, 0)
  const dialoguePct = totalChars ? (dialogueChars / totalChars) * 100 : 0
  const paraLens = paragraphs.map((p) => compact(p).length)
  const avgPara = avg(paraLens)

  const per1000 = (re) => ((compact(corpus).match(re) || []).length / Math.max(1, totalChars)) * 1000
  const punct = {
    comma: per1000(/[，,]/g),
    period: per1000(/。/g),
    exclaim: per1000(/[！!]/g),
    question: per1000(/[？?]/g),
    ellipsis: per1000(/…/g),
    dash: per1000(/—/g) / 2,
  }

  const cc = compact(corpus)
  const countChar = (ch) => (cc.split(ch).length - 1)
  const firstPerson = countChar('我') + countChar('咱')
  const thirdPerson = countChar('他') + countChar('她')
  const perspective =
    firstPerson > thirdPerson * 1.2
      ? '偏第一人称（“我”出现较多）'
      : firstPerson > 0
        ? '第三人称为主（偶有第一人称）'
        : '第三人称'

  // 高频 2–4 字词组（简单过滤常见虚词）
  const stop = new Set('的一是不了在有个我他她它们你您这那也就都而及与着或把被让于之其所以为上下中里来去说'.split(''))
  const freq = new Map()
  for (let n = 2; n <= 4; n++) {
    for (let i = 0; i + n <= cc.length; i++) {
      const g = cc.slice(i, i + n)
      if (!/^[\u4e00-\u9fff]+$/.test(g)) continue
      let stopCnt = 0
      for (const ch of g) if (stop.has(ch)) stopCnt++
      if (stopCnt * 2 > g.length) continue
      freq.set(g, (freq.get(g) || 0) + 1)
    }
  }
  const top = [...freq.entries()]
    .filter(([, c]) => c >= 3)
    .sort((a, b) => b[1] * b[0].length - a[1] * a[0].length)
    .slice(0, 6)
    .map(([g, c]) => `${g}(${c})`)

  const stats = {
    chapters: chapters.length,
    totalChars,
    sentences: sentLens.length,
    avgSent,
    medianSent,
    shortPct,
    midPct,
    longPct,
    dialoguePct,
    paragraphs: paragraphs.length,
    avgPara,
    punct,
    perspective,
    topNgrams: top,
  }
  const f = (n) => (Math.round(n * 10) / 10).toString()
  const text = [
    `【作者文风卡（基于作者 ${chapters.length} 章 ${totalChars} 字的统计归纳）】`,
    `- 人称视角：${perspective}`,
    `- 句长节奏：平均 ${f(avgSent)} 字/句（中位 ${f(medianSent)} 字）；短句(≤10字) 约 ${f(shortPct)}%，中句(11–25字) 约 ${f(midPct)}%，长句(>25字) 约 ${f(longPct)}%`,
    `- 对话比例：约 ${f(dialoguePct)}%（引号内文字占总字数）；段落：共 ${paragraphs.length} 段，平均 ${f(avgPara)} 字/段`,
    `- 标点习惯（每千字）：逗号 ${f(punct.comma)}、句号 ${f(punct.period)}、感叹号 ${f(punct.exclaim)}、问号 ${f(punct.question)}、省略号 ${f(punct.ellipsis)}、破折号 ${f(punct.dash)}`,
    `- 高频词组（算法统计参考）：${top.length ? top.join('、') : '无明显重复词组'}`,
    `- 写作约束：贴合上述人称、句长与标点节奏，保持作者叙事口吻；避免空泛套语和 AI 腔（如「仿佛时间静止」「嘴角勾起一抹弧度」「空气仿佛凝固」「眼中闪过一丝」「不由得」「顿时」「瞬间」等）；不要堆砌形容词。`,
  ].join('\n')
  return { text, stats }
}

// ---------- 原句范例（严格不含切点及之后的内容） ----------

const ACTION_VERBS = [
  '冲', '挥', '握', '劈', '斩', '踏', '砸', '掠', '闪', '跃', '抓', '拍', '踢', '轰', '掷', '劈', '斩', '转身', '抬手',
  '冷笑', '喝道', '吼道', '咬牙', '皱眉', '点头', '摇头', '站起', '坐下', '推开', '拉住',
]

function splitParagraphsWithPos(content) {
  const out = []
  const re = /[^\n]+/g
  let m
  while ((m = re.exec(content))) {
    const rawText = m[0]
    const trimmed = rawText.replace(/^[\u3000\s]+|[\u3000\s]+$/g, '').trim()
    if (!trimmed) continue
    out.push({ text: trimmed, start: m.index, end: m.index + rawText.length })
  }
  return out
}

function trimExcerpt(text, maxLen = 110) {
  const t = text.replace(/\s+/g, '').trim()
  if (t.length <= maxLen) return t
  const head = t.slice(0, maxLen)
  let cutAt = -1
  for (let i = head.length - 1; i >= 20; i--) {
    if ('。！？…”'.includes(head[i])) {
      cutAt = i + 1
      break
    }
  }
  if (cutAt > 0) return head.slice(0, cutAt)
  for (let i = head.length - 1; i >= 20; i--) {
    if ('，；：'.includes(head[i])) {
      cutAt = i + 1
      break
    }
  }
  return cutAt > 0 ? head.slice(0, cutAt) : head
}

function buildExemplarPool(chapters) {
  const pool = []
  for (const ch of chapters) {
    for (const p of splitParagraphsWithPos(ch.content)) {
      const len = compact(p.text).length
      if (len < 30 || len > 190) continue
      const compacted = compact(p.text)
      const quoteChars = (compacted.match(/[“"「『][^”"」』]*[”"」』]/g) || []).reduce((a, s) => a + s.length, 0)
      const quoteRatio = quoteChars / compacted.length
      const verbHits = ACTION_VERBS.reduce((a, v) => a + (compacted.split(v).length - 1), 0)
      pool.push({
        chapterId: ch.chapterId,
        start: p.start,
        end: p.end,
        compacted,
        quoteRatio,
        verbHits,
        kind: quoteRatio >= 0.3 ? 'dialogue' : verbHits >= 2 ? 'action' : 'description',
        excerpt: trimExcerpt(p.text),
      })
    }
  }
  return pool
}

function pickExemplars(pool, cut, contextChars) {
  const candidates = pool.filter((p) => {
    if (p.chapterId === cut.chapterId) return p.end <= cut.cut - contextChars
    return true
  })
  const used = new Set()
  const picked = []
  const choose = (kind, scoreFn) => {
    const best = candidates
      .filter((p) => !used.has(p) && p.kind === kind)
      .sort((a, b) => scoreFn(b) - scoreFn(a) || a.compacted.length - b.compacted.length)[0]
    if (best) {
      used.add(best)
      picked.push(best.excerpt)
    }
  }
  choose('dialogue', (p) => p.quoteRatio * 100 - Math.abs(p.compacted.length - 70) * 0.1)
  choose('action', (p) => p.verbHits * 10 - Math.abs(p.compacted.length - 70) * 0.1)
  choose('description', (p) => -Math.abs(p.compacted.length - 85))
  // 补足 3 条
  for (const p of candidates.filter((x) => !used.has(x))) {
    if (picked.length >= 3) break
    used.add(p)
    picked.push(p.excerpt)
  }
  return picked.slice(0, 3)
}

function formatStyleBlock(styleCard, exemplars) {
  const lines = [styleCard.text]
  if (exemplars.length) {
    lines.push('')
    lines.push('【作者原句范例（同作者已写内容，不在本次前文中；只模仿语感、句式和节奏，不要照抄内容或情节）】')
    exemplars.forEach((e, i) => lines.push(`${i + 1}. ${e}`))
  }
  return lines.join('\n')
}

// ---------- 切点与记忆卡 ----------

function findSentenceBoundaries(text) {
  const res = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if ('。！？…'.includes(ch)) {
      let j = i
      while (j + 1 < text.length && '。！？…”’」』'.includes(text[j + 1])) j++
      let k = j + 1
      while (k < text.length && /\s/.test(text[k])) k++
      if (k - (j + 1) <= 8 && k < text.length) res.push(j + 1)
      i = j
    }
  }
  return res
}

function pickCuts(content, n, { minRatio, minGap, contextChars }) {
  const len = content.length
  const tailGuard = 70
  const lo = Math.floor(len * minRatio)
  const hi = len - tailGuard
  if (hi <= lo) return []
  let bounds = findSentenceBoundaries(content).filter(
    (cut) => cut >= lo && cut <= hi && compact(content.slice(cut, cut + 100)).length >= 30,
  )
  for (const gap of [minGap, Math.floor(minGap * 0.6), 60, 20]) {
    const selected = []
    for (let k = 0; k < n && bounds.length; k++) {
      const target = lo + ((hi - lo) * (k + 0.5)) / n
      const sorted = bounds
        .filter((c) => !selected.includes(c) && selected.every((s) => Math.abs(s - c) >= gap))
        .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))
      if (sorted.length) selected.push(sorted[0])
    }
    if (selected.length >= Math.min(n, bounds.length)) {
      return selected.sort((a, b) => a - b).map((cut) => {
        const after = content.slice(cut)
        const actual = compact(after).slice(0, 30)
        const ctxStart = Math.max(0, cut - contextChars)
        const context = content.slice(ctxStart, cut).replace(/[\s\u3000]+$/, '')
        const preContext = content.slice(0, ctxStart).trim()
        return { cut, context, preContext, actual, ctxStart }
      })
    }
  }
  return []
}

function buildSystemPrompt() {
  return [
    '你是中文网络小说的续写辅助引擎。你的唯一任务：根据作者已经写好的正文，续写出紧接在前文末尾之后的候选文字。',
    '',
    '硬性要求：',
    '1. 只输出续写的候选正文本身：约 8–18 字（一个短句或短语，最多不超过 25 字）。不要重复前文，不要加任何引号、括号、标题、序号、解释或 Markdown。',
    '2. 必须紧接前文最后一个字往下写，保持人称、视角、时态、人物称呼、语气和叙事节奏；不要跳到无关场景，不要总结前文。',
    '3. 不要编造与前文冲突的新设定；如果拿不准，就顺着当前动作、对话或情绪写最自然的一小段。',
    '4. 输出必须是一段可以直接贴在光标后的正文。',
  ].join('\n')
}

function buildInlineMessages({ system, bookTitle, chapterTitle, context, memoryText, styleBlock, taskHint }) {
  const blocks = [`【作品】《${bookTitle}》｜章节：${chapterTitle}`]
  if (styleBlock) blocks.push(styleBlock)
  if (memoryText) blocks.push(`【前情记忆卡（发生在当前前文之前，仅供衔接参考，不要照抄）】\n${memoryText}`)
  blocks.push(`【当前前文（作者已写，末尾即光标位置）】\n${context}`)
  blocks.push(
    taskHint ||
      '【任务】请紧接【当前前文】末尾续写约 8–18 字（优先短句或短语，最多 25 字），直接输出续写正文本身，不要任何前后缀。',
  )
  return [
    { role: 'system', content: system },
    { role: 'user', content: blocks.join('\n\n') },
  ]
}

function buildMemoryMessages({ chapterTitle, preContext }) {
  return [
    {
      role: 'system',
      content: '你是中文长篇小说的「剧情记忆卡」整理器。只根据给定前文整理事实，不续写、不编造、不评价文笔。',
    },
    {
      role: 'user',
      content: [
        `【章节】${chapterTitle}`,
        `【已写前文（只用于整理记忆）】\n${preContext.slice(-2400)}`,
        '',
        '请输出不超过 180 字的剧情记忆卡，供后续续写参考，固定 3 行（没有的内容写“无”）：',
        '- 已发生：',
        '- 人物状态：',
        '- 未解线索：',
      ].join('\n'),
    },
  ]
}

// ---------- 并发池 ----------

async function runPool(items, concurrency, worker, onProgress) {
  let idx = 0
  let done = 0
  const results = new Array(items.length)
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (true) {
      const my = idx++
      if (my >= items.length) break
      results[my] = await worker(items[my], my)
      done++
      if (onProgress) onProgress(done, items.length, my)
    }
  })
  await Promise.all(runners)
  return results
}

// ---------- 打分与汇总 ----------

function scorePrediction({ pred, actual, latencyMs, error, raw, finishReason, usage, attempts }) {
  const predClean = cleanPrediction(pred)
  const actCmp = stripLeadDecor(compact(actual)).slice(0, 30)
  const predCmp = stripLeadDecor(compact(predClean))
  const lcp = predCmp ? commonPrefix(predCmp, actCmp) : 0
  const firstClause = predCmp.split(/[，。；：！？、,.;:!?…]/)[0] || ''
  const clauseHit = firstClause.length >= 2 && actCmp.includes(firstClause)
  const contains4 = predCmp.length >= 4 && actCmp.includes(predCmp.slice(0, 4))
  const contains8 = predCmp.length >= 8 && actCmp.includes(predCmp.slice(0, 8))
  const dice = predCmp ? bigramDice(predCmp, actCmp) : 0
  return {
    pred: predClean,
    raw: String(raw || '').slice(0, 400),
    error: error || '',
    empty: !predCmp,
    predLen: predCmp.length,
    lcp,
    hit4: lcp >= 4,
    hit8: lcp >= 8,
    hit10: lcp >= 10,
    hit12: lcp >= 12,
    contains4,
    contains8,
    clauseHit,
    dice,
    latencyMs: latencyMs || 0,
    finishReason: finishReason || '',
    attempts: attempts || 0,
    usage: usage || { prompt: 0, completion: 0 },
  }
}

function summarize(rows) {
  const n = rows.length
  const validRows = rows.filter((r) => !r.error)
  const okRows = validRows.filter((r) => !r.empty)
  const nv = validRows.length
  const pct = (c) => (nv ? (c / nv) * 100 : 0)
  const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0)
  const lat = okRows.map((r) => r.latencyMs)
  const usage = rows.reduce(
    (acc, r) => ({ prompt: acc.prompt + (r.usage?.prompt || 0), completion: acc.completion + (r.usage?.completion || 0) }),
    { prompt: 0, completion: 0 },
  )
  return {
    n,
    valid: nv,
    errors: rows.filter((r) => r.error).length,
    empties: validRows.filter((r) => r.empty).length,
    errorRatePct: n ? (rows.filter((r) => r.error).length / n) * 100 : 0,
    emptyRatePct: pct(validRows.filter((r) => r.empty).length),
    avgLcpAll: mean(validRows.map((r) => r.lcp)),
    avgLcpOk: mean(okRows.map((r) => r.lcp)),
    hit4Pct: pct(validRows.filter((r) => r.hit4).length),
    hit8Pct: pct(validRows.filter((r) => r.hit8).length),
    hit10Pct: pct(validRows.filter((r) => r.hit10).length),
    hit12Pct: pct(validRows.filter((r) => r.hit12).length),
    contains4Pct: pct(validRows.filter((r) => r.contains4).length),
    contains8Pct: pct(validRows.filter((r) => r.contains8).length),
    clauseHitPct: pct(validRows.filter((r) => r.clauseHit).length),
    diceMean: mean(validRows.map((r) => r.dice)),
    avgPredLen: mean(validRows.map((r) => r.predLen)),
    within25Pct: pct(validRows.filter((r) => r.predLen >= 2 && r.predLen <= 25).length),
    latencyP50: percentile(lat, 0.5),
    latencyP90: percentile(lat, 0.9),
    usage,
  }
}

function fmtSummaryTable(groups, summaries) {
  const lines = []
  const head = [
    '组别',
    'N',
    '有效',
    '错误',
    '空',
    '平均LCP',
    '有效LCP',
    'hit4%',
    'hit8%',
    'hit10%',
    'hit12%',
    '含4%',
    '含8%',
    '首短句%',
    'Dice',
    '均长',
    '合格率%',
    'P50ms',
  ]
  lines.push(head.join(' | '))
  lines.push(head.map(() => '---').join(' | '))
  for (const g of groups) {
    const s = summaries[g]
    lines.push(
      [
        g,
        s.n,
        s.valid,
        s.errors,
        s.empties,
        s.avgLcpAll.toFixed(2),
        s.avgLcpOk.toFixed(2),
        s.hit4Pct.toFixed(1),
        s.hit8Pct.toFixed(1),
        s.hit10Pct.toFixed(1),
        s.hit12Pct.toFixed(1),
        s.contains4Pct.toFixed(1),
        s.contains8Pct.toFixed(1),
        s.clauseHitPct.toFixed(1),
        s.diceMean.toFixed(3),
        s.avgPredLen.toFixed(1),
        s.within25Pct.toFixed(0),
        s.latencyP50,
      ].join(' | '),
    )
  }
  return lines.join('\n')
}

// ---------- 主流程 ----------

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const stamp = nowStamp()
  const tag = `${args.tag}-${stamp}`
  await fsp.mkdir(args.outDir, { recursive: true })

  const draft = await loadDraft(args.draft)
  const { kept, skipped } = extractChapters(draft)
  console.log(`草稿：${args.draft}`)
  console.log(`可用正文章节：${kept.length} 章；跳过 ${skipped.length} 个章节`)
  for (const k of kept) console.log(`  - 《${k.bookTitle}》${k.chapterTitle}：${k.content.length} 字`)
  if (!kept.length) throw new Error('没有可用于实测的章节（需要 ≥900 字的正文）')

  const styleCard = buildStyleCard(kept)
  const pool = buildExemplarPool(kept)
  const system = buildSystemPrompt()

  // 选取切点
  const allCuts = []
  for (const ch of kept) {
    const picked = pickCuts(ch.content, args.cutsPerChapter, {
      minRatio: args.minRatio,
      minGap: args.minGap,
      contextChars: args.contextChars,
    })
    picked.forEach((c, i) => {
      allCuts.push({
        id: `${allCuts.length + 1}`,
        chapterNo: kept.indexOf(ch) + 1,
        bookTitle: ch.bookTitle,
        chapterTitle: ch.chapterTitle,
        chapterId: ch.chapterId,
        ...c,
      })
    })
    console.log(`  ${ch.chapterTitle}：选取切点 ${picked.length} 个（位置 ${picked.map((p) => p.cut).join(', ') || '无'}）`)
  }
  let cuts = allCuts
  if (args.cutLimit > 0) cuts = cuts.slice(0, args.cutLimit)
  if (!cuts.length) throw new Error('没有选出切点，请降低 --min-ratio 或 --min-gap')

  // 预生成每个切点的专属素材（不泄漏切点后内容）
  for (const c of cuts) {
    c.memorySourceChars = c.preContext.length
    c.needsMemorySummary = compact(c.preContext).length >= 120
    c.exemplars = pickExemplars(pool, c, args.contextChars)
    c.future30Preview = c.actual.slice(0, 12) + '…'
    // 防泄漏自检：范例不得出现在真实后文中
    for (const ex of c.exemplars) {
      const head = compact(ex).slice(0, 16)
      if (head && compact(c.actual).includes(head)) {
        c.exemplars = c.exemplars.filter((x) => x !== ex)
      }
    }
  }

  const tasks = []
  for (const c of cuts) {
    for (const g of args.groups) {
      const styleBlock = g === 'style' || g === 'all' ? formatStyleBlock(styleCard, c.exemplars) : ''
      const memoryPlaceholder = g === 'memory' || g === 'all' ? '__MEMORY__' : ''
      tasks.push({ type: 'predict', cutId: c.id, group: g, styleBlock, memoryPlaceholder })
    }
    if ((args.groups.includes('memory') || args.groups.includes('all')) && c.needsMemorySummary) {
      tasks.push({ type: 'memory', cutId: c.id })
    }
  }

  let initialMemory = {}
  let initialPredictions = {}
  if (args.fillFrom) {
    const prev = JSON.parse(await fsp.readFile(path.resolve(args.fillFrom), 'utf8'))
    initialMemory = prev.memory || {}
    initialPredictions = prev.predictions || {}
    const badMemCuts = new Set(
      Object.entries(initialMemory).filter(([, v]) => v && v.error).map(([k]) => k),
    )
    for (const key of Object.keys(initialPredictions)) {
      const [cutId, group] = key.split('|')
      if (badMemCuts.has(cutId) && (group === 'memory' || group === 'all')) delete initialPredictions[key]
    }
    const before = tasks.length
    const filtered = tasks.filter((t) => {
      if (t.type === 'memory') return !(initialMemory[t.cutId] && !initialMemory[t.cutId].error)
      const rec = initialPredictions[`${t.cutId}|${t.group}`]
      return !(rec && !rec.error)
    })
    tasks.length = 0
    tasks.push(...filtered)
    console.log(`补跑模式：沿用 ${path.basename(args.fillFrom)} 的成功结果，仅重跑 ${tasks.length}/${before} 个失败任务`)
  }

  if (args.dryRun) {
    console.log('\n=== DRY RUN ===')
    console.log(`文风卡（${styleCard.stats.totalChars} 字，${styleCard.stats.chapters} 章）：\n${styleCard.text}`)
    for (const c of cuts) {
      console.log(`\n--- 切点 ${c.id}（${c.chapterTitle} @${c.cut}）前情 ${c.memorySourceChars} 字，需摘要=${c.needsMemorySummary} ---`)
      console.log('前文末尾：', JSON.stringify(c.context.slice(-40)))
      console.log('真实后文30：', JSON.stringify(c.actual))
      console.log('范例：', c.exemplars.map((e) => e.slice(0, 30) + '…'))
    }
    const sample = cuts[0]
    for (const g of args.groups) {
      const styleBlock = g === 'style' || g === 'all' ? formatStyleBlock(styleCard, sample.exemplars) : ''
      const msgs = buildInlineMessages({
        system,
        bookTitle: sample.bookTitle,
        chapterTitle: sample.chapterTitle,
        context: sample.context,
        memoryText: g === 'memory' || g === 'all' ? '（记忆卡占位：已发生：… / 人物状态：… / 未解线索：…）' : '',
        styleBlock,
      })
      const chars = msgs.reduce((a, m) => a + m.content.length, 0)
      console.log(`\n组 ${g}：messages ${msgs.length} 条，总字符 ${chars}（约 ${Math.round(chars * 0.85)} tokens）`)
      if (g === 'all') console.log('--- all 的 user 消息预览 ---\n' + msgs[1].content.slice(0, 1200) + '\n…')
    }
    console.log(`\n任务数：${tasks.length}（预测 ${tasks.filter((t) => t.type === 'predict').length}，记忆摘要 ${tasks.filter((t) => t.type === 'memory').length}）`)
    return
  }

  const ai = await loadAiConfig({
    configPath: args.config,
    provider: args.provider,
    model: args.model,
    baseUrl: args.baseUrl,
  })
  console.log(`\n使用服务商=${ai.provider} 模型=${ai.model}（temperature=${args.temperature}, max_tokens=${args.maxTokens}, 并发=${args.concurrency}）`)
  console.log(`任务数：${tasks.length}（预测 ${tasks.filter((t) => t.type === 'predict').length}，记忆摘要 ${tasks.filter((t) => t.type === 'memory').length}）`)

  const state = {
    config: {
      tag,
      createdAt: new Date().toISOString(),
      provider: ai.provider,
      model: ai.model,
      temperature: args.temperature,
      maxTokens: args.maxTokens,
      contextChars: args.contextChars,
      cutsPerChapter: args.cutsPerChapter,
      minRatio: args.minRatio,
      minGap: args.minGap,
      groups: args.groups,
      draftPath: args.draft,
    },
    chapters: kept.map((k) => ({ bookTitle: k.bookTitle, chapterTitle: k.chapterTitle, chars: k.content.length })),
    skipped,
    styleCard: styleCard.stats,
    styleCardText: styleCard.text,
    memory: initialMemory,
    predictions: initialPredictions,
  }

  let fatalError = null
  const checkpointPath = path.join(args.outDir, `checkpoint-${tag}.json`)
  const saveCheckpoint = async () => {
    await fsp.writeFile(checkpointPath, JSON.stringify(state, null, 2), 'utf8')
  }

  await runPool(
    tasks,
    args.concurrency,
    async (t) => {
      try {
        if (t.type === 'memory') {
          if (fatalError) return
          const c = cuts.find((x) => x.id === t.cutId)
          try {
            const r = await callChat(ai, {
              messages: buildMemoryMessages({ chapterTitle: c.chapterTitle, preContext: c.preContext }),
              temperature: 0.3,
              maxTokens: 220,
              retries: args.retries,
              timeoutMs: args.timeoutMs,
              label: `memory#${c.id}`,
            })
            state.memory[c.id] = { text: r.text.trim().slice(0, 400), error: '', usage: r.usage }
          } catch (err) {
            state.memory[c.id] = {
              text: `（记忆卡生成失败：${String(err.message || err).slice(0, 80)}）`,
              error: String(err.message || err),
            }
          }
          await saveCheckpoint()
        } else {
          if (fatalError) return
          const c = cuts.find((x) => x.id === t.cutId)
          const mem = state.memory[t.cutId]
          const memoryText = t.memoryPlaceholder
            ? mem && mem.text
              ? mem.text
              : '（本章尚在开头，暂无更早前情。）'
            : ''
          const messages = buildInlineMessages({
            system,
            bookTitle: c.bookTitle,
            chapterTitle: c.chapterTitle,
            context: c.context,
            memoryText,
            styleBlock: t.styleBlock,
          })
          let rec
          try {
            const r = await callChat(ai, {
              messages,
              temperature: args.temperature,
              maxTokens: args.maxTokens,
              retries: args.retries,
              timeoutMs: args.timeoutMs,
              label: `${t.group}#${t.cutId}`,
            })
            rec = scorePrediction({
              pred: r.text,
              actual: c.actual,
              latencyMs: r.latencyMs,
              error: '',
              raw: r.text,
              finishReason: r.finishReason,
              usage: r.usage,
              attempts: r.attempts,
            })
          } catch (err) {
            const msg = String(err.message || err)
            if (err.fatal) fatalError = msg
            rec = scorePrediction({ pred: '', actual: c.actual, latencyMs: 0, error: msg, raw: '', finishReason: '', usage: {}, attempts: 0 })
          }
          state.predictions[`${t.cutId}|${t.group}`] = rec
          await saveCheckpoint()
        }
      } catch (err) {
        // 避免一个任务异常拖垮整池
        if (t.type === 'predict') {
          const c = cuts.find((x) => x.id === t.cutId)
          state.predictions[`${t.cutId}|${t.group}`] = scorePrediction({
            pred: '',
            actual: c.actual,
            latencyMs: 0,
            error: String(err.message || err),
            raw: '',
            finishReason: '',
            usage: {},
            attempts: 0,
          })
        }
      }
    },
    (done, total, my) => {
      const t = tasks[my]
      const label = t.type === 'memory' ? `记忆#${t.cutId}` : `${t.group}#${t.cutId}`
      if (done % 5 === 0 || done === total) console.log(`  [${done}/${total}] 最近完成：${label}${fatalError ? '（致命错误：' + fatalError + '）' : ''}`)
    },
  )

  // 汇总
  const predictions = []
  for (const c of cuts) {
    for (const g of args.groups) {
      const key = `${c.id}|${g}`
      if (!state.predictions[key]) {
        state.predictions[key] = scorePrediction({ pred: '', actual: c.actual, latencyMs: 0, error: '未执行（致命错误中止）', raw: '', finishReason: '', usage: {}, attempts: 0 })
      }
      predictions.push({ cutId: c.id, group: g, chapterTitle: c.chapterTitle, cut: c.cut, ...state.predictions[key] })
    }
  }
  const summaries = {}
  const byChapter = {}
  for (const g of args.groups) {
    summaries[g] = summarize(predictions.filter((p) => p.group === g))
  }
  for (const k of kept) {
    byChapter[k.chapterTitle] = {}
    for (const g of args.groups) {
      byChapter[k.chapterTitle][g] = summarize(predictions.filter((p) => p.group === g && p.chapterTitle === k.chapterTitle))
    }
  }

  const summaryOut = {
    ...state.config,
    chapters: state.chapters,
    cuts: cuts.map((c) => ({
      id: c.id,
      chapterTitle: c.chapterTitle,
      cut: c.cut,
      memorySourceChars: c.memorySourceChars,
      needsMemorySummary: c.needsMemorySummary,
      exemplarCount: c.exemplars.length,
      actualLength: c.actual.length,
    })),
    memory: Object.fromEntries(Object.entries(state.memory).map(([k, v]) => [k, { chars: (v.text || '').length, error: v.error || '' }])),
    summaries,
    byChapter,
    fatalError,
    totals: {
      calls: tasks.length,
      promptTokens: Object.values(summaries).reduce((a, s) => a + s.usage.prompt, 0),
      completionTokens: Object.values(summaries).reduce((a, s) => a + s.usage.completion, 0),
    },
  }
  await fsp.writeFile(path.join(args.outDir, `summary-${tag}.json`), JSON.stringify(summaryOut, null, 2), 'utf8')
  await fsp.writeFile(path.join(args.outDir, `full-${tag}.json`), JSON.stringify({ ...state, cuts, exemplars: cuts.map((c) => ({ id: c.id, exemplars: c.exemplars })) }, null, 2), 'utf8')

  console.log('\n================ 汇总 ================')
  console.log(fmtSummaryTable(args.groups, summaries))
  console.log('\n分组差值（相对 baseline）：')
  if (summaries.baseline && summaries.baseline.n) {
    const b = summaries.baseline
    for (const g of args.groups.filter((x) => x !== 'baseline')) {
      const s = summaries[g]
      console.log(
        `  ${g} - baseline：hit4 ${(s.hit4Pct - b.hit4Pct >= 0 ? '+' : '') + (s.hit4Pct - b.hit4Pct).toFixed(1)}pt，` +
          `hit8 ${(s.hit8Pct - b.hit8Pct >= 0 ? '+' : '') + (s.hit8Pct - b.hit8Pct).toFixed(1)}pt，` +
          `avgLcp ${(s.avgLcpAll - b.avgLcpAll >= 0 ? '+' : '') + (s.avgLcpAll - b.avgLcpAll).toFixed(2)}，` +
          `Dice ${(s.diceMean - b.diceMean >= 0 ? '+' : '') + (s.diceMean - b.diceMean).toFixed(3)}`,
      )
    }
  }
  if (fatalError) console.log(`\n致命错误：${fatalError}`)
  console.log(`\n完整结果（含原文）：${path.join(args.outDir, `full-${tag}.json`)}`)
  console.log(`汇总（不含原文）：${path.join(args.outDir, `summary-${tag}.json`)}`)

  // 生成带原文的本地可读报告（已被 .gitignore 忽略）；同时生成脱敏摘要 Markdown 供 docs 引用
  const md = []
  md.push(`# 离线回放实测结果（${tag}）`)
  md.push('')
  md.push(`- 时间：${state.config.createdAt}`)
  md.push(`- 模型：${ai.provider} / ${ai.model}；temperature=${args.temperature}；max_tokens=${args.maxTokens}`)
  md.push(`- 切点：${cuts.length} 个；前文窗口 ${args.contextChars} 字；组：${args.groups.join(' / ')}`)
  md.push(`- 章节：${kept.map((k) => `《${k.bookTitle}》${k.chapterTitle}（${k.content.length} 字）`).join('；')}`)
  md.push(`- 调用：${summaryOut.totals.calls} 次；tokens 输入 ${summaryOut.totals.promptTokens} / 输出 ${summaryOut.totals.completionTokens}`)
  md.push('')
  md.push('## 汇总')
  md.push('')
  md.push(fmtSummaryTable(args.groups, summaries))
  md.push('')
  md.push('## 逐切点明细（含原文，仅本地）')
  for (const c of cuts) {
    md.push('')
    md.push(`### 切点 ${c.id}｜${c.chapterTitle} @${c.cut}`)
    md.push(`- 真实后文 30 字：${c.actual}`)
    md.push(`- 前文末尾：…${c.context.slice(-60)}`)
    for (const g of args.groups) {
      const p = state.predictions[`${c.id}|${g}`]
      md.push(`- [${g}] LCP=${p.lcp} hit4=${p.hit4 ? 'Y' : 'N'} dice=${p.dice.toFixed(2)} len=${p.predLen}${p.error ? ' 错误=' + p.error : ''}｜${p.pred || '（空）'}`)
    }
  }
  await fsp.writeFile(path.join(args.outDir, `report-${tag}.md`), md.join('\n'), 'utf8')
  console.log(`可读报告（含原文）：${path.join(args.outDir, `report-${tag}.md`)}`)
}

main().catch((err) => {
  console.error('\n运行失败：', err && err.stack ? err.stack : err)
  process.exit(1)
})
