#!/usr/bin/env node
/**
 * 内联幽灵文字 · B 轮人工盲评样本生成器
 *
 * 从已有回放结果（免费模型 glm-4-flash 多轮 / 20 切点扩展集 + glm-4.7-flash）中
 * 分层抽取 30 条「前文 + 候选」，隐藏模型 / 组别 / 轮次 / 切点编号，打乱顺序，
 * 生成离线评分页 out/review-30.html（双击即可在浏览器打开，无需联网）与密钥文件
 * out/review-30-key.json（用于评分回传后的统计，含原文，均不提交 git）。
 *
 * 用法：node scripts/ghost-inline-eval/review.mjs [--n 30] [--seed 20261219]
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(__dirname, 'out')

function parseArgs(argv) {
  const out = { n: 30, seed: 20261219, prefix: 'review-30' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--n') out.n = Number(argv[++i])
    else if (a === '--seed') out.seed = Number(argv[++i])
    else if (a === '--prefix') out.prefix = argv[++i]
    else throw new Error(`未知参数：${a}`)
  }
  if (!Number.isFinite(out.n) || out.n < 4) throw new Error('--n 需 ≥ 4')
  return out
}
function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}
function shuffle(arr, rand) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const files = fs.existsSync(OUT) ? fs.readdirSync(OUT).sort() : []
const latest = (re) => {
  const hit = files.filter((f) => re.test(f))
  return hit.length ? path.join(OUT, hit[hit.length - 1]) : ''
}

function poolFrom(file, modelLabel) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'))
  const groups = d.config.groups || ['baseline', 'memory', 'style', 'all']
  const items = []
  for (const cut of d.cuts || []) {
    for (const g of groups) {
      const p = d.predictions[`${cut.id}|${g}`]
      if (!p || p.error || p.empty) continue
      const text = String(p.pred || '').trim()
      if (!text) continue
      items.push({
        model: modelLabel,
        run: d.config.tag,
        group: g,
        cutKey: `${cut.chapterTitle}@${cut.cut}`,
        cutId: cut.id,
        cut: cut.cut,
        chapterTitle: cut.chapterTitle,
        context: String(cut.context || ''),
        text,
      })
    }
  }
  return items
}

function briefContext(ctx, max = 170) {
  const s = String(ctx || '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim()
  if (s.length <= max) return s
  let tail = s.slice(-max)
  // 从下一个句读 / 换行处开始，避免截到半个词
  const m = tail.match(/^[^。！？…\n]*[。！？…\n]/)
  if (m && tail.length - m[0].length >= max - 60) tail = tail.slice(m[0].length)
  return '…' + tail.replace(/^[，、；：\s]+/, '')
}

function allocateQuota(n) {
  // 模型配额（免费 glm-4-flash 与 glm-4.7-flash），组别在模型内尽量均衡
  const flashTotal = Math.min(n, Math.max(4, Math.round(n * 0.6)))
  const f47Total = n - flashTotal
  const split = (total, preferred) => {
    const groups = ['baseline', 'memory', 'style', 'all']
    const out = Object.fromEntries(groups.map((g) => [g, 0]))
    let left = total
    // 先按 preferred 比例向下取整，再把余数按顺序分配
    const base = groups.map((g) => Math.floor(total * preferred[g]))
    groups.forEach((g, i) => {
      out[g] = base[i]
      left -= base[i]
    })
    let i = 0
    while (left > 0) {
      out[groups[i % groups.length]]++
      left--
      i++
    }
    return out
  }
  const flash = split(flashTotal, { baseline: 0.28, memory: 0.22, style: 0.28, all: 0.22 })
  const f47 = split(f47Total, { baseline: 0.25, memory: 0.25, style: 0.25, all: 0.25 })
  return { flash, f47 }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const rand = rng(args.seed)
  const flashFiles = [
    latest(/^full-full1-\d+-\d+\.json$/),
    latest(/^full-br2-\d+-\d+\.json$/),
    latest(/^full-br3-\d+-\d+\.json$/),
    latest(/^full-b10-\d+-\d+\.json$/),
  ].filter(Boolean)
  const f47Files = [latest(/^full-full47c-\d+-\d+\.json$/)].filter(Boolean)
  if (!flashFiles.length) throw new Error('找不到 glm-4-flash 的 full-*.json 结果')
  const poolFlash = flashFiles.flatMap((f) => poolFrom(f, 'glm-4-flash'))
  const pool47 = f47Files.flatMap((f) => poolFrom(f, 'glm-4.7-flash'))
  const quota = allocateQuota(args.n)
  console.log(`候选池：glm-4-flash ${poolFlash.length} 条（${flashFiles.length} 份结果）；glm-4.7-flash ${pool47.length} 条`)
  console.log('配额：', JSON.stringify(quota))

  const usage = new Map() // cutKey -> 被抽中次数
  const usedTexts = new Set()
  function draw(pool, quotas, model) {
    const out = []
    for (const g of ['baseline', 'memory', 'style', 'all']) {
      let need = quotas[g]
      let cands = shuffle(pool.filter((x) => x.group === g), rand)
      while (need > 0) {
        // 优先：文本未出现过 + 该前文切点使用次数最少
        const fresh = cands.filter((x) => !usedTexts.has(x.text))
        if (!fresh.length) break
        const minUse = Math.min(...fresh.map((x) => usage.get(x.cutKey) || 0))
        const best = fresh.filter((x) => (usage.get(x.cutKey) || 0) === minUse)
        const pick = best[Math.floor(rand() * best.length)]
        out.push({ ...pick, model })
        usedTexts.add(pick.text)
        usage.set(pick.cutKey, (usage.get(pick.cutKey) || 0) + 1)
        cands = cands.filter((x) => x !== pick)
        need--
      }
      if (need > 0) console.warn(`警告：${model} / ${g} 候选不足，缺 ${need} 条`)
    }
    return out
  }
  const picked = [...draw(poolFlash, quota.flash, 'glm-4-flash'), ...draw(pool47, quota.f47, 'glm-4.7-flash')]
  const ordered = shuffle(picked, rand)
  const items = ordered.map((x, i) => ({ ...x, id: `R${String(i + 1).padStart(2, '0')}` }))
  console.log(`抽样完成：${items.length} 条；不同切点 ${new Set(items.map((x) => x.cutKey)).size} 个；` + `模型分布 ${JSON.stringify(items.reduce((a, x) => ((a[x.model] = (a[x.model] || 0) + 1), a), {}))}；` + `组别分布 ${JSON.stringify(items.reduce((a, x) => ((a[x.group] = (a[x.group] || 0) + 1), a), {}))}`)

  const key = items.map((x) => ({
    id: x.id,
    model: x.model,
    group: x.group,
    run: x.run,
    cutKey: x.cutKey,
    cutId: x.cutId,
    cut: x.cut,
    chapterTitle: x.chapterTitle,
    text: x.text,
  }))
  const pageItems = items.map((x) => ({ id: x.id, context: briefContext(x.context), candidate: x.text }))

  const html = buildHtml(pageItems)
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
  const htmlPath = path.join(OUT, `${args.prefix}.html`)
  const keyPath = path.join(OUT, `${args.prefix}-key.json`)
  const dataPath = path.join(OUT, `${args.prefix}-data.json`)
  await fsp.writeFile(htmlPath, html, 'utf8')
  await fsp.writeFile(keyPath, JSON.stringify({ createdAt: new Date().toISOString(), seed: args.seed, count: key.length, items: key }, null, 2), 'utf8')
  await fsp.writeFile(dataPath, JSON.stringify({ createdAt: new Date().toISOString(), count: pageItems.length, items: pageItems }, null, 2), 'utf8')
  console.log(`评分页：${htmlPath}\n密钥：${keyPath}\n页面数据：${dataPath}`)
}

function buildHtml(items) {
  const json = JSON.stringify(items).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>候选补全人工盲评 · 30 条</title>
<style>
  :root { --bg:#f4f2ec; --paper:#fffdf8; --ink:#23211d; --dim:#7a756a; --line:#e2dccf; --accent:#8a5a2b; --soft:#f3ead9; --ok:#2f7d55; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family: "Microsoft YaHei","PingFang SC",system-ui,sans-serif; line-height:1.7; }
  .wrap { max-width: 880px; margin: 0 auto; padding: 20px 16px 80px; }
  header { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; margin-bottom:14px; }
  h1 { font-size: 19px; margin:0 0 4px; letter-spacing:.02em; }
  .sub { color: var(--dim); font-size: 12px; }
  .progress { font-size: 12px; color: var(--dim); min-width: 150px; text-align:right; }
  .bar { height: 5px; background: var(--line); border-radius: 99px; overflow:hidden; margin-top:5px; }
  .bar i { display:block; height:100%; width:0; background: var(--accent); transition: width .2s; }
  .help { background: var(--paper); border:1px solid var(--line); border-radius: 10px; padding: 12px 14px; font-size: 12.5px; color:#4d483f; margin-bottom: 14px; }
  .help summary { cursor:pointer; font-weight:600; color: var(--ink); }
  .help ul { margin: 8px 0 0; padding-left: 18px; }
  .help li { margin: 3px 0; }
  .card { background: var(--paper); border:1px solid var(--line); border-radius: 12px; padding: 18px 20px 16px; box-shadow: 0 6px 20px rgba(60,45,20,.06); }
  .meta { display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; font-size: 12px; color: var(--dim); margin-bottom: 12px; }
  .idx { font-weight: 700; color: var(--accent); font-size: 13px; }
  .label { font-size: 11.5px; color: var(--dim); letter-spacing:.08em; margin: 10px 0 4px; }
  .ctx { font-size: 14px; color:#3d3a33; background:#f7f3ea; border-left: 3px solid #d9cfba; padding: 9px 12px; border-radius: 4px; white-space: pre-wrap; word-break: break-word; max-height: 190px; overflow:auto; }
  .cand { font-size: 19px; line-height: 1.8; padding: 10px 12px; border:1px dashed #d9cfba; border-radius: 6px; background:#fffefb; white-space: pre-wrap; word-break: break-word; }
  .cand::before { content:"「"; color:#b9ae99; }
  .cand::after { content:"」"; color:#b9ae99; }
  .scores { display:flex; gap:8px; margin-top: 16px; flex-wrap: wrap; }
  .score-btn { flex:1 1 120px; display:flex; flex-direction:column; align-items:flex-start; gap:1px; border:1px solid var(--line); background:#fff; border-radius: 9px; padding: 9px 11px; cursor:pointer; transition:.12s; color:var(--ink); font-family:inherit; }
  .score-btn b { font-size: 15px; }
  .score-btn span { font-size: 11px; color: var(--dim); line-height:1.35; }
  .score-btn:hover { border-color: var(--accent); background: var(--soft); }
  .score-btn.picked { border-color: var(--accent); background: var(--soft); box-shadow: inset 0 0 0 1px var(--accent); }
  .score-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  input.note { width:100%; margin-top: 12px; padding: 8px 10px; border:1px solid var(--line); border-radius: 7px; font: inherit; font-size: 13px; background:#fff; color:var(--ink); }
  .nav { display:flex; align-items:center; justify-content:space-between; margin-top: 14px; gap: 10px; flex-wrap: wrap; }
  .nav .hint { font-size: 11.5px; color: var(--dim); }
  button.plain { border:1px solid var(--line); background:#fff; color:var(--ink); padding: 6px 12px; border-radius: 7px; cursor:pointer; font: inherit; font-size: 12.5px; }
  button.plain:hover { border-color: var(--accent); }
  button.plain:disabled { opacity:.45; cursor: default; }
  .done { display:none; background: var(--paper); border:1px solid var(--line); border-radius: 12px; padding: 18px 20px; margin-top: 16px; }
  .done.show { display:block; }
  .done h2 { margin: 0 0 6px; font-size: 16px; color: var(--ok); }
  .done p { margin: 4px 0 10px; font-size: 13px; color:#4d483f; }
  .export-row { display:flex; gap:8px; flex-wrap: wrap; margin: 8px 0; }
  textarea#exportBox { width:100%; height: 150px; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; padding: 8px; border:1px solid var(--line); border-radius: 7px; background:#fff; color:#23211d; }
  .footer { margin-top: 14px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; font-size:12px; color:var(--dim); }
  .toast { position: fixed; left:50%; bottom: 26px; transform: translateX(-50%); background:#2b2822; color:#fff; padding: 7px 14px; border-radius: 99px; font-size: 12.5px; opacity:0; pointer-events:none; transition:.2s; }
  .toast.show { opacity:.94; }
  @media (max-width: 600px) { .score-btn { flex-basis: 46%; } .cand { font-size: 17px; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>候选补全人工盲评</h1>
      <div class="sub">共 ${items.length} 条 · 匿名随机顺序 · 约 3–5 分钟</div>
    </div>
    <div class="progress">
      <span id="progText">0 / ${items.length} 已评</span>
      <div class="bar"><i id="bar"></i></div>
    </div>
  </header>

  <details class="help" open>
    <summary>怎么评（点开看评分口径）</summary>
    <ul>
      <li>每条给出<b>一段前文</b>与<b>一条候选文字</b>（候选紧接前文之后，模拟打字时弹出的补全提示）。</li>
      <li>请按<b>可采纳度</b>打 1–5 分：<b>1</b> 完全不可用；<b>2</b> 很勉强；<b>3</b> 一般，能用但得大改；<b>4</b> 可用，小改即可；<b>5</b> 可直接按 Tab 采纳。</li>
      <li>候选来自不同设置组合，已隐藏来源并随机打乱；请<b>逐条独立判断</b>，只以「作为作者，我愿不愿意用这句」为准。</li>
      <li>键盘 <b>1–5</b> 打分并自动进入下一条；<b>← / →</b> 切换；备注可留可不留。</li>
      <li>评分自动保存在本机浏览器；全部评完后点页面底部「导出结果」，把 JSON 文本发回即可。请放心：页面不含原文以外的任何信息。</li>
    </ul>
  </details>

  <section class="card" id="card" aria-live="polite">
    <div class="meta">
      <span class="idx" id="idx">第 1 条</span>
      <span id="stateText"></span>
    </div>
    <div class="label">前文（节选，末尾即光标位置）</div>
    <div class="ctx" id="ctx"></div>
    <div class="label">候选（紧接前文之后）</div>
    <div class="cand" id="cand"></div>
    <div class="scores" id="scores" role="group" aria-label="可采纳度评分"></div>
    <input class="note" id="note" maxlength="160" placeholder="备注（可选）：为什么给这个分？例如“太像总结句 / 用词很贴 / 人物名错了”" />
    <div class="nav">
      <button class="plain" id="prev">← 上一条</button>
      <span class="hint">键盘 1–5 打分 · ← → 切换</span>
      <button class="plain" id="next">下一条 →</button>
    </div>
  </section>

  <section class="done" id="done">
    <h2>已完成全部 ${items.length} 条评分</h2>
    <p>请点击下面按钮生成结果，把文本框里的 JSON 内容发回给助手（或下载 JSON 文件后发送）。</p>
    <div class="export-row">
      <button class="plain" id="btnBuild">生成 / 刷新结果 JSON</button>
      <button class="plain" id="btnCopy">复制 JSON</button>
      <button class="plain" id="btnDownload">下载 JSON</button>
      <button class="plain" id="btnReset">清空重评</button>
    </div>
    <textarea id="exportBox" readonly placeholder="点击「生成 / 刷新结果 JSON」后显示在这里"></textarea>
  </section>

  <div class="footer">
    <span id="saveHint">进度自动保存在本机浏览器</span>
    <span>
      <button class="plain" id="btnExportEarly" type="button">提前导出已评结果</button>
    </span>
  </div>
</div>
<div class="toast" id="toast"></div>

<script>
const ITEMS = ${json};
const STORE_KEY = 'inkforge.ghostReview.v2';
const LABELS = {
  1: ['完全不可用', '接不上 / 跑题 / 明显错误'],
  2: ['很勉强', '勉强成句，但得大改'],
  3: ['一般', '能用，但要重写不少'],
  4: ['可用', '小改即可，有意愿用'],
  5: ['可直接采纳', '像作者自己写的下一句'],
};
let state = { scores: {}, idx: 0 };
try {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw) { const p = JSON.parse(raw); if (p && typeof p === 'object' && p.scores) state = { scores: p.scores || {}, idx: Math.min(ITEMS.length - 1, Math.max(0, Number(p.idx) || 0)) }; }
} catch (e) {}
const $ = (id) => document.getElementById(id);
let toastTimer = 0;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 1800); }
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {} }
function answeredCount() { return ITEMS.filter((it) => state.scores[it.id] && state.scores[it.id].score).length; }
function renderScores(item) {
  const box = $('scores'); box.innerHTML = '';
  const cur = state.scores[item.id] ? state.scores[item.id].score : 0;
  for (let s = 1; s <= 5; s++) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'score-btn' + (cur === s ? ' picked' : '');
    b.dataset.score = String(s);
    b.innerHTML = '<b>' + s + ' 分 · ' + LABELS[s][0] + '</b><span>' + LABELS[s][1] + '</span>';
    b.addEventListener('click', () => rate(s));
    box.appendChild(b);
  }
}
function render() {
  const item = ITEMS[state.idx];
  $('idx').textContent = '第 ' + (state.idx + 1) + ' / ' + ITEMS.length + ' 条';
  $('ctx').textContent = item.context || '（无前文）';
  $('cand').textContent = item.candidate;
  $('note').value = (state.scores[item.id] && state.scores[item.id].note) || '';
  const cur = state.scores[item.id];
  $('stateText').textContent = cur && cur.score ? '本条已评：' + cur.score + ' 分' : '尚未评分';
  renderScores(item);
  const n = answeredCount();
  $('progText').textContent = n + ' / ' + ITEMS.length + ' 已评';
  $('bar').style.width = (ITEMS.length ? (n / ITEMS.length) * 100 : 0) + '%';
  $('prev').disabled = state.idx <= 0;
  $('next').disabled = state.idx >= ITEMS.length - 1;
  $('done').classList.toggle('show', n === ITEMS.length);
  save();
}
function rate(score) {
  const item = ITEMS[state.idx];
  const prev = state.scores[item.id] || {};
  state.scores[item.id] = { score, note: $('note').value.trim() || '' };
  render();
  if (answeredCount() === ITEMS.length) { toast('全部评完，可在下方生成结果'); return; }
  if (state.idx < ITEMS.length - 1) { setTimeout(() => { if (state.scores[item.id] && state.scores[item.id].score === score) move(1); }, 160); }
}
function move(d) {
  const ni = Math.min(ITEMS.length - 1, Math.max(0, state.idx + d));
  if (ni !== state.idx) { state.idx = ni; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
}
$('note').addEventListener('input', () => {
  const item = ITEMS[state.idx];
  if (state.scores[item.id]) { state.scores[item.id].note = $('note').value.trim(); save(); }
});
$('prev').addEventListener('click', () => move(-1));
$('next').addEventListener('click', () => move(1));
document.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key >= '1' && e.key <= '5') { e.preventDefault(); rate(Number(e.key)); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
});
function buildResult() {
  const scores = ITEMS.map((it) => { const v = state.scores[it.id]; return { id: it.id, score: v && v.score ? v.score : null, note: (v && v.note) || '' }; });
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), total: ITEMS.length, answered: answeredCount(), scores }, null, 2);
}
function showExport() {
  const box = $('exportBox');
  box.value = buildResult();
  box.focus(); box.select();
  try { const r = box.setSelectionRange; r && box.setSelectionRange(0, box.value.length); } catch (e) {}
}
$('btnBuild').addEventListener('click', () => { showExport(); $('done').scrollIntoView({ behavior: 'smooth', block: 'start' }); toast('已生成结果 JSON'); });
$('btnExportEarly').addEventListener('click', () => { showExport(); $('done').classList.add('show'); if (answeredCount() < ITEMS.length) toast('未评完也可以先导出（当前已评 ' + answeredCount() + ' / ' + ITEMS.length + '）'); });
$('btnCopy').addEventListener('click', async () => {
  if (!$('exportBox').value) showExport();
  try { await navigator.clipboard.writeText($('exportBox').value); toast('已复制到剪贴板'); }
  catch (e) { $('exportBox').focus(); $('exportBox').select(); toast('已选中文本，请按 Ctrl+C 复制'); }
});
$('btnDownload').addEventListener('click', () => {
  if (!$('exportBox').value) showExport();
  try {
    const blob = new Blob([$('exportBox').value], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'review-30-scores.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已触发下载 review-30-scores.json');
  } catch (e) { toast('下载不可用，请复制文本框内容'); }
});
$('btnReset').addEventListener('click', () => {
  if (!confirm('确定清空全部评分并从头开始？')) return;
  state = { scores: {}, idx: 0 }; save(); render(); toast('已清空');
});
render();
</script>
</body>
</html>
`
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
