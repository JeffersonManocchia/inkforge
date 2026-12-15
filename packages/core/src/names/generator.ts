/**
 * 取名器算法：按「分类 → 子分类 → 语料池 + 组合模板 → 释义」生成名字。
 * - 人物名：姓氏 + 字义库（带单字释义与意象）
 * - 地名 / 势力 / 招式 / 装备 / 天材地宝：意象语素 + 类型后缀，逐段拆解释义
 * 每个名字都返回 parts（逐段释义）与 summary（整体寓意），供悬停/点击展示。
 */
import { NAME_CHARS, SURNAMES, type CharEntry } from './data.js'
import {
  NAME_CATEGORIES,
  getCategory,
  getSubCategory,
  type NameCategoryId,
} from './catalog.js'
import * as P from './pools.js'
import type { Morpheme } from './pools.js'

export { NAME_CATEGORIES, getCategory, getSubCategory }
export type { NameCategoryId }

export interface NamePart {
  text: string
  role: string
  note: string
}

export interface GeneratedName {
  full: string
  category: NameCategoryId
  categoryLabel: string
  subCategory: string
  subCategoryLabel: string
  gender?: 'm' | 'f' | 'n'
  surname?: string
  given?: string
  meaning: string
  summary: string
  parts: NamePart[]
  chars: Array<{ char: string; meaning: string; imagery: string }>
  tags: string[]
}

export interface GenerateOptions {
  category?: NameCategoryId | string
  subCategory?: string
  gender?: 'm' | 'f' | 'n'
}

interface Draft {
  full: string
  parts: NamePart[]
  closing: string
  chars?: GeneratedName['chars']
  surname?: string
  given?: string
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function part(text: string, role: string, note: string): NamePart {
  return { text, role, note: note || role }
}

/** 两段拼接时避免出现「宗宗」「铁铁」这类同字相接或语义包含。 */
function fits(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a[a.length - 1] === b[0]) return false
  if (a.endsWith(b)) return false
  if (b.length >= 2 && a.includes(b)) return false
  return true
}

function pickPair(prefixes: Morpheme[], suffixes: Morpheme[]): { a: Morpheme; b: Morpheme } {
  for (let i = 0; i < 80; i++) {
    const a = pick(prefixes)
    const b = pick(suffixes)
    if (fits(a.text, b.text)) return { a, b }
  }
  return { a: prefixes[0], b: suffixes[0] }
}

function composeSummary(full: string, parts: NamePart[], closing: string): string {
  const detail = parts.map((p) => `「${p.text}」（${p.note}）`).join(' + ')
  return `${detail}，合为「${full}」。${closing}`
}

// ------------------------------------------------------------------ 人物

function buildPerson(gender: 'm' | 'f' | 'n'): Draft {
  const genderPool = NAME_CHARS.filter((c) => c.gender === gender || c.gender === 'n')
  const pool = genderPool.length >= 4 ? genderPool : NAME_CHARS
  const surname = pick(SURNAMES)
  const count = Math.random() < 0.72 ? 2 : 1
  const picked: CharEntry[] = []
  let guard = 0
  while (picked.length < count && guard++ < 60) {
    const c = pick(pool)
    if (picked.some((x) => x.char === c.char)) continue
    if (surname.includes(c.char)) continue
    picked.push(c)
  }
  if (picked.length === 0) picked.push(pick(NAME_CHARS))
  const given = picked.map((c) => c.char).join('')
  const full = surname + given
  const parts: NamePart[] = [
    part(surname, '姓氏', '姓氏传承'),
    ...picked.map((c) => part(c.char, '名', `${c.meaning}，取「${c.imagery}」之意`)),
  ]
  const imagery = picked.map((c) => c.imagery).join('、')
  const closing = `整体意象：${imagery}，${gender === 'm' ? '气质偏阳刚俊朗' : gender === 'f' ? '气质偏清雅灵秀' : '男女皆宜，气质中和'}。`
  return {
    full,
    surname,
    given,
    chars: picked.map((c) => ({ char: c.char, meaning: c.meaning, imagery: c.imagery })),
    parts,
    closing,
  }
}

// ------------------------------------------------------------------ 地名

