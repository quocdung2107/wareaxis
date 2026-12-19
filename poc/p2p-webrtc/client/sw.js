// Service worker tối thiểu: giữ vỏ app để mở được khi kho mất internet.
// Chỉ chạy khi trang được mở qua HTTPS (hoặc localhost).
const CACHE = 'wms-p2p-poc-v1'
const SHELL = [
  './', './index.html', './app.js', './manifest.webmanifest',
  '../shared/client-core.js', '../shared/crypto.js', '../shared/protocol.js', '../shared/signaling.js',
]

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))))
})
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  // Mạng trước, hỏng mạng thì dùng bản đã lưu.
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone()
    caches.open(CACHE).then((c) => c.put(e.request, copy))
    return res
  }).catch(() => caches.match(e.request)))
})
