/** 码字统计：实时速度、时长、空闲时间、稿费预测。 */
import type { WritingSession, ID } from '../types.js'
import { countChineseWords } from '../document/blocks.js'

export interface LiveStats {
  sessionChars: number
  totalChars: number
  speed: number
  activeMs: number
  idleMs: number
  activeSince: number
}

export interface StatsTrackerSnapshot {
  startChars: number
  lastChars: number
  startedAt: number
  lastInputAt: number
  activeMs: number
  idleMs: number
  charsAdded: number
  charsDeleted: number
}

export class StatsTracker {
  private s: StatsTrackerSnapshot

  constructor(startText: string, now = Date.now()) {
    const n = countChineseWords(startText)
    this.s = {
      startChars: n,
      lastChars: n,
      startedAt: now,
      lastInputAt: now,
      activeMs: 0,
      idleMs: 0,
      charsAdded: 0,
      charsDeleted: 0,
    }
  }

  /** 每次正文变化调用；空闲阈值默认 3 秒。 */
  update(text: string, now = Date.now(), idleThresholdMs = 3000): void {
    const n = countChineseWords(text)
    const delta = n - this.s.lastChars
    const gap = now - this.s.lastInputAt
    if (gap > idleThresholdMs) this.s.idleMs += gap - idleThresholdMs
    else this.s.activeMs += gap
    if (delta > 0) this.s.charsAdded += delta
    else if (delta < 0) this.s.charsDeleted += -delta
    this.s.lastChars = n
    this.s.lastInputAt = now
  }

  snapshot(totalChars = 0, now = Date.now()): LiveStats {
    const activeMin = Math.max(1 / 60, this.s.activeMs / 60000)
    return {
      sessionChars: Math.max(0, this.s.lastChars - this.s.startChars),
      totalChars,
      speed: Math.round(Math.max(0, this.s.charsAdded - this.s.charsDeleted) / activeMin),
      activeMs: this.s.activeMs,
      idleMs: this.s.idleMs,
      activeSince: this.s.startedAt,
    }
  }

  toSession(bookId: ID, chapterId: ID, now = Date.now()): WritingSession {
    return {
      id: `s${now}`,
      bookId,
      chapterId,
      startedAt: this.s.startedAt,
      endedAt: now,
      charsAdded: this.s.charsAdded,
      charsDeleted: this.s.charsDeleted,
      activeMs: this.s.activeMs,
      idleMs: this.s.idleMs,
    }
  }
}

export function predictEarnings(chars: number, pricePerThousand: number): number {
  return Math.round((chars / 1000) * pricePerThousand * 100) / 100
}
