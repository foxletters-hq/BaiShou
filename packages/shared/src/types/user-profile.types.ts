/**
 * 单个小窝（Vault）独立的个人身份与图谱唤醒信息
 */
export interface VaultIdentityProfile {
  nickname: string // 该小窝内的昵称 / 图谱自称
  /** 生日 YYYY-MM-DD；图谱唤醒时收集 */
  birthday?: string | null
  /** 性别；图谱唤醒时收集 */
  gender?: UserGender | null
  /** 自定义性别文本（当 gender === 'other' 时选填或必填） */
  customGender?: string | null
  /** 是否在个人资料卡中展示生日和性别（默认为 true） */
  showIdentityInProfile?: boolean
  /** 是否向 AI 伙伴发送生日与性别等个人信息（默认为 true） */
  shareIdentityWithCompanion?: boolean
  /** 该小窝是否已确认过图谱自称（唤醒状态） */
  graphSelfNameConfigured?: boolean
}

/**
 * 个人资料主模型
 */
export interface UserProfile {
  nickname: string // 昵称（当前小窝解析值，兼容旧字段）
  /** 生日 YYYY-MM-DD；图谱唤醒时收集 */
  birthday?: string | null
  /** 性别；图谱唤醒时收集 */
  gender?: UserGender | null
  /** 自定义性别文本（当 gender === 'other' 时选填或必填） */
  customGender?: string | null
  /** 是否在个人资料卡中展示生日和性别（默认为 true） */
  showIdentityInProfile?: boolean
  /** 是否向 AI 伙伴发送生日与性别等个人信息（默认为 true） */
  shareIdentityWithCompanion?: boolean
  /** 按小窝（vaultId）独立存储的个人身份与图谱唤醒信息 */
  vaultProfiles?: Record<string, VaultIdentityProfile>
  avatarPath: string | null // 头像文件绝对或相对路径
  avatarFileMissing?: boolean // 头像文件不存在标记（运行时检测，不持久化）
  /** 对话壁纸图片存储路径（工作区相对路径如 backgrounds/xxx.jpg，未启用时为 null） */
  chatBackgroundPath?: string | null
  /** 对话壁纸柔焦半径（px） */
  chatBackgroundBlur?: number
  /** 对话壁纸暗角遮罩深度（持久化 0–80，界面滑杆映射为 20%–100% 透光度） */
  chatBackgroundOverlayOpacity?: number
  activePersonaId: string // 当前激活的身份卡 ID
  personas: Record<string, Persona> // 所有身份卡字典（键为 personaId）
  recentPersonaIds?: string[] // 最近使用的身份卡 ID 列表（用于快速切换）
}

/** 用户性别（图谱唤醒 / 身份资料） */
export type UserGender = 'male' | 'female' | 'other' | 'unspecified'
export const USER_GENDERS: readonly UserGender[] = [
  'male',
  'female',
  'other',
  'unspecified'
] as const

/**
 * 独立身份卡与对应的事实集
 */
export interface Persona {
  id: string // 身份卡 ID
  facts: Record<string, string> // 具体事实映射记录，例如：{'职业': '程序员', '爱好': '打游戏'}
}