function buildPlaceCn(sub: string): Draft {
  const prefixPool =
    sub === 'xianxia'
      ? P.PLACE_CN_XIANXIA_PREFIX
      : sub === 'modern'
        ? P.PLACE_CN_MODERN_PREFIX
        : P.PLACE_CN_ANCIENT_PREFIX
  const suffixPool =
    sub === 'modern'
      ? P.PLACE_CN_SUFFIX_MODERN
      : sub === 'xianxia'
        ? P.PLACE_CN_SUFFIX
        : P.PLACE_CN_SUFFIX.filter((s) => s.text !== '墟' && s.text !== '境')
  const { a, b } = pickPair(prefixPool, suffixPool)
  const full = a.text + b.text
  const parts = [part(a.text, '地名意象', a.note), part(b.text, '地理通名', b.note)]
  const closing =
    sub === 'xianxia'
      ? '仙气飘渺，适合作为修仙界城池、山门或秘境地名。'
      : sub === 'modern'
        ? '兼具现代城镇感与山水意象，适合都市、新区或街道命名。'
        : '古韵悠长，适合作为古城、州郡、关隘或山水地名。'
  return { full, parts, closing }
}

function buildPlaceOther(sub: string): Draft {
  const suffixes = sub === 'fantasy-wild' ? P.PLACE_FOREIGN_SUFFIX_WILD : P.PLACE_FOREIGN_SUFFIX_CITY
  const { a, b } = pickPair(P.PLACE_FOREIGN_PREFIX, suffixes)
  const full = a.text + b.text
  const parts = [part(a.text, '音译前缀', a.note), part(b.text, '地理类型', b.note)]
  const closing =
    sub === 'fantasy-wild'
      ? '西幻山川地貌之名，音韵开阔，适合作为山脉、森林、海湾或遗迹名。'
      : '西幻城邦地名，庄重而带异域感，适合作为城市、城堡、港口或领地。'
  return { full, parts, closing }
}

const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ']
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

function buildPlaceUniverse(sub: string): Draft {
  const star = pick(P.STAR_PREFIX)
  if (sub === 'galaxy') {
    const s = pick(P.GALAXY_SUFFIX)
    const withNo = Math.random() < 0.25
    if (withNo) {
      const num = pick(CN_NUM)
      const full = `${star.text}${num}号${s.text}`
      return {
        full,
        parts: [
          part(star.text, '星名意象', star.note),
          part(`${num}号`, '星区编号', '星图编号'),
          part(s.text, '天体类型', s.note),
        ],
        closing: '宏阔的星际辖区名，适合作为星系、星域或航线要地。',
      }
    }
    const full = star.text + s.text
    return {
      full,
      parts: [part(star.text, '星名意象', star.note), part(s.text, '天体类型', s.note)],
      closing: '宏阔的星际辖区名，适合作为星系、星域或航线要地。',
    }
  }
  if (sub === 'constellation') {
    const s = pick(P.CONSTELLATION_SUFFIX)
    const full = star.text + s.text
    return {
      full,
      parts: [part(star.text, '星名意象', star.note), part(s.text, '星官类型', s.note)],
      closing: '星象体系名，适合作为星座、星宫或占星设定中的星图名。',
    }
  }
  const s = pick(P.PLANET_SUFFIX)
  if (Math.random() < 0.45) {
    const num = pick(ROMAN)
    const full = `${star.text}-${num}号${s.text}`
    return {
      full,
      parts: [
        part(star.text, '星名意象', star.note),
        part(`-${num}号`, '星体编号', '星图编号'),
        part(s.text, '天体类型', s.note),
      ],
      closing: '具编号感的行星名，适合科幻或星际修仙设定中的可居住/资源星球。',
    }
  }
  const full = star.text + s.text
  return {
    full,
    parts: [part(star.text, '星名意象', star.note), part(s.text, '天体类型', s.note)],
    closing: '以星宿神兽为意象的天体名，兼顾东方星象与科幻质感。',
  }
}

// ------------------------------------------------------------------ 势力

