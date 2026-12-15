/**
 * 取名器：从字义库组合，生成名字 + 每个字的释义 + 整体寓意。
 * 解决橙瓜「随机拼字、无释义」的痛点。
 */
import { NAME_CHARS, SURNAMES, type CharEntry } from './data.js'

export interface GeneratedName {
  surname: string
  given: string
  full: string
  gender: 'm' | 'f' | 'n'
  meaning: string
  chars: Array<{ char: string; meaning: string; imagery: string }>
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function pickGiven(gender: 'm' | 'f' | 'n'): CharEntry[] {
  const pool = NAME_CHARS.filter((c) => c.gender === gender || c.gender === 'n')
  const safe = pool.length >= 2 ? pool : NAME_CHARS
  const twoChar = Math.random() < 0.7
  const first = pick(safe)
  if (!twoChar) return [first]
  let second = pick(safe)
  let guard = 0
  while (second.char === first.char && guard++ < 10) second = pick(safe)
  return [first, second]
}

export function generateName(gender: 'm' | 'f' | 'n' = 'n'): GeneratedName {
  const surname = pick(SURNAMES)
  const givenChars = pickGiven(gender)
  const given = givenChars.map((c) => c.char).join('')
  const imagery = givenChars.map((c) => c.imagery).join('、')
  const detail = givenChars.map((c) => `${c.char}：${c.meaning}`).join('；')
  return {
    surname,
    given,
    full: surname + given,
    gender,
    meaning: `${imagery}。${detail}。`,
    chars: givenChars.map((c) => ({ char: c.char, meaning: c.meaning, imagery: c.imagery })),
  }
}

export function generateNames(count: number, gender: 'm' | 'f' | 'n' = 'n'): GeneratedName[] {
  const out: GeneratedName[] = []
  const seen = new Set<string>()
  let guard = 0
  while (out.length < count && guard++ < count * 20) {
    const n = generateName(gender)
    if (!seen.has(n.full)) {
      seen.add(n.full)
      out.push(n)
    }
  }
  return out
}

/** 把某个名字收藏后，可按字查询同类寓意的名字。 */
export function similarNames(name: GeneratedName, limit = 8): GeneratedName[] {
  const keys = new Set(name.chars.map((c) => c.char))
  return generateNames(limit * 2)
    .filter((n) => n.chars.some((c) => keys.has(c.char)))
    .slice(0, limit)
}
