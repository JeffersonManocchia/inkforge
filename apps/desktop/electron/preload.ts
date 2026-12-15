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