function buildFactionEast(sub: string): Draft {
  const suffixPool =
    sub === 'cult'
      ? P.FACTION_EAST_SUFFIX_CULT
      : sub === 'family'
        ? P.FACTION_EAST_SUFFIX_FAMILY
        : sub === 'dynasty'
          ? P.FACTION_EAST_SUFFIX_DYNASTY
          : P.FACTION_EAST_SUFFIX_ZONGMEN
  const { a, b } = pickPair(P.FACTION_EAST_PREFIX, suffixPool)
  const full = a.text + b.text
  const parts = [part(a.text, '道号意象', a.note), part(b.text, '势力类型', b.note)]
  const closing =
    sub === 'dynasty'
      ? '皇朝帝国之名，气象恢弘，适合王朝、神朝或古国设定。'
      : sub === 'family'
        ? '世家门阀之名，底蕴厚重，适合修真或高武世家。'
        : sub === 'cult'
          ? '帮教盟会之名，带江湖或信仰色彩，适合帮派、教派、联盟。'
          : '宗门大派之名，仙气与威仪并存，适合修仙宗门、圣地或书院。'
  return { full, parts, closing }
}

function buildFactionWest(sub: string): Draft {
  const suffixPool =
    sub === 'guild'
      ? P.FACTION_WEST_SUFFIX_GUILD
      : sub === 'academy'
        ? P.FACTION_WEST_SUFFIX_ACADEMY
        : sub === 'kingdom'
          ? P.FACTION_WEST_SUFFIX_KINGDOM
          : sub === 'order'
            ? P.FACTION_WEST_SUFFIX_ORDER
            : P.FACTION_WEST_SUFFIX_CHURCH
  const { a, b } = pickPair(P.FACTION_WEST_PREFIX, suffixPool)
  const full = a.text + b.text
  const parts = [part(a.text, '徽记意象', a.note), part(b.text, '势力类型', b.note)]
  const closing =
    sub === 'kingdom'
      ? '西幻王国/帝国之名，带王权与领土感。'
      : sub === 'academy'
        ? '学院或研究机构之名，适合魔法学院、奥术研究院。'
        : sub === 'guild'
          ? '公会、商会或佣兵团之名，适合冒险者体系。'
          : sub === 'order'
            ? '骑士团/军团之名，带军事与誓言色彩。'
            : '教会圣殿之名，庄重肃穆，适合教廷、修道会或圣殿。'
  return { full, parts, closing }
}

// ------------------------------------------------------------------ 招式秘籍

function buildGongfa(): Draft {
  const p = pick(P.GONGFA_PREFIX)
  if (Math.random() < 0.7) {
    let a: Morpheme | null = null
    let s: Morpheme | null = null
    for (let i = 0; i < 60; i++) {
      const ca = pick(P.GONGFA_ACTION)
      const cs = pick(P.GONGFA_SUFFIX)
      if (fits(p.text, ca.text) && fits(ca.text, cs.text) && fits(p.text, cs.text)) {
        a = ca
        s = cs
        break
      }
    }
    if (a && s) {
      const full = p.text + a.text + s.text
      return {
        full,
        parts: [
          part(p.text, '修饰/意境', p.note),
          part(a.text, '修行法门', a.note),
          part(s.text, '典籍类型', s.note),
        ],
        closing: '功法秘籍之名，强调修行路径与典籍形制。',
      }
    }
  }
  const s = pick(P.GONGFA_SUFFIX)
  const full = fits(p.text, s.text) ? p.text + s.text : p.text + '真解'
  return {
    full,
    parts: [part(p.text, '意境', p.note), part(full.slice(p.text.length), '典籍类型', '功法典籍')],
    closing: '功法秘籍之名，可作门派镇派功法或主角主修功法。',
  }
}

function buildXinfa(): Draft {
  const { a, b } = pickPair(P.XINFA_PREFIX, P.XINFA_SUFFIX)
  const full = a.text + b.text
  return {
    full,
    parts: [part(a.text, '心境意象', a.note), part(b.text, '心法形制', b.note)],
    closing: '心法之名，重在心境与修持，适合静修、养神或内功体系。',
  }
}

function buildWuji(): Draft {
  const prefix = pick(P.WUJI_PREFIX)
  const useMove = Math.random() < 0.42
  const suffixes = useMove
    ? P.WUJI_SUFFIX_SKILL.filter((x) => x.text.length <= 2)
    : P.WUJI_SUFFIX_SKILL.filter((x) => x.text.length > 2)
  let suffix = pick(suffixes.length ? suffixes : P.WUJI_SUFFIX_SKILL)
  for (let i = 0; i < 30 && !fits(prefix.text, suffix.text); i++) suffix = pick(P.WUJI_SUFFIX_SKILL)
  const full = prefix.text + suffix.text
  return {
    full,
    parts: [part(prefix.text, '招式意象', prefix.note), part(suffix.text, '招式类型', suffix.note)],
    closing: useMove
      ? '近身招式或杀招之名，动作感强，适合作为具体招式。'
      : '武技套路之名，适合作为剑法、刀法、拳法或身法套路。',
  }
}

