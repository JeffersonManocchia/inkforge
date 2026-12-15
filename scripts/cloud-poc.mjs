/**
 * 云同步 PoC 诊断脚本（Node 侧）。
 * 目的：在写正式同步代码前，验证三件事：
 *  1. endpoint 数据面可达（网络层）
 *  2. publishableKey 初始化被接受（配置层）
 *  3. 未登录时 getSession 返回"未登录"而非网络/协议错误（鉴权层）
 * 真正的 OTP 登录 + 章节读写需要在 Electron 渲染进程（浏览器环境）中完成。
 */
import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk'

const PUBLIC_CONFIG = {
  endpoint: 'https://inkforge-writer.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_oWwUOj1Em50yNXSWuhZeXm_Br3QAST75V4tahVlyO4iB6Dk3nYZbqtz',
}

function ok(label) { console.log(`  [OK] ${label}`) }
function fail(label, e) { console.log(`  [FAIL] ${label}: ${e?.message || e}`) }

async function main() {
  console.log('=== 墨铸云同步 PoC 诊断 ===\n')

  let cloud
  try {
    cloud = createWorkBuddyCloud({
      endpoint: PUBLIC_CONFIG.endpoint,
      oauthRelayBaseUrl: PUBLIC_CONFIG.oauthRelayBaseUrl,
      publishableKey: PUBLIC_CONFIG.publishableKey,
    })
    ok('SDK 初始化成功')
  } catch (e) {
    fail('SDK 初始化', e)
    process.exit(1)
  }

  console.log('\n[1] 鉴权状态检查')
  try {
    const { data: session, error } = await cloud.auth.getSession()
    if (error) {
      fail('getSession', error)
    } else if (!session) {
      ok('未登录状态正确返回 null（鉴权层工作正常）')
    } else {
      ok(`已登录：${session.user?.id || 'unknown'}`)
    }
  } catch (e) {
    fail('getSession 调用', e)
  }

  console.log('\n[2] 数据面连通性（未登录查询应被 RLS 过滤为空，但不报网络错）')
  try {
    const { data, error } = await cloud.database.from('books').select('id, title').limit(1)
    if (error) {
      const msg = String(error.message || error)
      if (/fetch|network|failed|ENOTFOUND|ECONNREFUSED/i.test(msg)) {
        fail('数据面网络连通', error)
      } else {
        ok(`数据面可达（返回鉴权/RLS 提示：${msg.slice(0, 60)}）`)
      }
    } else {
      ok(`数据面可达，返回 ${Array.isArray(data) ? data.length : 0} 行（RLS 生效）`)
    }
  } catch (e) {
    fail('数据面查询', e)
  }

  console.log('\n=== 诊断结束 ===')
}

main().catch((e) => {
  console.error('PoC 未捕获异常：', e)
  process.exit(1)
})
