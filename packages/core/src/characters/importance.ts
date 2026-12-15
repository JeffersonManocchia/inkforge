/**
 * 角色重要性：统一的可选档位、排序权重与关系图节点半径。
 * 人物列表按此排序，关系图用节点大小区分主次，避免主次不分。
 */
import type { CharacterImportance } from '../types.js'

export const CHARACTER_IMPORTANCES: CharacterImportance[] = [
  '男一',
  '女一',
  '男二',
  '女二',
  '男三',
  '女三',
  '重要配角',
  '配角',
  '反派',
  '龙套',
]

const RANK: Record<CharacterImportance, number> = {
  男一: 1,
  女一: 1,
  男二: 2,
  女二: 2,
  男三: 3,
  女三: 3,
  重要配角: 4,
  配角: 5,
  反派: 5,
  龙套: 6,
}

/** 未设置重要性的角色排在最后；未知值同样排最后。 */
export function importanceRank(importance?: string): number {
  return (importance && RANK[importance as CharacterImportance]) || 99
}

/** 按重要性升序排序（稳定排序，同档保持原有顺序）。 */
export function sortCharactersByImportance<T extends { importance?: string }>(list: T[]): T[] {
  return list
    .map((item, index) => ({ item, index, rank: importanceRank(item.importance) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((x) => x.item)
}

/** 关系图节点半径：主角更大、龙套更小，未设置时取默认值。 */
export function importanceRadius(importance?: string): number {
  switch (importance) {
    case '男一':
    case '女一':
      return 31
    case '男二':
    case '女二':
      return 27
    case '男三':
    case '女三':
    case '重要配角':
      return 24
    case '配角':
    case '反派':
      return 21
    case '龙套':
      return 17
    default:
      return 23
  }
}

/** 用于展示的短标签级别：lead=主角级，support=重要配角，minor=龙套。 */
export function importanceLevel(importance?: string): 'lead' | 'support' | 'minor' | 'none' {
  const r = importanceRank(importance)
  if (r <= 2) return 'lead'
  if (r <= 4) return 'support'
  if (r <= 6) return 'minor'
  return 'none'
}
