import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { writeFile, readFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

let mainWindow: BrowserWindow | null = null
let projectPath = ''

function dataFile(): string {
  return join(app.getPath('userData'), 'project.json')
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  mainWindow.on('ready-to-show', () => mainWindow?.show())
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('project:load', async () => {
  try {
    const raw = await readFile(dataFile(), 'utf-8')
    return { ok: true, data: raw }
  } catch {
    return { ok: false, data: null }
  }
})

ipcMain.handle('project:save', async (_e, payload: string) => {
  try {
    const f = dataFile()
    await mkdir(dirname(f), { recursive: true })
    await writeFile(f, payload, 'utf-8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

/** 导出 docx：渲染进程生成字节数组，主进程弹窗落盘。 */
ipcMain.handle('export:save-docx', async (_e, bytes: number[], suggestedName: string) => {
  try {
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: '导出 Word 文档',
      defaultPath: suggestedName.endsWith('.docx') ? suggestedName : `${suggestedName}.docx`,
      filters: [{ name: 'Word 文档', extensions: ['docx'] }],
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    await writeFile(result.filePath, Buffer.from(bytes))
    projectPath = result.filePath
    return { ok: true, path: result.filePath }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:export-json', async (_e, payload: string, name: string) => {
  const result = await dialog.showSaveDialog(mainWindow!, {
    title: '导出项目数据',
    defaultPath: `${name}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }
  await writeFile(result.filePath, payload, 'utf-8')
  return { ok: true, path: result.filePath }
})

ipcMain.handle('project:import-json', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: '导入项目数据',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile'],
  })
  if (result.canceled || !result.filePaths.length) return { ok: false }
  const raw = await readFile(result.filePaths[0], 'utf-8')
  return { ok: true, data: raw }
})

ipcMain.handle('app:version', () => app.getVersion())
ipcMain.handle('app:data-path', () => app.getPath('userData'))
