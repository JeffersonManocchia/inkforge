/**
 * 同步适配器：把「云端」抽象成接口，PoC 阶段可切换 WorkBuddy 云服务 / 自建后端 / 本地。
 * 这样即便 WorkBuddy SDK 在 Electron 中接入失败，上层代码无需改动。
 */
import type { Book, Chapter, ID } from '../types.js'
import { contentHash } from '../document/blocks.js'

export interface SyncUser {
  id: string
  name?: string
}

export interface ChapterSnapshot {
  chapterId: ID
  bookId: ID
  title: string
  content: string
  rev: number
  hash: string
  updatedAt: number
}

export interface SyncResult {
  ok: boolean
  error?: string
}

export interface SyncAdapter {
  readonly kind: 'workbuddy' | 'custom' | 'local'
  signIn(): Promise<SyncUser | null>
  signOut(): Promise<void>
  currentUser(): Promise<SyncUser | null>
  pullBooks(): Promise<Book[]>
  pushBook(book: Book): Promise<SyncResult>
  pullChapter(chapterId: ID): Promise<ChapterSnapshot | null>
  pushChapter(chapter: Chapter, bookId: ID): Promise<SyncResult>
  /** 把本地章节与云端快照合并；返回合并后的正文。 */
  merge(local: Chapter, remote: ChapterSnapshot): MergeOutcome
}

export interface MergeOutcome {
  content: string
  strategy: 'local' | 'remote' | 'conflict'
  conflictCopy?: string
}

/** 默认合并策略：rev 高者胜；rev 相同但 hash 不同则保留本地并产出冲突副本。 */
export function defaultMerge(local: Chapter, remote: ChapterSnapshot): MergeOutcome {
  if (remote.rev > local.rev) {
    return { content: remote.content, strategy: 'remote' }
  }
  if (remote.rev === local.rev && remote.hash !== contentHash(local.content)) {
    return {
      content: local.content,
      strategy: 'conflict',
      conflictCopy: remote.content,
    }
  }
  return { content: local.content, strategy: 'local' }
}

/** 本地适配器：完全离线，数据落 localStorage / 文件，供 PoC 前与离线模式使用。 */
export class LocalSyncAdapter implements SyncAdapter {
  readonly kind = 'local' as const
  private prefix = 'inkforge:local:'

  async signIn(): Promise<SyncUser | null> {
    return { id: 'local-user', name: '本地用户' }
  }
  async signOut(): Promise<void> {
    /* noop */
  }
  async currentUser(): Promise<SyncUser | null> {
    return { id: 'local-user', name: '本地用户' }
  }

  async pullBooks(): Promise<Book[]> {
    return []
  }
  async pushBook(): Promise<SyncResult> {
    return { ok: true }
  }
  async pullChapter(): Promise<ChapterSnapshot | null> {
    return null
  }
  async pushChapter(): Promise<SyncResult> {
    return { ok: true }
  }
  merge(local: Chapter, remote: ChapterSnapshot): MergeOutcome {
    return defaultMerge(local, remote)
  }
}
