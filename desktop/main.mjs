// Tiến trình chính của app máy tính (Electron).
// - Mở giao diện React đã build (desktop/app) qua giao thức riêng app://kho/
// - Giữ kho dữ liệu SQLite ở file trên ổ đĩa (db-host.mjs), giao diện gọi qua IPC.
// - Mỗi ngày tự sao lưu một bản khi mở app; luôn sao lưu trước khi khôi phục.
import { app, BrowserWindow, Menu, ipcMain, net, protocol, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openHost } from './db-host.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const APP_DIR = path.join(here, 'app')
const ORIGIN = 'app://kho'
// Chạy cùng `npm run dev` ở thư mục gốc: WMS_DEV_URL=http://localhost:5173 npm start
const DEV_URL = process.env.WMS_DEV_URL || ''

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
])

// Thư mục dữ liệu tên không dấu (tên hiển thị "Trợ lý kho" có dấu), cố định qua các bản cập nhật.
app.setPath('userData', path.join(app.getPath('appData'), 'tro-ly-kho'))

// Chỉ một cửa sổ app: mở lần hai thì đưa cửa sổ cũ lên (tránh hai nơi cùng ghi một file).
if (!app.requestSingleInstanceLock()) app.quit()

let win = null
let host = null

const dataDir = () => path.join(app.getPath('userData'), 'data')
const backupDir = () => path.join(app.getPath('userData'), 'backups')

function serveApp() {
  protocol.handle('app', (req) => {
    const url = new URL(req.url)
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
    const file = path.resolve(APP_DIR, rel)
    if (file !== APP_DIR && !file.startsWith(APP_DIR + path.sep)) return new Response('Không tìm thấy', { status: 404 })
    return net.fetch(pathToFileURL(file).toString())
  })
}

/** Chỉ trang của chính app được gọi kho dữ liệu. */
function trusted(event) {
  const url = event.senderFrame?.url ?? ''
  return url.startsWith(`${ORIGIN}/`) || (DEV_URL !== '' && url.startsWith(DEV_URL))
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('Không được phép truy cập dữ liệu.')
    return fn(...args)
  })
}

function registerDb() {
  handle('db:ready', () => host.ready())
  handle('db:query', (sql, bind) => host.query(String(sql), Array.isArray(bind) ? bind : []))
  handle('db:batch', (statements) => host.batch(Array.isArray(statements) ? statements : []))
  handle('db:export', (settings) => host.exportDb(settings ?? {}))
  handle('db:inspect', (bytes) => host.inspectDb(new Uint8Array(bytes)))
  handle('db:restore', (bytes) => host.restoreDb(new Uint8Array(bytes)))
}

function buildMenu() {
  const template = [
    {
      label: 'Tệp',
      submenu: [
        { label: 'Mở thư mục sao lưu tự động', click: () => shell.openPath(backupDir()) },
        { label: 'Mở thư mục dữ liệu', click: () => shell.openPath(dataDir()) },
        { type: 'separator' },
        { role: 'quit', label: 'Thoát' },
      ],
    },
    { role: 'editMenu', label: 'Sửa' },
    {
      label: 'Xem',
      submenu: [
        { role: 'reload', label: 'Tải lại' },
        { role: 'toggleDevTools', label: 'Công cụ nhà phát triển' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Cỡ chữ mặc định' },
        { role: 'zoomIn', label: 'Phóng to' },
        { role: 'zoomOut', label: 'Thu nhỏ' },
        { role: 'togglefullscreen', label: 'Toàn màn hình' },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    title: 'Trợ lý kho',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  // Liên kết ra ngoài mở bằng trình duyệt của máy, không mở trong app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${ORIGIN}/`) && !(DEV_URL && url.startsWith(DEV_URL))) e.preventDefault()
  })
  win.loadURL(DEV_URL || `${ORIGIN}/index.html`)
}

app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(() => {
  host = openHost({ file: path.join(dataDir(), 'kho.sqlite3'), backupDir: backupDir() })
  try { host.dailyBackup() } catch (e) { console.error('Sao lưu tự động lỗi:', e) }
  serveApp()
  registerDb()
  buildMenu()
  createWindow()
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => host?.close())
