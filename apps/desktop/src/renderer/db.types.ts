/** 云数据库 schema 类型，供 SDK 泛型推断（否则 postgrest 把 row 推断为 never）。 */
export interface Database {
  Tables: {
    books: {
      Row: {
        id: string
        owner_id: string
        owner_name: string | null
        title: string
        author: string | null
        data: Record<string, unknown>
        created_at: string
        updated_at: string
      }
      Insert: {
        id: string
        title: string
        author?: string | null
        data?: Record<string, unknown>
        updated_at?: string
      }
      Update: {
        title?: string
        author?: string | null
        data?: Record<string, unknown>
        updated_at?: string
      }
      Relationships: []
    }
    chapters: {
      Row: {
        id: string
        owner_id: string
        book_id: string
        title: string
        content: string
        rev: number
        hash: string | null
        updated_at: string
      }
      Insert: {
        id: string
        book_id: string
        title: string
        content?: string
        rev?: number
        hash?: string | null
        updated_at?: string
      }
      Update: {
        title?: string
        content?: string
        rev?: number
        hash?: string | null
        updated_at?: string
      }
      Relationships: []
    }
  }
  Views: Record<string, never>
  Functions: Record<string, never>
}
