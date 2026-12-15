/**
 * WorkBuddy 云服务客户端（渲染进程唯一实例）。
 * publicConfig 来自开通云服务时的返回值；endpoint 必须由它提供，不可硬编码域名以外的地址。
 */
import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk'
import type { Database } from './db.types'

export const PUBLIC_CONFIG = {
  endpoint: 'https://inkforge-writer.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_oWwUOj1Em50yNXSWuhZeXm_Br3QAST75V4tahVlyO4iB6Dk3nYZbqtz',
}

export const cloud = createWorkBuddyCloud<Database>({
  endpoint: PUBLIC_CONFIG.endpoint,
  oauthRelayBaseUrl: PUBLIC_CONFIG.oauthRelayBaseUrl,
  publishableKey: PUBLIC_CONFIG.publishableKey,
})
