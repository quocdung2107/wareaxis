// Cầu nối an toàn giữa giao diện và tiến trình chính: chỉ mở đúng các lệnh kho dữ liệu,
// không cho giao diện dùng Node hay Electron trực tiếp. Xem DesktopDbBridge trong
// src/shared/db/client.ts.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('wmsDesktop', {
  db: {
    ready: () => ipcRenderer.invoke('db:ready'),
    query: (sql, bind) => ipcRenderer.invoke('db:query', sql, bind),
    batch: (statements) => ipcRenderer.invoke('db:batch', statements),
    exportDb: (settings) => ipcRenderer.invoke('db:export', settings),
    inspectDb: (bytes) => ipcRenderer.invoke('db:inspect', bytes),
    restoreDb: (bytes) => ipcRenderer.invoke('db:restore', bytes),
  },
})