function buildLingji(): Draft {
  const el = pick(P.LINGJI_ELEMENT)
  let act: Morpheme = pick(P.LINGJI_ACTION)
  let sfx: Morpheme = pick(P.LINGJI_SUFFIX)
  for (let i = 0; i < 120; i++) {
    const ca = pick(P.LINGJI_ACTION)
    const cs = pick(P.LINGJI_SUFFIX)
    if (fits(el.text, ca.text) && fits(ca.text, cs.text)) {
      act = ca
      sfx = cs
      break
    }
  }
  const full = el.text + act.text + sfx.text
  return {
    full,
    parts: [
      part(el.text, '元素属性', el.note),
      part(act.text, '形态/效果', act.note),
      part(sfx.text, '术法类型', sfx.note),
    ],
    closing: '灵技/法术之名，元素属性 + 视觉形态 + 术法形制三段式组合。',
  }
}

function buildMagic(): Draft {
  const { a, b } = pickPair(P.MAGIC_PREFIX, P.MAGIC_SUFFIX)
  const full = a.text + b.text
  return {
    full,
    parts: [part(a.text, '魔法意象', a.note), part(b.text, '术式形制', b.note)],
    closing: '西幻魔法之名，意象幽邃，适合咏唱、禁咒或元素魔法体系。',
  }
}

// ------------------------------------------------------------------ 装备与天材地宝

function buildDanyao(): Draft {
  const p = pick(P.DAN_PREFIX)
  if (Math.random() < 0.66) {
    let e: Morpheme | null = null
    let s: Morpheme | null = null
    for (let i = 0; i < 60; i++) {
      const ce = pick(P.DAN_EFFECT)
      const cs = pick(P.DAN_SUFFIX)
      if (fits(p.text, ce.text) && fits(ce.text, cs.text)) {
        e = ce
        s = cs
        break
      }
    }
    if (e && s) {
      const full = p.text + e.text + s.text
      return {
        full,
        parts: [
          part(p.text, '修饰/药龄', p.note),
          part(e.text, '药效', e.note),
          part(s.text, '剂型', s.note),
        ],
        closing: '丹药品名，修饰词 + 功效 + 剂型，便于按品阶与用途扩展。',
      }
    }
  }
  const s = pick(P.DAN_SUFFIX)
  const full = fits(p.text, s.text) ? p.text + s.text : p.text + '丹'
  return {
    full,
    parts: [part(p.text, '药名/修饰', p.note), part(full.slice(p.text.length), '剂型', '丹药形制')],
    closing: '丹药品名，适合作为疗伤、破境或修炼辅助丹药。',
  }
}

function buildFulu(): Draft {
  const p = pick(P.TALISMAN_PREFIX)
  if (Math.random() < 0.66) {
    let e: Morpheme | null = null
    let s: Morpheme | null = null
    for (let i = 0; i < 60; i++) {
      const ce = pick(P.TALISMAN_EFFECT)
      const cs = pick(P.TALISMAN_SUFFIX)
      if (fits(p.text, ce.text) && fits(ce.text, cs.text) && fits(p.text, cs.text)) {
        e = ce
        s = cs
        break
      }
    }
    if (e && s) {
      const full = p.text + e.text + s.text
      return {
        full,
        parts: [
          part(p.text, '道法意象', p.note),
          part(e.text, '符箓功效', e.note),
          part(s.text, '符箓类型', s.note),
        ],
        closing: '符箓之名，道法意象 + 功效 + 符/箓形制。',
      }
    }
  }
  const s = pick(P.TALISMAN_SUFFIX)
  const full = fits(p.text, s.text) ? p.text + s.text : p.text + '符'
  return {
    full,
    parts: [part(p.text, '道法意象', p.note), part(full.slice(p.text.length), '符箓类型', '符箓形制')],
    closing: '符箓之名，可作一次性法器或阵法辅材。',
  }
}

function buildZhenfa(): Draft {
  const { a, b } = pickPair(P.FORMATION_PREFIX, P.FORMATION_SUFFIX)
  const full = a.text + b.text
  return {
    full,
    parts: [part(a.text, '阵理意象', a.note), part(b.text, '阵法类型', b.note)],
    closing: '阵法之名，以天地星象或五行煞气立意，带空间镇压感。',
  }
}

