/**
 * 正文校对：常见错别字提示 + 人物名疑似误写（依据人物卡姓名）。
 * 纯函数，无 UI 依赖；只给出建议与位置，是否替换由作者确认。
 *
 * 覆盖范围说明：
 * - 常见错别字采用「错误写法 → 正确写法」的保守词表（只收几乎总是写错的词/成语）。
 * - 人物名误写按人物卡姓名（含别名）逐字比对：仅当同长度候选词与某个姓名
 *   恰好相差 1 个字，且该字属于常见形近 / 同音混淆组时才提示，避免大量误报。
 *   词表覆盖常见姓名用字，未收录的生僻字对不会提示（可继续扩充 CONFUSION_GROUPS）。
 */

export type ProofKind = 'typo' | 'character'

export interface ProofHit {
  start: number
  end: number
  /** 正文中的疑似错误写法 */
  wrong: string
  /** 建议修改成的正确写法 */
  expected: string
  kind: ProofKind
  /** 人物名误写时关联的人物卡姓名 */
  character?: string
  /** 中文说明（用于界面提示） */
  reason: string
}

export interface ProofreadOptions {
  /** 人物卡姓名与别名列表（只取 2–6 字） */
  characterNames?: string[]
}

export interface CommonTypoEntry {
  wrong: string
  right: string
}

/** 保守的常见错别字词表：只收「错误写法几乎不成立」的词组/成语。 */
export const COMMON_TYPOS: CommonTypoEntry[] = [
  { wrong: '长用', right: '常用' },
  { wrong: '按装', right: '安装' },
  { wrong: '己经', right: '已经' },
  { wrong: '以经', right: '已经' },
  { wrong: '因该', right: '应该' },
  { wrong: '既使', right: '即使' },
  { wrong: '即然', right: '既然' },
  { wrong: '既将', right: '即将' },
  { wrong: '既便', right: '即便' },
  { wrong: '在见', right: '再见' },
  { wrong: '那怕', right: '哪怕' },
  { wrong: '真对', right: '针对' },
  { wrong: '带替', right: '代替' },
  { wrong: '寒喧', right: '寒暄' },
  { wrong: '迫不急待', right: '迫不及待' },
  { wrong: '一如继往', right: '一如既往' },
  { wrong: '走头无路', right: '走投无路' },
  { wrong: '再接再励', right: '再接再厉' },
  { wrong: '谈笑风声', right: '谈笑风生' },
  { wrong: '甘败下风', right: '甘拜下风' },
  { wrong: '默守成规', right: '墨守成规' },
  { wrong: '变本加利', right: '变本加厉' },
  { wrong: '不径而走', right: '不胫而走' },
  { wrong: '出奇不意', right: '出其不意' },
  { wrong: '穿流不息', right: '川流不息' },
  { wrong: '人才倍出', right: '人才辈出' },
  { wrong: '分道扬镖', right: '分道扬镳' },
  { wrong: '娇揉造作', right: '矫揉造作' },
  { wrong: '声名狼籍', right: '声名狼藉' },
  { wrong: '世外桃园', right: '世外桃源' },
  { wrong: '叹为观只', right: '叹为观止' },
  { wrong: '相形见拙', right: '相形见绌' },
  { wrong: '一诺千斤', right: '一诺千金' },
  { wrong: '一愁莫展', right: '一筹莫展' },
  { wrong: '震憾', right: '震撼' },
  { wrong: '编缉', right: '编辑' },
  { wrong: '趋之若骛', right: '趋之若鹜' },
  { wrong: '额首称庆', right: '额手称庆' },
  { wrong: '修茸', right: '修葺' },
  { wrong: '松驰', right: '松弛' },
  { wrong: '精萃', right: '精粹' },
  { wrong: '渡假', right: '度假' },
  { wrong: '冒然', right: '贸然' },
  { wrong: '陷井', right: '陷阱' },
  { wrong: '尤如', right: '犹如' },
  { wrong: '竟争', right: '竞争' },
  { wrong: '幅射', right: '辐射' },
  { wrong: '影晌', right: '影响' },
  { wrong: '防碍', right: '妨碍' },
  { wrong: '坐阵', right: '坐镇' },
  { wrong: '重迭', right: '重叠' },
  { wrong: '天翻地复', right: '天翻地覆' },
  { wrong: '言简意骇', right: '言简意赅' },
  { wrong: '气慨', right: '气概' },
  { wrong: '雄纠纠', right: '雄赳赳' },
  { wrong: '一股作气', right: '一鼓作气' },
  { wrong: '悬梁刺骨', right: '悬梁刺股' },
  { wrong: '食不裹腹', right: '食不果腹' },
  { wrong: '草管人命', right: '草菅人命' },
  { wrong: '帐号', right: '账号' },
  { wrong: '按纽', right: '按钮' },
  { wrong: '关健', right: '关键' },
  { wrong: '布署', right: '部署' },
  { wrong: '风糜', right: '风靡' },
  { wrong: '编篡', right: '编纂' },
  { wrong: '精减', right: '精简' },
]

