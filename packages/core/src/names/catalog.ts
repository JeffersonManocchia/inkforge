/**
 * 取名器分类目录：主分类 + 子分类（子分类决定语料池与组合模板）。
 * 界面与算法共用这份定义，新增分类只需在此登记并在 generator.ts 补一个构建器。
 */
export type NameCategoryId =
  | 'person'
  | 'place-cn'
  | 'place-other'
  | 'place-universe'
  | 'faction-east'
  | 'faction-west'
  | 'art'
  | 'equipment'
  | 'treasure'

export interface NameSubCategoryDef {
  id: string
  label: string
  hint?: string
}

export interface NameCategoryDef {
  id: NameCategoryId
  label: string
  hint: string
  subCategories: NameSubCategoryDef[]
}

export const NAME_CATEGORIES: NameCategoryDef[] = [
  {
    id: 'person',
    label: '人物取名',
    hint: '姓氏 + 单/双字名，按男名、女名、通用过滤字义库',
    subCategories: [
      { id: 'n', label: '通用', hint: '男女皆可的中性名' },
      { id: 'm', label: '男名', hint: '偏阳刚、志向、才德' },
      { id: 'f', label: '女名', hint: '偏清雅、柔美、灵秀' },
    ],
  },
  {
    id: 'place-cn',
    label: '中国地名',
    hint: '意象前缀 + 地理通名（州/城/山/河/关/泽…）',
    subCategories: [
      { id: 'ancient', label: '古风地名', hint: '古城州郡、山水关津' },
      { id: 'xianxia', label: '仙侠地名', hint: '洞天福地、秘境险地' },
      { id: 'modern', label: '现代城邑', hint: '城市新区、街道社区' },
    ],
  },
  {
    id: 'place-other',
    label: '其他地名（异域）',
    hint: '音译前缀 + 西式地理通名',
    subCategories: [
      { id: 'fantasy-city', label: '西幻城邦', hint: '城堡、港口、领地、王都' },
      { id: 'fantasy-wild', label: '西幻山海', hint: '山脉、森林、荒原、遗迹' },
    ],
  },
  {
    id: 'place-universe',
    label: '宇宙星球',
    hint: '星宿/星官/神兽名 + 天体类型，可带编号',
    subCategories: [
      { id: 'planet', label: '行星', hint: '行星、巨行星、卫星、矿星…' },
      { id: 'galaxy', label: '星系星域', hint: '星系、星云、星海、星域' },
      { id: 'constellation', label: '星座星宫', hint: '星座、星宫、星图' },
    ],
  },
  {
    id: 'faction-east',
    label: '东方势力',
    hint: '意象道号 + 宗门/帮教/世家/皇朝后缀',
    subCategories: [
      { id: 'zongmen', label: '宗门', hint: '宗、门、派、阁、殿、峰、谷…' },
      { id: 'cult', label: '帮教盟会', hint: '帮、教、盟、会、堂、社…' },
      { id: 'family', label: '世家', hint: '世家、府、族、庄、院…' },
      { id: 'dynasty', label: '皇朝帝国', hint: '王朝、皇朝、帝国、神朝…' },
    ],
  },
  {
    id: 'faction-west',
    label: '西方势力',
    hint: '西幻意象前缀 + 教会/公会/学院/王国/骑士团',
    subCategories: [
      { id: 'church', label: '教会圣殿', hint: '教廷、圣殿、修道院…' },
      { id: 'guild', label: '公会佣兵', hint: '公会、商会、佣兵团、兄弟会…' },
      { id: 'academy', label: '学院', hint: '魔法学院、研究院…' },
      { id: 'kingdom', label: '王国帝国', hint: '王国、帝国、公国、城邦…' },
      { id: 'order', label: '骑士团', hint: '骑士团、军团、战团…' },
    ],
  },
  {
    id: 'art',
    label: '招式秘籍',
    hint: '功法、心法、武技、灵技、魔法五类套路',
    subCategories: [
      { id: 'gongfa', label: '功法', hint: '修饰 + 法门 + 诀/经/功/典' },
      { id: 'xinfa', label: '心法', hint: '心境意象 + 心经/心法/篇' },
      { id: 'wuji', label: '武技', hint: '招式意象 + 剑法/刀法/斩/步…' },
      { id: 'lingji', label: '灵技', hint: '元素 + 形态/效果 + 术/咒/诀' },
      { id: 'magic', label: '魔法', hint: '西幻意象 + 咏叹/之门/低语…' },
    ],
  },
  {
    id: 'equipment',
    label: '装备道具',
    hint: '丹药、符箓、阵法、法宝、热兵器、冷兵器',
    subCategories: [
      { id: 'danyao', label: '丹药', hint: '修饰 + 功效 + 丹/丸/散/膏/露' },
      { id: 'fulu', label: '符箓', hint: '道法意象 + 功效 + 符/箓' },
      { id: 'zhenfa', label: '阵法', hint: '阵理意象 + 阵/大阵/杀阵/困阵' },
      { id: 'fabao', label: '法宝', hint: '材质意象 + 威能 + 器物' },
      { id: 'hotgun', label: '热兵器', hint: '代号 + 型号 + 枪/炮/导弹' },
      { id: 'coldweapon', label: '冷兵器', hint: '意象前缀 + 剑/刀/枪/戟' },
    ],
  },
  {
    id: 'treasure',
    label: '天材地宝',
    hint: '灵药、灵矿、异火，取材中药材与天材地宝意象',
    subCategories: [
      { id: 'herb', label: '灵药灵植', hint: '药性意象 + 参/芝/莲/草/果' },
      { id: 'mineral', label: '灵矿晶石', hint: '矿脉意象 + 铁/晶/玉/髓' },
      { id: 'fire', label: '异火', hint: '火种意象 + 异火/真火/魔焰' },
    ],
  },
]

export function getCategory(id: string): NameCategoryDef {
  return NAME_CATEGORIES.find((c) => c.id === id) ?? NAME_CATEGORIES[0]
}

export function getSubCategory(categoryId: string, subId?: string): NameSubCategoryDef {
  const cat = getCategory(categoryId)
  return cat.subCategories.find((s) => s.id === subId) ?? cat.subCategories[0]
}
