import { contextBridge, ipcRenderer } from 'electron'

const api = {
  loadProject: () => ipcRenderer.invoke('project:load'),
  saveProject: (payload: string) => ipcRenderer.invoke('project:save', payload),
  /** 同步保存：窗口关闭（beforeunload）时使用，确保退出前完成落盘。 */
  saveProjectSync: (payload: string) => ipcRenderer.sendSync('project:save-sync', payload),
  draftsPath: () => ipcRenderer.invoke('project:drafts-path'),
  exportDocx: (bytes: number[] | Uint8Array, name: string) =>
    ipcRenderer.invoke('export:save-docx', bytes, name),
  exportJson: (payload: string, name: string) => ipcRenderer.invoke('project:export-json', payload, name),
  importJson: () => ipcRenderer.invoke('project:import-json'),
  version: () => ipcRenderer.invoke('app:version'),
  dataPath: () => ipcRenderer.invoke('app:data-path'),
  openWindow: (kind: string, theme: string) => ipcRenderer.invoke('window:open', kind, theme),
  /** 主窗口被请求关闭（子窗口检查通过后）：由渲染进程决定是否弹云端同步确认。 */
  onCloseRequested: (cb: () => void) => {
    const listener = () => cb()
    ipcRenderer.on('app:close-requested', listener)
    return () => {
      ipcRenderer.removeListener('app:close-requested', listener)
    }
  },
  quitNow: () => ipcRenderer.invoke('app:quit-now'),
  /** 主进程代取远程文本（敏感词词库在线更新）。 */
  fetchText: (url: string) => ipcRenderer.invoke('net:fetch-text', url),
  /** AI 服务配置（主进程持有 Key，这里只返回脱敏状态）。 */
  aiGetConfig: () => ipcRenderer.invoke('ai:get-config'),
  /** 保存某家服务商的 Key / Base URL / 模型列表 / 当前模型（自定义服务还可改名）；未传入的字段保持原值。 */
  aiSaveProvider: (
    providerId: string,
    patch: { apiKey?: string | null; baseUrl?: string; model?: string; models?: string[]; name?: string }
  ) => ipcRenderer.invoke('ai:save-provider', providerId, patch),
  /** 新增自定义 OpenAI 兼容服务（名称、Base URL、可选 Key 与默认模型）。 */
  aiAddProvider: (payload: { name: string; baseUrl: string; apiKey?: string; model?: string; models?: string[] }) =>
    ipcRenderer.invoke('ai:add-provider', payload),
  /** 删除自定义服务（内置预设不可删）。 */
  aiRemoveProvider: (providerId: string) => ipcRenderer.invoke('ai:remove-provider', providerId),
  /** 从服务商 /models 拉取模型列表（只读 GET，用已保存的 Base URL 与 Key）。 */
  aiFetchModels: (providerId: string) => ipcRenderer.invoke('ai:fetch-models', providerId),
  /** 查询某家厂商的剩余额度（只读 GET，不触发推理与扣费）。 */
  aiQueryQuota: (providerId: string) => ipcRenderer.invoke('ai:query-quota', providerId),
  /** 设置默认 AI 服务（AI 核对 / 润色 / 取名未指定服务商时使用）。 */
  aiSetActiveProvider: (providerId: string) => ipcRenderer.invoke('ai:set-active-provider', providerId),
  /** AI 对话补全（主进程携带 Key 转发；会调用模型并产生推理费用）。 */
  aiChat: (req: {
    providerId?: string
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    temperature?: number
    maxTokens?: number
    /** 可选请求 ID：窗口关闭时用 aiChatAbort 取消进行中的请求 */
    requestId?: string
  }) => ipcRenderer.invoke('ai:chat', req),
  /** 取消进行中的 AI 请求（如关闭续写窗口时释放免费模型并发）。 */
  aiChatAbort: (requestId: string) => ipcRenderer.invoke('ai:chat-abort', requestId),
  /** 用系统浏览器打开 http/https 链接（申请 Key、查看额度控制台）。 */
  openExternal: (url: string) => ipcRenderer.invoke('app:open-external', url),
  /** 独立窗口把选中细纲插入主窗口正文光标处。 */
  insertIntoMainEditor: (text: string) => ipcRenderer.send('editor:insert-text', text),
  /** 主窗口接收来自独立窗口的插入文本。 */
  onInsertText: (cb: (text: string) => void) => {
    const listener = (_event: unknown, text: string) => cb(text)
    ipcRenderer.on('editor:insert-text', listener)
    return () => {
      ipcRenderer.removeListener('editor:insert-text', listener)
    }
  },
  onProjectUpdated: (cb: (payload: string) => void) => {
    const listener = (_event: unknown, payload: string) => cb(payload)
    ipcRenderer.on('project:updated', listener)
    return () => {
      ipcRenderer.removeListener('project:updated', listener)
    }
  },
}

contextBridge.exposeInMainWorld('inkforge', api)

export type InkforgeAPI = typeof api
