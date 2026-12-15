import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  shell,
  type BrowserWindowConstructorOptions,
  type MenuItemConstructorOptions,
} from 'electron'
import { writeFile, readFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

let mainWindow: BrowserWindow | null = null
const childWindows = new Map<string, BrowserWindow>()

/**
 * 草稿目录：打包后位于应用安装目录（exe 所在目录）下的 drafts；
 * 开发模式位于应用根目录（apps/desktop）下的 drafts。
 * 自动保存写入 drafts/autosave.json，方便用户直接定位与备份。
 */
function draftsDir(): string {
  const base = app.isPackaged ? dirname(app.getPath('exe')) : app.getAppPath()
  return join(base, 'drafts')
}
function draftFile(): string {
  return join(draftsDir(), 'autosave.json')
}
function legacyDataFile(): string {
  return join(app.getPath('userData'), 'project.json')
}

function preloadPath(): string {
  return join(__dirname, '../preload/preload.js')
}

function rendererUrl(): string | null {
  return process.env.ELECTRON_RENDERER_URL || null
}

function baseWebPreferences(): BrowserWindowConstructorOptions['webPreferences'] {
  return {
    preload: preloadPath(),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false,
  }
}

const THEME_BG: Record<string, string> = {
  light: '#f5f6f8',
  night: '#1a1d24',
  eye: '#e8f0e4',
  paper: '#e9e1cf',
}

function loadRenderer(win: BrowserWindow, query: Record<string, string> = {}): void {
  const devUrl = rendererUrl()
  if (devUrl) {
    const url = new URL(devUrl)
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
    win.loadURL(url.toString())
  } else if (Object.keys(query).length) {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query })
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: '墨铸 · 码字',
    backgroundColor: '#f5f6f8',
    webPreferences: baseWebPreferences(),
  })
  win.on('ready-to-show', () => win.show())
  loadRenderer(win)
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  mainWindow = win
  return win
}

interface ChildWindowSpec {
  title: string
  width: number
  height: number
  minWidth: number
  minHeight: number
}

const WINDOW_SPECS: Record<string, ChildWindowSpec> = {
  outline: { title: '墨铸 · 大纲编辑', width: 1120, height: 800, minWidth: 860, minHeight: 560 },
  mindmap: { title: '墨铸 · 思维导图', width: 1240, height: 840, minWidth: 900, minHeight: 600 },
  characters: { title: '墨铸 · 人物与关系图', width: 1360, height: 880, minWidth: 1020, minHeight: 680 },
  names: { title: '墨铸 · 取名器', width: 1120, height: 840, minWidth: 860, minHeight: 620 },
}

function openChildWindow(kind: string, theme: string): { ok: boolean; focused?: boolean } {
  const key = WINDOW_SPECS[kind] ? kind : 'outline'
  const existing = childWindows.get(key)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.focus()
    return { ok: true, focused: true }
  }
  const spec = WINDOW_SPECS[key]
  const win = new BrowserWindow({
    width: spec.width,
    height: spec.height,
    minWidth: spec.minWidth,
    minHeight: spec.minHeight,
    title: spec.title,
    backgroundColor: THEME_BG[theme] ?? THEME_BG.light,
    webPreferences: baseWebPreferences(),
  })
  loadRenderer(win, { win: key, theme: theme || 'light' })
  win.on('closed', () => {
    if (childWindows.get(key) === win) childWindows.delete(key)
  })
  childWindows.set(key, win)
  return { ok: true }
}

function setupMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        {
          label: '打开草稿目录',
          click: async () => {
            await mkdir(draftsDir(), { recursive: true })
            await shell.openPath(draftsDir())
          },
        },
        { type: 'separator' },
        { label: '退出', accelerator: 'Alt+F4', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', role: 'undo' },
        { label: '重做', accelerator: 'CmdOrCtrl+Y', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', accelerator: 'CmdOrCtrl+X', role: 'cut' },
        { label: '复制', accelerator: 'CmdOrCtrl+C', role: 'copy' },
        { label: '粘贴', accelerator: 'CmdOrCtrl+V', role: 'paste' },
        { label: '全选', accelerator: 'CmdOrCtrl+A', role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', accelerator: 'CmdOrCtrl+R', role: 'reload' },
        { label: '切换开发者工具', accelerator: 'F12', role: 'toggleDevTools' },
        { type: 'separator' },
        { label: '实际大小', accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
        { label: '放大', accelerator: 'CmdOrCtrl+=', role: 'zoomIn' },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
        { type: 'separator' },
        { label: '切换全屏', accelerator: 'F11', role: 'togglefullscreen' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { label: '最小化', accelerator: 'CmdOrCtrl+M', role: 'minimize' },
        { label: '关闭窗口', accelerator: 'CmdOrCtrl+W', role: 'close' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于墨铸',
          click: () => {
            void dialog.showMessageBox({
              type: 'info',
              title: '关于墨铸',
              message: '墨铸 · 码字',
              detail: `版本 ${app.getVersion()}\n自动保存目录：${draftsDir()}`,
              buttons: ['确定'],
            })
          },
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(() => {
  setupMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// ------------------------------------------------------------------ 项目读写 / 自动保存

ipcMain.handle('project:load', async () => {
  try {
    const file = existsSync(draftFile()) ? draftFile() : legacyDataFile()
    const raw = await readFile(file, 'utf-8')
    return { ok: true, data: raw, path: file }
  } catch {
    return { ok: false, data: null }
  }
})

ipcMain.handle('project:save', async (e, payload: string) => {
  try {
    const dir = draftsDir()
    await mkdir(dir, { recursive: true })
    const file = draftFile()
    await writeFile(file, payload, 'utf-8')
    // 通知其它窗口：数据已更新（避免互相覆盖）
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue
      if (w.webContents === e.sender) continue
      w.webContents.send('project:updated', payload)
    }
    return { ok: true, path: file, savedAt: Date.now() }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:drafts-path', () => ({ dir: draftsDir(), file: draftFile() }))

// ------------------------------------------------------------------ 独立窗口

ipcMain.handle('window:open', (_e, kind: string, theme: string) => openChildWindow(kind, theme))

// ------------------------------------------------------------------ 导出 / 导入

/** 导出 docx：渲染进程生成字节数组，主进程弹窗落盘。 */
ipcMain.handle('export:save-docx', async (_e, bytes: number[], suggestedName: string) => {
  try {
    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: '导出 Word 文档',
      defaultPath: suggestedName.endsWith('.docx') ? suggestedName : `${suggestedName}.docx`,
      filters: [{ name: 'Word 文档', extensions: ['docx'] }],
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    await writeFile(result.filePath, Buffer.from(bytes))
    return { ok: true, path: result.filePath }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:export-json', async (_e, payload: string, name: string) => {
  const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
    title: '导出项目数据',
    defaultPath: `${name}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }
  await writeFile(result.filePath, payload, 'utf-8')
  return { ok: true, path: result.filePath }
})

ipcMain.handle('project:import-json', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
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
