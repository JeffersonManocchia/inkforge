import { contextBridge, ipcRenderer } from 'electron'

const api = {
  loadProject: () => ipcRenderer.invoke('project:load'),
  saveProject: (payload: string) => ipcRenderer.invoke('project:save', payload),
  exportDocx: (bytes: number[], name: string) => ipcRenderer.invoke('export:save-docx', bytes, name),
  exportJson: (payload: string, name: string) => ipcRenderer.invoke('project:export-json', payload, name),
  importJson: () => ipcRenderer.invoke('project:import-json'),
  version: () => ipcRenderer.invoke('app:version'),
  dataPath: () => ipcRenderer.invoke('app:data-path'),
}

contextBridge.exposeInMainWorld('inkforge', api)

export type InkforgeAPI = typeof api
