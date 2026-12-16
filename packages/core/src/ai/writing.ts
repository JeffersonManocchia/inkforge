/**
 * AI 写作能力的提示词与输出清洗（纯函数）：
 * - 节点完成度核对（配合 outline/nodeEval 的分批与证据校验）
 * - 全章润色 / 选区局部润色
 * - 取名器 AI 取名（遵循本地分类与子分类规则）
 */
import type { ChatMessage } from './chat.js'
import type { StoryNode, StoryNodeKeyPoint } from '../types.js'
import type { NodeEvalBatch } from '../outline/nodeEval.js'
import { extractJsonFromAiText } from '../outline/nodeEval.js'
import { getCategory, getSubCategory } from '../names/catalog.js'
import type { GeneratedName, NameCategoryId, NamePart } from '../names/generator.js'

// ------------------------------------------------------------------ 节点核对

export function buildNodeEvalMessages(
  node: Pick<StoryNode, 'title' | 'summary' | 'keyPoints'>,
  batch: NodeEvalBatch,
  batchCount = 1
): ChatMessage[] {
  const system = [
    '你是一名严谨的中文小说编辑，负责核对「小说节点」的重要剧情是否已经真正写进正文。',
    '必须遵守：',
    '1. 只根据提供的【正文片段】判断，不使用片段之外的知识，不脑补。',
    '2. 对每个重要内容逐项判断：正文是否已经用叙述、对话或动作真正写出该情节；只是计划、打算、做梦、假设、转述标题不算命中。',
    '3. 每个重要内容都必须返回一项，keyPointId 原样使用给定 ID，不得编造或漏项。',
    '4. matched=true 时必须给出 evidence：从正文中逐字复制的连续原文摘录（不超过 80 字，不得改写、不得拼接、不得加省略号、不得带章节标题）；找不到原文摘录就填 matched=false、evidence=""。',
    '5. confidence 为 0~1 的小数（把握程度）；reason 用 20 字以内说明依据。',
    '6. 只输出一个 JSON 对象，不要 Markdown、不要代码块、不要任何额外解释。',
    '输出格式：{"results":[{"keyPointId":"kp_xxx","matched":true,"confidence":0.9,"evidence":"原文摘录","reason":"简短理由"}]}',
  ].join('\n')
  const kpLines = node.keyPoints
    .map((kp, i) => `${i + 1}. [${kp.id}] ${kp.text}`)
    .join('\n')
  const summary = (node.summary || '').trim().slice(0, 800)
  const user = [
    `节点标题：${node.title || '未命名节点'}`,
    summary ? `节点细纲（仅供参考，判断只依据正文）：${summary}` : '节点细纲：（未填写）',
    `需要核对的重要内容（共 ${node.keyPoints.length} 项）：`,
    kpLines || '（无）',
    '',
    `【正文片段】第 ${batch.index} 批 / 共 ${batchCount} 批，约 ${batch.chars} 字：`,
    batch.text,
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

// ------------------------------------------------------------------ 润色

export interface PolishPromptOptions {
  mode: 'chapter' | 'selection'
  /** 仅局部润色时提供：选中文字前后的正文，用于保持衔接（不会输出） */
  context?: string
}

export function buildPolishMessages(original: string, opts: PolishPromptOptions): ChatMessage[] {
  const system = [
    '你是专业的中文小说文字编辑，擅长在不改变作者原意的前提下做润色。必须遵守：',
    '1. 保留情节、人物、对话含义、人称、时态、视角与每段大意，不新增或删减剧情，不改变结局。',
    '2. 修正语病、错别字、标点与重复用词，改善节奏、画面感与衔接；不要炫技，不要改成另一种文风。',
    '3. 保留原文段落换行（每段一行）；不要添加标题、注释、总结、序号或 Markdown。',
    '4. 只输出润色后的文字本身。若原文已经足够好，可只做极少修改或原样返回。',
  ].join('\n')
  const text = (original || '').replace(/\r\n/g, '\n')
  let user: string
  if (opts.mode === 'selection') {
    const ctx = (opts.context || '').trim().slice(0, 1200)
    user = [
      ctx
        ? `以下是章节上下文（仅供参考，不要润色或输出）：\n"""${ctx}"""\n`
        : '',
      '请只润色下面的【选中文字】，保持与上下文衔接自然、篇幅大致相当，并且只输出润色后的选中文字：',
      `"""${text.replace(/"""/g, '”””')}"""`,
    ]
      .filter(Boolean)
      .join('\n')
  } else {
    user = `请润色以下整章正文（保持段落结构，只输出润色后的整章正文）：\n\n${text}`
  }
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

/** 清洗润色输出：去掉整段代码块围栏与「润色后：」之类的前缀，统一换行。 */
export function cleanPolishOutput(raw: string): string {
  let s = (raw || '').trim()
  const fence = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n```\s*$/.exec(s)
  if (fence) s = fence[1].trim()
  s = s.replace(/^(?:润色后(?:的)?(?:正文|文字|版本|选中文字|内容)?|润色稿|修改后(?:的)?(?:正文|文字)?)[:：]\s*/, '')
  return s.replace(/\r\n/g, '\n').trim()
}

// ------------------------------------------------------------------ AI 取名

export interface AiNamingParams {
  category: string
  subCategory?: string
  count: number
  /** 本地已生成 / 已展示的名字，AI 结果需避开 */
  existing?: string[]
  /** 本地同一批名字示例，给 AI 对齐风格（可选） */
  examples?: string[]
}

const CATEGORY_NAME_RULES: Record<string, string> = {
  person: '中文人名：1 字姓 + 1~2 字名（如「林晚」「沈清河」），符合子分类的性别与气质；姓氏与名搭配自然，不要复姓，不要生僻到难以认读的字。',
  'place-cn': '中国风地名：2~5 字，由意象前缀 + 地理通名（州/城/山/河/关/泽/峰/谷等）构成，贴合子分类（古风 / 仙侠 / 现代城邑），避免直接使用真实地名。',
  'place-other': '异域（西幻）地名音译：2~5 个汉字，可含间隔号「·」，音韵开阔有异域感，贴合子分类（城邦 / 山海）。',
  'place-universe': '宇宙天体名：2~6 字，星宿/星官/神兽意象 + 天体类型（星/行星/星系/星云/星座等），宏大而有辨识度。',
  'faction-east': '东方势力名：2~6 字，意象名 + 类型后缀（宗/门/派/阁/殿/盟/教/世家/王朝等），贴合子分类（宗门 / 帮教盟会 / 世家 / 皇朝）。',
  'faction-west': '西方势力名：2~7 个汉字（可含间隔号「·」），意象前缀 + 类型词（教廷/圣殿/公会/学院/王国/骑士团等），贴合子分类。',
  art: '招式 / 功法 / 秘籍名：2~6 个汉字，有意境或气势，贴合子分类（功法 / 心法 / 武技 / 灵技 / 魔法）的常见命名套路。',
  equipment: '装备 / 道具名：2~6 个汉字，由材质/意象 + 功效/器物构成，贴合子分类（丹药 / 符箓 / 阵法 / 法宝 / 热兵器 / 冷兵器）。',
  treasure: '天材地宝名：2~5 个汉字，由药性/矿脉/火种意象 + 类型字构成，贴合子分类（灵药灵植 / 灵矿晶石 / 异火）。',
}

export function buildAiNamingMessages(p: AiNamingParams): ChatMessage[] {
  const cat = getCategory(p.category)
  const sub = getSubCategory(cat.id, p.subCategory)
  const count = Math.max(1, Math.min(12, Math.floor(p.count || 6)))
  const rule = CATEGORY_NAME_RULES[cat.id] || '符合该分类命名习惯的中文名字，2~6 字。'
  const system = [
    '你是中文网络小说的取名助手，请严格按照给定的分类与规则生成名字，并为每个名字写出逐段释义与整体寓意。',
    '硬性要求：',
    '1. 只使用中文汉字（仅「其他地名 / 西方势力」允许间隔号「·」），不得出现字母、数字、标点、空格、引号。',
    `2. 分类规则：${rule}`,
    `3. 必须贴合子分类「${sub.label}」：${sub.hint || cat.hint}。`,
    `4. 恰好生成 ${count} 个名字，彼此不重复，且不要与「已有名字」重复。`,
    '5. summary 为整体寓意（20~60 字）；parts 为逐段拆解（每段 text 为名字中的一段原文，role 为「姓氏 / 名 / 意象 / 通名」等角色，note 为该段的字义或意象说明 8~30 字）。',
    '6. 只输出一个 JSON 对象，不要 Markdown、不要代码块、不要解释。格式：',
    '{"names":[{"name":"名字","summary":"整体寓意","parts":[{"text":"片段","role":"角色","note":"释义"}]}]}',
  ].join('\n')
  const lines = [
    `主分类：${cat.label}（${cat.hint}）`,
    `子分类：${sub.label}（${sub.hint || cat.hint}）`,
    `数量：${count} 个`,
  ]
  if (p.examples?.length) lines.push(`本地同批名字示例（仅用于对齐风格，不要重复）：${p.examples.slice(0, 6).join('、')}`)
  if (p.existing?.length) lines.push(`已有名字（不要重复）：${p.existing.slice(0, 24).join('、')}`)
  lines.push('请生成并按要求输出 JSON。')
  return [
    { role: 'system', content: system },
    { role: 'user', content: lines.join('\n') },
  ]
}

export interface ParseAiNamesParams {
  category: string
  subCategory?: string
  existing?: string[]
  count?: number
}

/** 解析 AI 取名 JSON，转成与本地取名器一致的 GeneratedName（含逐段释义与整体寓意）。 */
export function parseAiNames(raw: string, params: ParseAiNamesParams): GeneratedName[] {
  const data = extractJsonFromAiText(raw)
  let list: unknown[] = []
  if (Array.isArray(data)) list = data
  else if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    if (Array.isArray(o.names)) list = o.names
    else if (Array.isArray(o.results)) list = o.results
    else if (Array.isArray(o.items)) list = o.items
  }
  const cat = getCategory(params.category)
  const sub = getSubCategory(cat.id, params.subCategory)
  const seen = new Set((params.existing ?? []).map((s) => s.trim()))
  const limit = Math.max(1, Math.min(12, params.count ?? 12))
  const out: GeneratedName[] = []
  for (const item of list) {
    if (out.length >= limit) break
    const o: Record<string, unknown> =
      typeof item === 'string' ? { name: item } : item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    const nameRaw = o.name ?? o.full ?? o.title ?? o.word
    const name = typeof nameRaw === 'string' ? nameRaw.trim().slice(0, 16) : ''
    if (!name || /\s/.test(name) || seen.has(name)) continue
    // 禁止字母/数字/常见标点（允许间隔号）
    if (/[A-Za-z0-9!-/:-@[-`{-~，。！？、；：""'']/.test(name)) continue
    seen.add(name)
    const summaryRaw = o.summary ?? o.meaning ?? o.desc ?? o.description
    let summary = typeof summaryRaw === 'string' ? summaryRaw.trim().slice(0, 200) : ''
    const parts: NamePart[] = []
    if (Array.isArray(o.parts)) {
      for (const pr of o.parts.slice(0, 6)) {
        if (typeof pr === 'string' && pr.trim()) {
          parts.push({ text: pr.trim(), role: '释义', note: '' })
        } else if (pr && typeof pr === 'object') {
          const r = pr as Record<string, unknown>
          const text = typeof r.text === 'string' ? r.text.trim() : ''
          if (!text) continue
          parts.push({
            text,
            role: typeof r.role === 'string' && r.role.trim() ? r.role.trim() : '释义',
            note: typeof r.note === 'string' ? r.note.trim() : typeof r.meaning === 'string' ? r.meaning.trim() : '',
          })
        }
      }
    }
    if (!parts.length) parts.push({ text: name, role: sub.label, note: summary || 'AI 取名' })
    if (!summary) summary = `AI 取名「${name}」：${parts.map((x) => x.note).filter(Boolean).join('；') || cat.hint}`
    const gender = cat.id === 'person' ? (sub.id === 'm' || sub.id === 'f' ? sub.id : 'n') : undefined
    out.push({
      full: name,
      category: cat.id as NameCategoryId,
      categoryLabel: cat.label,
      subCategory: sub.id,
      subCategoryLabel: sub.label,
      ...(gender ? { gender } : {}),
      meaning: summary,
      summary,
      parts,
      chars: [],
      tags: [cat.label, sub.label, 'AI'],
    })
  }
  if (!out.length) throw new Error('AI 返回中没有可用的名字（可能格式不正确或全部与已有名字重复）')
  return out
}
