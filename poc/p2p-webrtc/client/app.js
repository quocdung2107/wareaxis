// Giao diện app con (kiểm kê) của bản thử. Toàn bộ logic kết nối nằm ở
// ../shared/client-core.js (cùng mã với test tự động trên Node).
import { createWmsClient } from '../shared/client-core.js'
import { createSignal } from '../shared/signaling.js'
import { decodePairing } from '../shared/protocol.js'
import { randomId } from '../shared/crypto.js'

// Chỉ tải supabase-js khi mã ghép chọn bắt tay qua Supabase. Ghim phiên bản.
const SUPABASE_ESM = 'https://esm.sh/@supabase/supabase-js@2.120.1'
const PREFIX = 'wms-p2p:'

const store = {
  get(k) { const v = localStorage.getItem(PREFIX + k); return v == null ? undefined : JSON.parse(v) },
  set(k, v) { localStorage.setItem(PREFIX + k, JSON.stringify(v)) },
  clear() { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k) },
}

const $ = (id) => document.getElementById(id)
const show = (id, on = true) => { $(id).hidden = !on }

// ---------- trạng thái để báo cáo kết quả thử ----------
const report = {
  userAgent: navigator.userAgent,
  pageOrigin: location.origin,
  secureContext: window.isSecureContext,
  signal: null,
  attempts: [],
  lastRoute: null,
  lastRttMs: null,
  queuedWhileOffline: 0,
  sentAfterReconnect: 0,
}
function renderReport() {
  $('report').textContent = JSON.stringify(report, null, 2)
}

// ---------- ghép máy ----------
function takePairingFromUrl() {
  if (!location.hash.includes('pair=')) return
  try {
    const p = decodePairing(location.hash)
    store.set('pairing', p)
  } catch (e) {
    alert(e.message)
  }
  // Xoá mã ghép khỏi thanh địa chỉ để không lộ khi chia sẻ màn hình hay lịch sử.
  history.replaceState(null, '', location.pathname + location.search)
}

function deviceId() {
  let id = store.get('deviceId')
  if (!id) { id = randomId(16); store.set('deviceId', id) }
  return id
}

function signalUrl(sig) {
  if (sig.url && sig.url !== 'same-origin') return sig.url
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/signal`
}

async function makeSignal(pairing, id) {
  if (pairing.sig.type === 'supabase') {
    const { createClient } = await import(SUPABASE_ESM)
    return createSignal({ type: 'supabase', url: pairing.sig.url, key: pairing.sig.key, warehouseId: pairing.wh, peerId: id, createSupabaseClient: createClient })
  }
  return createSignal({ type: 'ws', url: signalUrl(pairing.sig), warehouseId: pairing.wh, peerId: id })
}

// ---------- giao diện ----------
function setState(text, tone) {
  const el = $('state')
  el.textContent = text
  el.className = `pill ${tone ?? ''}`
}

function renderCounts() {
  const items = store.get('recent') ?? []
  $('counts').innerHTML = ''
  for (const it of items.slice(-15).reverse()) {
    const li = document.createElement('li')
    li.textContent = `#${it.seq} ${it.data.sku} @ ${it.data.location}: ${it.data.qty}`
    $('counts').append(li)
  }
}

function renderPending(n) {
  $('pending').textContent = n ? `${n} lệnh đang chờ gửi` : 'Đã gửi hết'
}

// ---------- chạy ----------
let client = null
let signal = null
let manualOffline = false
let retryTimer = null
let retryDelay = 2000
let routeTimer = null

