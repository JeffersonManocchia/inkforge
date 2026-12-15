import { contextBridge, ipcRenderer } from 'electron'

const api = {
  loadProject: () => ipcRenderer.invoke('project:load'),
  saveProject: (payload: string) => ipcRenderer.invoke('project:save', payload),
  /** 同步保存：窗口关闭（beforeunload）时使用，确保退出前完成落盘。 */
  saveProjectSync: (payload: string) => ipcRenderer.sendSync('project:save-sync', payload),
  draftsPath: () => ipcRenderer.invoke('project:drafts-path'),
  exportDocx: (bytes: number[], name: string) => ipcRenderer.invoke('export:save-docx', bytes, name),
  exportJson: (payload: string, name: string) => ipcRenderer.invoke('project:export-json', payload, name),
  importJson: () => ipcRenderer.invoke('project:import-json'),
  version: () => ipcRenderer.invoke('app:version'),
  dataPath: () => ipcRenderer.invoke('app:data-path'),
  openWindow: (kind: string, theme: string) => ipcRenderer.invoke('window:open', kind, theme),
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
