/**
 * WorkBuddy 云同步适配器：实现 core 的 SyncAdapter 接口。
 * 数据表：books（整书 JSONB）、chapters（章节正文 + rev + hash）。
 */
import type {
  SyncAdapter, SyncUser, SyncResult, ChapterSnapshot, MergeOutcome,
  Book, Chapter, ID,
} from '@inkforge/core'
import { contentHash, defaultMerge } from '@inkforge/core'
import { cloud } from './cloud'

export class WorkbuddySyncAdapter implements SyncAdapter {
  readonly kind = 'workbuddy' as const

  async signIn(): Promise<SyncUser | null> {
    // 登录由 UI 层用 sendOtp + verifyOtp 完成（见 LoginDialog），此处仅返回当前 session。
    return this.currentUser()
  }

  async signOut(): Promise<void> {
    await cloud.auth.signOut()
  }

  async currentUser(): Promise<SyncUser | null> {
    const { data: session, error } = await cloud.auth.getSession()
    if (error || !session) return null
    return { id: session.user.id, name: session.user.name || undefined }
  }

  async pullBooks(): Promise<Book[]> {
    const { data, error } = await cloud.database.from('books').select('data')
    if (error || !data) return []
    return (data as Array<{ data: Book }>).map((r) => r.data).filter(Boolean)
  }

  async pushBook(book: Book): Promise<SyncResult> {
    const { error } = await cloud.database.from('books').upsert(
      {
        id: book.id,
        title: book.title,
        author: book.author,
        data: book,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    )
    return error ? { ok: false, error: error.message } : { ok: true }
  }

  async pullChapter(chapterId: ID): Promise<ChapterSnapshot | null> {
    const { data, error } = await cloud.database
      .from('chapters')
      .select('id, book_id, title, content, rev, hash, updated_at')
      .eq('id', chapterId)
      .maybeSingle()
    if (error || !data) return null
    const r = data as Record<string, unknown>
    return {
      chapterId: r.id as string,
      bookId: r.book_id as string,
      title: r.title as string,
      content: r.content as string,
      rev: r.rev as number,
      hash: r.hash as string,
      updatedAt: Date.parse(r.updated_at as string),
    }
  }

  async pushChapter(chapter: Chapter, bookId: ID): Promise<SyncResult> {
    const { error } = await cloud.database.from('chapters').upsert(
      {
        id: chapter.id,
        book_id: bookId,
        title: chapter.title,
        content: chapter.content,
        rev: chapter.rev,
        hash: chapter.hash || contentHash(chapter.content),
        updated_at: new Date(chapter.updatedAt || Date.now()).toISOString(),
      },
      { onConflict: 'id' }
    )
    return error ? { ok: false, error: error.message } : { ok: true }
  }

  merge(local: Chapter, remote: ChapterSnapshot): MergeOutcome {
    return defaultMerge(local, remote)
  }
}
