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
import { writeFile, readFile, mkdir, rename } from 'node:fs/promises'
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { registerAiIpc } from './ai'

let mainWindow: BrowserWindow | null = null
const childWindows = new Map<string, BrowserWindow>()
/** 主窗口关闭已通过渲染进程确认（云端同步/直接退出），放行 close 事件。 */
let forceClose = false

// 开发/自动化调试：通过环境变量开启远程调试端口与软件渲染（需在 app ready 前设置）
if (process.env.INKFORGE_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.INKFORGE_DEBUG_PORT)
}
if (process.env.INKFORGE_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration()
}
// 隔离数据目录（便携模式 / 自动化测试）：连 Chromium 的 userData 也挪到同一目录下，
// 避免与本机已打开实例争用缓存锁，也保证测试不触碰真实用户数据。
if (process.env.INKFORGE_DATA_DIR) {
  app.setPath('userData', join(process.env.INKFORGE_DATA_DIR, 'userdata'))
}

/**
 * 草稿目录：打包后位于应用安装目录（exe 所在目录）下的 drafts；
 * 开发模式位于应用根目录（apps/desktop）下的 drafts。
 * 自动保存写入 drafts/autosave.json，方便用户直接定位与备份。
 */
function draftsDir(): string {
  // INKFORGE_DATA_DIR 可把草稿目录指向自定义位置（便携模式 / 自动化测试隔离）
  const override = process.env.INKFORGE_DATA_DIR
  if (override) return join(override, 'drafts')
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
  win.on('close', (e) => {
    if (forceClose) return
    // 渲染进程异常时直接允许关闭，避免窗口卡死无法退出
    if (win.webContents.isCrashed()) return
    // 规则：工作台独立窗口还开着时，不允许关闭主窗口
    if (childWindows.size > 0) {
      e.preventDefault()
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        title: '墨铸 · 提示',
        message: '还有工作台窗口未关闭',
        detail: '请先关闭大纲 / 思维导图 / 人物 / 取名器 / 灵感随笔 / 小说节点 / AI 额度等独立窗口，再关闭主窗口。',
        buttons: ['知道了'],
        noLink: true,
      })
      return
    }
    // 交给渲染进程判断是否需要对云端同步做确认；确认后调用 app:quit-now
    e.preventDefault()
    win.webContents.send('app:close-requested')
  })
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
  notes: { title: '墨铸 · 灵感随笔', width: 1080, height: 800, minWidth: 820, minHeight: 560 },
  storynodes: { title: '墨铸 · 小说节点', width: 1240, height: 840, minWidth: 940, minHeight: 600 },
  ai: { title: '墨铸 · AI 服务与额度', width: 1120, height: 820, minWidth: 900, minHeight: 620 },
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
  // 独立工作台窗口不显示应用菜单栏（只保留主窗口的中文菜单）
  win.removeMenu()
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

// 单实例锁：多个实例共用同一 userData 会争用 Chromium 缓存目录
// （报错 Unable to move the cache: 拒绝访问 (0x5) / Unable to create cache），
// 且并发写同一份 drafts/autosave.json 有互相覆盖的风险。
// 重复启动时聚焦已有窗口，不再创建第二个实例。userData 隔离目录各自持有独立锁，互不影响。
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const w = mainWindow
    if (!w || w.isDestroyed()) return
    if (w.isMinimized()) w.restore()
    w.show()
    w.focus()
  })

  app.whenReady().then(() => {
    registerAiIpc()
    setupMenu()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// 退出前等待正在进行的草稿写入完成，避免写到一半被退出打断（曾导致草稿被截断为 0 字节）
app.on('before-quit', (e) => {
  if (quitting) return
  if (pendingSaves > 0) {
    e.preventDefault()
    quitting = true
    void saveChain.then(() => app.exit(0))
  }
})

// ------------------------------------------------------------------ 项目读写 / 自动保存

/**
 * 原子写入：先写临时文件再重命名覆盖，进程中途退出也不会破坏原草稿。
 * （直接 writeFile 会先截断原文件，若此刻进程退出，草稿就变成了 0 字节。）
 */
async function atomicWrite(file: string, payload: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, payload, 'utf-8')
  await rename(tmp, file)
}

function atomicWriteSync(file: string, payload: string): void {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, payload, 'utf-8')
  renameSync(tmp, file)
}

/** 保存写入串行队列 + 序号，保证多窗口并发保存时后发的更新不被先发的覆盖。 */
let saveChain: Promise<unknown> = Promise.resolve()
let pendingSaves = 0
let latestSeq = 0
let writtenSeq = 0
let quitting = false

/** 校验保存负载：只接受合法 JSON 对象，拒绝空串/损坏内容覆盖草稿。 */
function validPayload(payload: unknown): payload is string {
  if (typeof payload !== 'string' || payload.trim().length < 2) return false
  try {
    const v = JSON.parse(payload)
    return !!v && typeof v === 'object'
  } catch {
    return false
  }
}

