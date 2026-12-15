/**
 * 敏感词检测：内置一份常见的低质/违规词示例，支持叠加用户自定义词库
 * （可通过联网从用户配置的词库链接更新，见桌面端敏感词面板）。
 * 说明：内置词仅覆盖广告引流、低俗擦边、暴力违禁、辱骂等通用类别，不含时政类；
 * 各平台正式审核规则请以目标平台最新公告为准，用联网更新替换为平台词库。
 */

export interface SensitiveHit {
  word: string
  index: number
  context: string
}

export const BUILTIN_SENSITIVE_WORDS: string[] = [
  // 广告引流
  '加微信', '加v', '加V', 'vx', 'VX', '微信号', '公众号', '扫码', '二维码', '群号', 'QQ群',
  '点击链接', '免费领取', '一元购', '刷单', '兼职日结', '代写', '代练', '私聊', '福利群',
  '资源群', '网盘链接', '提取码', '返利', '引流', '直播间', '带货', '站外', '外链',
  // 低俗擦边
  '裸聊', '裸照', '约炮', '一夜情', '色情', '黄片', '小黄文', '成人视频', '春药', '迷药',
  // 暴力 / 违禁
  '血腥', '碎尸', '爆头', '枪支', '弹药', '毒品', '冰毒', '海洛因', '大麻', '赌博',
  '赌场', '开赌', '自杀', '自残', '割腕', '炸药', '制作炸弹', '贩卖人口', '拐卖', '走私',
  '洗钱', '诈骗', '传销', '邪教',
  // 辱骂
  '傻逼', '去死', '智障', '脑残', '贱人', '婊子', '杂种',
]

export interface SensitiveScanResult {
  hits: SensitiveHit[]
  /** 命中的不同词数量 */
  wordCount: number
  /** 命中的总次数 */
  total: number
}

/** 在文本中查找敏感词命中位置（忽略大小写，每个词最多记录 50 处，最多返回 500 条）。 */
export function findSensitiveHits(text: string, words: string[]): SensitiveHit[] {
  const hits: SensitiveHit[] = []
  if (!text) return hits
  const lower = text.toLowerCase()
  const seen = new Set<string>()
  for (const raw of words) {
    const word = raw.trim()
    if (!word) continue
    const key = word.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    let from = 0
    let count = 0
    while (count < 50 && hits.length < 500) {
      const i = lower.indexOf(key, from)
      if (i < 0) break
      const start = Math.max(0, i - 10)
      const end = Math.min(text.length, i + word.length + 10)
      hits.push({
        word,
        index: i,
        context:
          (start > 0 ? '…' : '') +
          text.slice(start, end).replace(/\s+/g, ' ') +
          (end < text.length ? '…' : ''),
      })
      from = i + key.length
      count++
    }
  }
  hits.sort((a, b) => a.index - b.index)
  return hits
}

/** 扫描并汇总命中情况。 */
export function scanSensitive(text: string, words: string[]): SensitiveScanResult {
  const hits = findSensitiveHits(text, words)
  return { hits, wordCount: new Set(hits.map((h) => h.word)).size, total: hits.length }
}

/**
 * 解析联网获取的词库文本：支持 JSON（字符串数组、{ words: [] }、{ data: [] }）或每行一个词。
 * 自动去重、去空、过滤异常长度（>30 字）。
 */
export function parseSensitiveWordList(raw: string): string[] {
  const out: string[] = []
  const push = (w: unknown) => {
    if (typeof w !== 'string') return
    const t = w.trim()
    if (t && t.length <= 30) out.push(t)
  }
  const text = raw.trim()
  if (!text) return out
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (Array.isArray(parsed)) {
    parsed.forEach(push)
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    const list = obj.words ?? obj.data ?? obj.blacklist ?? obj.list
    if (Array.isArray(list)) list.forEach(push)
    else {
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && v.length <= 30) push(v)
        void k
      }
    }
  } else {
    for (const line of text.split(/\r?\n/)) {
      const t = line.replace(/#.*$/, '').trim()
      if (!t) continue
      for (const part of t.split(/[,，、\s]+/)) push(part)
    }
  }
  return Array.from(new Set(out))
}