/**
 * 常见形近 / 同音混淆字组（任一字符可互换的组）。
 * 组内忽略顺序、对称判定；用于人物名「只差一字」误写检测。
 */
export const CONFUSION_GROUPS: string[] = [
  '萧肖潇箫消宵霄',
  '炎严岩言研颜延沿',
  '尘辰晨陈臣沉',
  '云芸昀韵运',
  '雨语宇羽玉瑜',
  '雪血学薛',
  '剑建见健渐践',
  '龙隆珑笼',
  '凤风丰枫封峰锋',
  '墨默沫陌莫',
  '青清晴卿轻倾',
  '紫梓子自字',
  '冷凌玲陵岭',
  '白柏百伯北',
  '林临琳霖',
  '夜叶业烨',
  '天添甜田',
  '无吴武午舞',
  '李里理力立丽',
  '王汪旺网',
  '张章彰长掌',
  '刘留流柳',
  '杨扬阳洋羊',
  '赵照兆',
  '黄皇煌簧',
  '周舟州洲',
  '徐许旭虚',
  '孙苏',
  '胡湖虎狐',
  '朱珠竹祝',
  '高搞稿膏',
  '何河荷和合',
  '郭国',
  '马码玛',
  '罗萝洛',
  '梁良凉',
  '宋送松',
  '郑政正',
  '谢解',
  '韩寒含涵',
  '唐糖堂',
  '冯逢缝',
  '于余予鱼',
  '董冬东',
  '程成城诚',
  '曹草操',
  '袁元原园圆',
  '邓灯登',
  '傅付富附',
  '沈神深申',
  '曾增赠',
  '彭鹏',
  '吕旅绿',
  '书舒淑',
  '卢路露鹿',
  '蒋奖江姜',
  '蔡菜彩',
  '贾甲假',
  '丁定顶',
  '魏伟维微卫',
  '阎炎严',
  '段断端',
  '雷蕾磊累',
  '侯候猴',
  '龚公工',
  '华花画话',
  '金今近进津',
  '方芳房',
  '石时实十',
  '姚遥瑶',
  '谭谈潭',
  '邹周',
  '熊雄',
  '孟梦',
  '秦琴勤',
  '邱秋',
  '尹引印',
  '兰蓝岚',
  '安暗按',
  '嫣焉燕艳妍烟',
  '婉晚碗宛',
  '婷庭亭停',
  '轩宣玄悬',
  '逸毅艺易义',
  '昊浩皓号',
  '轩萱暄',
  '泽择则责',
  '辰晨尘',
  '杰捷洁节',
  '凯恺铠',
  '明名铭鸣',
  '志智致至',
  '文闻雯问',
  '豪毫壕',
  '峰锋丰风',
  '海嗨害',
  '宁凝柠',
  '静靖净敬',
  '博伯搏薄',
  '宇羽禹',
  '欣心新鑫',
  '佳嘉家加',
  '思斯丝私',
  '雨语羽宇予',
  '梦孟蒙萌',
  '晓小筱萧',
  '飞非菲霏',
  '逸依伊一',
  '然燃冉染',
  '辰沉晨臣',
  '北贝倍备',
  '南男难楠',
  '西希夕溪熙',
  '东冬董栋',
  '月悦越岳玥',
  '星兴行刑',
  '光广逛',
  '尘土陈辰',
  '影颖映',
  '虹红洪宏鸿',
  '雷蕾累泪',
  '霜双爽',
  '露璐鹿路',
  '霞夏侠峡',
  '瑶遥摇窑',
  '琪棋奇齐琦',
  '琳霖林临',
  '珊山衫善',
  '静净靖敬',
  '雅亚娅鸭',
  '琪琦棋',
  '晴清情卿',
  '柔揉肉',
  '依一伊衣',
  '诺若弱',
  '言颜严岩',
  '云芸韵运',
  '枫风峰锋丰封',
  '汐希西溪熙夕',
  '安按暗岸',
  '宁柠凝',
]

const CONFUSION_INDEX = new Map<string, Set<string>>()
for (const group of CONFUSION_GROUPS) {
  const chars = Array.from(new Set(group.split('')))
  for (const a of chars) {
    let set = CONFUSION_INDEX.get(a)
    if (!set) {
      set = new Set()
      CONFUSION_INDEX.set(a, set)
    }
    for (const b of chars) {
      if (b !== a) set.add(b)
    }
  }
}

/** 两个字是否属于同一组常见形近/同音混淆字。 */
export function areConfusable(a: string, b: string): boolean {
  if (!a || !b || a === b) return false
  return !!CONFUSION_INDEX.get(a)?.has(b)
}