ipcMain.handle('project:load', async () => {
  try {
    let file = draftFile()
    // 草稿文件缺失或为空（例如上次异常退出）时，回退读取旧的 userData 存档
    if (!existsSync(file) || statSync(file).size === 0) file = legacyDataFile()
    if (!existsSync(file)) return { ok: false, data: null, missing: true }
    const raw = await readFile(file, 'utf-8')
    if (!raw || !raw.trim()) return { ok: false, data: null, missing: true }
    return { ok: true, data: raw, path: file }
  } catch {
    return { ok: false, data: null, missing: false }
  }
})

ipcMain.handle('project:save', async (e, payload: string) => {
  if (!validPayload(payload)) return { ok: false, error: 'empty-or-invalid-payload' }
  const sender = e.sender
  const mySeq = ++latestSeq
  pendingSaves++
  const run = saveChain
    .then(async () => {
      if (mySeq < writtenSeq) return { ok: true, skipped: true, savedAt: Date.now() }
      const dir = draftsDir()
      await mkdir(dir, { recursive: true })
      const file = draftFile()
      await atomicWrite(file, payload)
      writtenSeq = mySeq
      // 通知其它窗口：数据已更新（避免互相覆盖）
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.isDestroyed() || w.webContents === sender) continue
        w.webContents.send('project:updated', payload)
      }
      return { ok: true, path: file, savedAt: Date.now() }
    })
    .catch((err) => ({ ok: false, error: String(err) }))
  saveChain = run.then(
    () => { pendingSaves-- },
    () => { pendingSaves-- }
  )
  return run
})

/**
 * 同步保存通道：窗口 beforeunload 时使用。
 * 同步 IPC 保证在窗口销毁/进程退出之前完成落盘，不受退出时序影响。
 */
ipcMain.on('project:save-sync', (e, payload: unknown) => {
  if (!validPayload(payload)) {
    e.returnValue = { ok: false, error: 'empty-or-invalid-payload' }
    return
  }
  const mySeq = ++latestSeq
  try {
    const dir = draftsDir()
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const file = draftFile()
    atomicWriteSync(file, payload)
    writtenSeq = mySeq
    e.returnValue = { ok: true, path: file, savedAt: Date.now() }
  } catch (err) {
    e.returnValue = { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:drafts-path', () => ({ dir: draftsDir(), file: draftFile() }))

// ------------------------------------------------------------------ 独立窗口

ipcMain.handle('window:open', (_e, kind: string, theme: string) => openChildWindow(kind, theme))

/** 独立窗口（小说节点）把选中的细纲插入主窗口正文光标处。 */
ipcMain.on('editor:insert-text', (_e, text: unknown) => {
  const str = typeof text === 'string' ? text.slice(0, 200_000) : ''
  if (!str) return
  const w = mainWindow
  if (!w || w.isDestroyed()) return
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
  w.webContents.send('editor:insert-text', str)
})

/** 渲染进程确认退出的时机（云端同步确认/直接退出之后）由这里放行主窗口关闭。 */
ipcMain.handle('app:quit-now', () => {
  forceClose = true
  const w = mainWindow
  if (w && !w.isDestroyed()) w.close()
  else app.quit()
  return true
})

/** 主进程代取远程文本（用于敏感词词库在线更新，绕开渲染进程 CORS）。 */
ipcMain.handle('net:fetch-text', async (_e, url: string) => {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: '仅支持 http/https 链接' }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 12000)
    try {
      const res = await fetch(u.toString(), { signal: ctrl.signal, redirect: 'follow' })
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
      const text = await res.text()
      return { ok: true, text: text.slice(0, 2_000_000) }
    } finally {
      clearTimeout(timer)
    }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

// ------------------------------------------------------------------ 导出 / 导入

/** 导出 docx：渲染进程生成字节数组，主进程弹窗落盘。 */
ipcMain.handle('export:save-docx', async (_e, bytes: number[] | Uint8Array, suggestedName: string, directPath?: string) => {
  try {
    let filePath = typeof directPath === 'string' && directPath ? directPath : ''
    // 自动化/无头场景：设置 INKFORGE_EXPORT_DIR 后直接写入该目录，不弹保存框
    if (!filePath && process.env.INKFORGE_EXPORT_DIR) {
      const safe = (suggestedName || '墨铸导出').replace(/[\\/:*?"<>|]/g, '_')
      filePath = join(process.env.INKFORGE_EXPORT_DIR, safe.endsWith('.docx') ? safe : `${safe}.docx`)
    }
    if (!filePath) {
      const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
        title: '导出 Word 文档',
        defaultPath: suggestedName.endsWith('.docx') ? suggestedName : `${suggestedName}.docx`,
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      })
      if (result.canceled || !result.filePath) return { ok: false, canceled: true }
      filePath = result.filePath
    }
    if (!bytes || bytes.length < 2) return { ok: false, error: '导出内容为空' }
    // 目标目录可能尚不存在（首次导出到新建文件夹 / 自动化导出目录）
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, Buffer.from(bytes as Uint8Array))
    return { ok: true, path: filePath }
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