function buildFabao(): Draft {
  const p = pick(P.ARTIFACT_PREFIX)
  if (Math.random() < 0.62) {
    let md: Morpheme | null = null
    let s: Morpheme | null = null
    for (let i = 0; i < 60; i++) {
      const cm = pick(P.ARTIFACT_MOD)
      const cs = pick(P.ARTIFACT_SUFFIX)
      if (fits(p.text, cm.text) && fits(cm.text, cs.text) && fits(p.text, cs.text)) {
        md = cm
        s = cs
        break
      }
    }
    if (md && s) {
      const full = p.text + md.text + s.text
      return {
        full,
        parts: [
          part(p.text, '材质/道韵', p.note),
          part(md.text, '威能', md.note),
          part(s.text, '器物类型', s.note),
        ],
        closing: '法宝之名，材质道韵 + 威能 + 器物形制，适合镇派或主角本命法宝。',
      }
    }
  }
  const s = pick(P.ARTIFACT_SUFFIX)
  const full = fits(p.text, s.text) ? p.text + s.text : p.text + '印'
  return {
    full,
    parts: [part(p.text, '材质/道韵', p.note), part(full.slice(p.text.length), '器物类型', '法宝形制')],
    closing: '法宝之名，厚重古朴，可作家传或宗门重宝。',
  }
}

function buildHotgun(): Draft {
  const p = pick(P.HOTGUN_PREFIX)
  const s = pick(P.HOTGUN_SUFFIX)
  if (Math.random() < 0.65) {
    const mm = pick(P.HOTGUN_MODEL)
    const model = mm.text
    const full = model.startsWith('-')
      ? `${p.text}${model} ${s.text}`
      : /^[A-Za-z]/.test(model)
        ? `${p.text} ${model} ${s.text}`
        : `${p.text}${model}${s.text}`
    return {
      full,
      parts: [
        part(p.text, '系列代号', p.note),
        part(model, '型号', mm.note || '改型/版本代号'),
        part(s.text, '武器类别', s.note),
      ],
      closing: '热兵器命名：系列代号 + 型号 + 类别，便于形成枪械/舰炮/机甲产品线。',
    }
  }
  const full = p.text + s.text
  return {
    full,
    parts: [part(p.text, '系列代号', p.note), part(s.text, '武器类别', s.note)],
    closing: '热兵器命名：系列代号 + 类别，简洁直接。',
  }
}

function buildColdweapon(): Draft {
  const { a, b } = pickPair(P.COLDWEAPON_PREFIX, P.COLDWEAPON_SUFFIX)
  const full = a.text + b.text
  return {
    full,
    parts: [part(a.text, '兵器意象', a.note), part(b.text, '兵器类型', b.note)],
    closing: '冷兵器之名，意象 + 器型，适合作为名剑、宝刀或神兵。',
  }
}

function buildHerb(): Draft {
  const { a, b } = pickPair(P.HERB_PREFIX, P.HERB_SUFFIX)
  const full = a.text + b.text
  return {
    full,
    parts: [part(a.text, '药性意象', a.note), part(b.text, '灵植类别', b.note)],
    closing: '灵药灵植之名，可作炼丹主材或天材地宝。',
  }
}

function buildMineral(): Draft {
  let a = pick(P.MINERAL_PREFIX)
  let b = pick(P.MINERAL_SUFFIX)
  const metalChars = '铁铜金银'
  for (let i = 0; i < 100; i++) {
    const ca = pick(P.MINERAL_PREFIX)
    const cb = pick(P.MINERAL_SUFFIX)
    const last = ca.text[ca.text.length - 1]
    const metalDup = metalChars.includes(last) && metalChars.includes(cb.text)
    if (fits(ca.text, cb.text) && !ca.text.includes(cb.text) && !metalDup) {
      a = ca
      b = cb
      break
    }
  }
  const full = a.text + b.text
  return {
    full,
    parts: [part(a.text, '矿脉意象', a.note), part(b.text, '灵矿类别', b.note)],
    closing: '灵矿晶石之名，适合作为炼器材料或矿脉产出。',
  }
}