/** 扫描正文中的常见错别字（词表匹配，返回所有出现位置）。 */
export function findCommonTypos(text: string, dict: CommonTypoEntry[] = COMMON_TYPOS): ProofHit[] {
  const hits: ProofHit[] = []
  if (!text) return hits
  const seen = new Set<string>()
  for (const entry of dict) {
    const wrong = entry.wrong
    const right = entry.right
    if (!wrong || !right || wrong === right) continue
    let from = 0
    while (from <= text.length - wrong.length) {
      const i = text.indexOf(wrong, from)
      if (i < 0) break
      const end = i + wrong.length
      const key = `${i}:${end}`
      if (!seen.has(key)) {
        seen.add(key)
        hits.push({
          start: i,
          end,
          wrong,
          expected: right,
          kind: 'typo',
          reason: `「${wrong}」疑似为「${right}」的错别字`,
        })
      }
      from = i + 1
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  return hits
}

function countOccurrences(text: string, sub: string): number {
  if (!sub) return 0
  let count = 0
  let from = 0
  while (true) {
    const i = text.indexOf(sub, from)
    if (i < 0) break
    count++
    from = i + sub.length
  }
  return count
}

/**
 * 依据人物卡姓名（含别名）检测疑似人物名误写：
 * 同长度候选词与某个姓名恰好相差 1 个字，且差异字属于常见形近/同音混淆组；
 * 候选词本身是另一张人物卡姓名/别名时视为正确，不提示。
 */
export function findCharacterTypos(text: string, names: string[]): ProofHit[] {
  if (!text || !names?.length) return []
  const clean: string[] = []
  for (const raw of names) {
    const n = (raw || '').trim()
    if (n.length >= 2 && n.length <= 6 && !clean.includes(n)) clean.push(n)
  }
  if (!clean.length) return []
  const valid = new Set(clean)
  const byLen = new Map<number, string[]>()
  const freq = new Map<string, number>()
  for (const n of clean) {
    let arr = byLen.get(n.length)
    if (!arr) {
      arr = []
      byLen.set(n.length, arr)
    }
    arr.push(n)
    freq.set(n, countOccurrences(text, n))
  }

  const candidates: Array<ProofHit & { freq: number }> = []
  for (let i = 0; i < text.length; i++) {
    for (const [len, group] of byLen) {
      if (i + len > text.length) continue
      const cand = text.slice(i, i + len)
      if (valid.has(cand)) continue
      for (const name of group) {
        let diffPos = -1
        let diffs = 0
        for (let k = 0; k < len; k++) {
          if (cand[k] !== name[k]) {
            diffs++
            diffPos = k
            if (diffs > 1) break
          }
        }
        if (diffs !== 1) continue
        const wrongCh = cand[diffPos]
        const rightCh = name[diffPos]
        if (!areConfusable(wrongCh, rightCh)) continue
        candidates.push({
          start: i,
          end: i + len,
          wrong: cand,
          expected: name,
          kind: 'character',
          character: name,
          reason: `与人物卡「${name}」仅差一字（${wrongCh}→${rightCh}），疑似形近/同音误写`,
          freq: freq.get(name) || 0,
        })
      }
    }
  }
  // 同一位置上若匹配多个姓名，优先正文中出现次数更多的那个
  candidates.sort((a, b) => a.start - b.start || b.freq - a.freq || b.end - b.start - (a.end - a.start))
  const out: ProofHit[] = []
  let lastEnd = -1
  for (const c of candidates) {
    if (c.start < lastEnd) continue
    const { freq: _freq, ...hit } = c
    void _freq
    out.push(hit)
    lastEnd = c.end
  }
  return out
}

/** 合并常见错别字与人物名误写，按位置排序并去除重叠（保留更长者）。 */
export function proofreadText(text: string, opts: ProofreadOptions = {}): ProofHit[] {
  if (!text) return []
  const all = [...findCommonTypos(text), ...findCharacterTypos(text, opts.characterNames || [])]
  all.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start
    const lenDiff = b.end - b.start - (a.end - a.start)
    if (lenDiff !== 0) return lenDiff
    if (a.kind !== b.kind) return a.kind === 'typo' ? -1 : 1
    return 0
  })
  const out: ProofHit[] = []
  let lastEnd = -1
  for (const h of all) {
    if (h.start < lastEnd) continue
    out.push(h)
    lastEnd = h.end
  }
  return out
}

/** 按命中位置替换为 expected（会校验原文切片，位置失效时返回 ok:false）。 */
export function applyProofFix(
  text: string,
  hit: Pick<ProofHit, 'start' | 'end' | 'wrong' | 'expected'>
): { text: string; ok: boolean } {
  if (hit.start < 0 || hit.end > text.length || hit.start >= hit.end) return { text, ok: false }
  if (text.slice(hit.start, hit.end) !== hit.wrong) return { text, ok: false }
  return { text: text.slice(0, hit.start) + hit.expected + text.slice(hit.end), ok: true }
}
