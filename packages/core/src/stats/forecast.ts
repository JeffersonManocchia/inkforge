/**
 * 稿费预测：按千字单价、日更字数与月更天数估算当前/月度/完结稿费。
 * 纯函数，无副作用，桌面端与移动端共用。
 */

export interface FeeForecastInput {
  /** 当前全书字数 */
  words: number
  /** 预设完结字数（0/未设则只按当前字数估算） */
  targetWords: number
  /** 千字单价（元/千字） */
  pricePerK: number
  /** 预计日更字数 */
  dailyWords: number
  /** 每月更新天数 */
  daysPerMonth: number
}

export interface FeeForecastResult {
  /** 按当前字数折算的累计稿费 */
  currentFee: number
  /** 按日更量折算的每日稿费 */
  dailyFee: number
  /** 按日更量 × 每月天数折算的月稿费 */
  monthlyFee: number
  /** 距离目标字数还差多少字（无目标时为 0） */
  remainingWords: number
  /** 按日更量写完剩余字数大约需要的天数（无目标时为 0） */
  daysToTarget: number
  /** 约合月数（保留 1 位小数） */
  monthsToTarget: number
  /** 写到目标字数（未设目标时按当前字数）预计能拿到的总稿费 */
  finalFee: number
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function forecastFee(input: FeeForecastInput): FeeForecastResult {
  const price = Math.max(0, input.pricePerK || 0)
  const words = Math.max(0, input.words || 0)
  const daily = Math.max(0, input.dailyWords || 0)
  const days = Math.max(1, Math.round(input.daysPerMonth || 30))
  const target = Math.max(0, input.targetWords || 0)
  const remaining = target > words ? target - words : 0
  const totalWords = target > 0 && target > words ? target : words
  const daysToTarget = remaining > 0 && daily > 0 ? Math.ceil(remaining / daily) : 0
  return {
    currentFee: round2((words / 1000) * price),
    dailyFee: round2((daily / 1000) * price),
    monthlyFee: round2(((daily * days) / 1000) * price),
    remainingWords: remaining,
    daysToTarget,
    monthsToTarget: daysToTarget > 0 ? Math.round((daysToTarget / 30) * 10) / 10 : 0,
    finalFee: round2((totalWords / 1000) * price),
  }
}