function buildFire(): Draft {
  const { a, b } = pickPair(P.FIRE_PREFIX, P.FIRE_SUFFIX)
  const full = a.text + b.text
  return {
    full,
    parts: [part(a.text, '火种意象', a.note), part(b.text, '异火类别', b.note)],
    closing: '异火之名，适合作为天地灵火、修炼辅火或炼丹火焰。',
  }
}

function buildDraft(category: NameCategoryId, sub: string, gender: 'm' | 'f' | 'n'): Draft {
  switch (category) {
    case 'person':
      return buildPerson(gender)
    case 'place-cn':
      return buildPlaceCn(sub)
    case 'place-other':
      return buildPlaceOther(sub)
    case 'place-universe':
      return buildPlaceUniverse(sub)
    case 'faction-east':
      return buildFactionEast(sub)
    case 'faction-west':
      return buildFactionWest(sub)
    case 'art':
      if (sub === 'xinfa') return buildXinfa()
      if (sub === 'wuji') return buildWuji()
      if (sub === 'lingji') return buildLingji()
      if (sub === 'magic') return buildMagic()
      return buildGongfa()
    case 'equipment':
      if (sub === 'fulu') return buildFulu()
      if (sub === 'zhenfa') return buildZhenfa()
      if (sub === 'fabao') return buildFabao()
      if (sub === 'hotgun') return buildHotgun()
      if (sub === 'coldweapon') return buildColdweapon()
      return buildDanyao()
    case 'treasure':
      if (sub === 'mineral') return buildMineral()
      if (sub === 'fire') return buildFire()
      return buildHerb()
    default:
      return buildPerson('n')
  }
}

export function generateName(
  category: NameCategoryId | string = 'person',
  subCategory?: string,
  gender?: 'm' | 'f' | 'n'
): GeneratedName {
  const cat = getCategory(category)
  if (cat.id === 'person') {
    const g = (
      subCategory === 'm' || subCategory === 'f' || subCategory === 'n'
        ? subCategory
        : (gender ?? 'n')
    ) as 'm' | 'f' | 'n'
    const sub = getSubCategory('person', g)
    const draft = buildPerson(g)
    return finalize(cat.id, cat.label, sub.id, sub.label, draft, g)
  }
  const sub = getSubCategory(cat.id, subCategory)
  const draft = buildDraft(cat.id, sub.id, 'n')
  return finalize(cat.id, cat.label, sub.id, sub.label, draft)
}

function finalize(
  category: NameCategoryId,
  categoryLabel: string,
  subCategory: string,
  subCategoryLabel: string,
  draft: Draft,
  gender?: 'm' | 'f' | 'n'
): GeneratedName {
  const summary = composeSummary(draft.full, draft.parts, draft.closing)
  return {
    full: draft.full,
    category,
    categoryLabel,
    subCategory,
    subCategoryLabel,
    gender,
    surname: draft.surname,
    given: draft.given,
    meaning: summary,
    summary,
    parts: draft.parts,
    chars: draft.chars ?? [],
    tags: [categoryLabel, subCategoryLabel],
  }
}

/** 按分类批量生成，自动去重。 */
export function generateNameBatch(count: number, opts: GenerateOptions = {}): GeneratedName[] {
  const cat = getCategory(opts.category ?? 'person')
  const out: GeneratedName[] = []
  const seen = new Set<string>()
  let guard = 0
  while (out.length < count && guard++ < count * 60) {
    const n = generateName(cat.id, opts.subCategory, opts.gender)
    if (seen.has(n.full)) continue
    seen.add(n.full)
    out.push(n)
  }
  return out
}

/** 兼容旧接口：人物取名。 */
export function generateNames(count: number, gender: 'm' | 'f' | 'n' = 'n'): GeneratedName[] {
  return generateNameBatch(count, { category: 'person', subCategory: gender, gender })
}

/** 按相同语素找同类名字（供「相似取名」使用）。 */
export function similarNames(name: GeneratedName, limit = 8): GeneratedName[] {
  const keys = new Set(
    name.parts.flatMap((p) => [p.text]).concat(name.chars.map((c) => c.char))
  )
  const pool = generateNameBatch(limit * 14, {
    category: name.category,
    subCategory: name.subCategory,
    gender: name.gender,
  })
  return pool
    .filter((n) => n.full !== name.full && n.parts.some((p) => keys.has(p.text)))
    .slice(0, limit)
}