async function start() {
  takePairingFromUrl()
  const pairing = store.get('pairing')
  renderReport()
  show('report-box')
  if (!pairing) { show('pair-box'); return }
  show('pair-box', false)
  show('conn-box')
  show('count-box')
  renderCounts()

  const id = deviceId()
  report.signal = pairing.sig.type
  signal = await makeSignal(pairing, id)
  client = createWmsClient({
    pairing,
    signal,
    deviceId: id,
    store,
    RTCPeerConnection: window.RTCPeerConnection,
    deviceName: `${navigator.platform || 'web'} · ${navigator.userAgent.match(/(iPhone|iPad|Android|Windows|Mac OS X)/)?.[0] ?? 'trình duyệt'}`,
    onEvent(type, data) {
      if (type === 'status') $('detail').textContent = data
      if (type === 'outbox') renderPending(data)
      if (type === 'changes') {
        const recent = [...(store.get('recent') ?? []), ...data].slice(-50)
        store.set('recent', recent)
        renderCounts()
      }
      if (type === 'ack' && report.queuedWhileOffline > report.sentAfterReconnect) report.sentAfterReconnect++
      if (type === 'reject') alert(`Server từ chối lệnh: ${data.message}`)
      if (type === 'disconnected') onDisconnected()
      if (type === 'pong') report.lastRttMs = data.rttMs
      renderReport()
    },
  })
  renderPending(client.pending.length)
  await connect()
}

async function connect() {
  clearTimeout(retryTimer)
  manualOffline = false
  setState('Đang kết nối', 'warn')
  const t0 = performance.now()
  try {
    const welcome = await client.connect()
    const ms = Math.round(performance.now() - t0)
    const browserRoute = await client.route()
    const route = browserRoute ?? welcome.route
    report.lastRoute = route
    report.attempts.push({ at: new Date().toISOString(), ok: true, ms, route: route?.kind ?? null, serverRoute: welcome.route ?? null })
    setState('Đã kết nối', 'ok')
    $('route').textContent = route ? `${route.label}${route.rttMs != null ? ` · ${route.rttMs} ms` : ''}` : ''
    $('detail').textContent = `Kết nối mất ${ms} ms`
    retryDelay = 2000
    clearInterval(routeTimer)
    routeTimer = setInterval(async () => {
      client.ping()
      const r = await client.route()
      if (r) { report.lastRoute = r; $('route').textContent = `${r.label}${r.rttMs != null ? ` · ${r.rttMs} ms` : ''}` }
      renderReport()
    }, 5000)
  } catch (e) {
    report.attempts.push({ at: new Date().toISOString(), ok: false, ms: Math.round(performance.now() - t0), error: e.message })
    setState('Không kết nối được', 'bad')
    $('detail').textContent = e.message
    scheduleRetry()
  }
  renderReport()
}

function onDisconnected() {
  clearInterval(routeTimer)
  setState(manualOffline ? 'Đã ngắt (offline)' : 'Mất kết nối', 'bad')
  $('route').textContent = ''
  if (!manualOffline) scheduleRetry()
}

function scheduleRetry() {
  if (manualOffline) return
  clearTimeout(retryTimer)
  $('detail').textContent += ` · thử lại sau ${Math.round(retryDelay / 1000)} giây`
  retryTimer = setTimeout(connect, retryDelay)
  retryDelay = Math.min(retryDelay * 2, 30000)
}

$('connect-btn').addEventListener('click', connect)
$('disconnect-btn').addEventListener('click', () => {
  manualOffline = true
  clearTimeout(retryTimer)
  client?.close()
  onDisconnected()
})
$('count-form').addEventListener('submit', (ev) => {
  ev.preventDefault()
  const f = new FormData(ev.target)
  try {
    client.record('count.record', {
      sku: String(f.get('sku')).trim().toUpperCase(),
      location: String(f.get('location')).trim().toUpperCase(),
      qty: Number(String(f.get('qty')).replace(',', '.')),
    })
    if (!client.connected) report.queuedWhileOffline++
    ev.target.reset()
    ev.target.elements.sku.focus()
  } catch (e) {
    alert(e.message)
  }
  renderReport()
})
$('pair-btn').addEventListener('click', () => {
  try {
    store.set('pairing', decodePairing($('pair-input').value.trim()))
    location.reload()
  } catch (e) {
    alert(e.message)
  }
})
$('copy-btn').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('report').textContent)
  $('copy-btn').textContent = 'Đã sao chép'
})
$('reset-btn').addEventListener('click', () => {
  if (!confirm('Xoá ghép máy và hàng đợi trên thiết bị này?')) return
  client?.close()
  store.clear()
  location.reload()
})

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* bản thử: không có service worker vẫn chạy */ })
}

start()
