// Ký và kiểm chữ ký lời đáp WebRTC bằng ECDSA P-256 (WebCrypto).
// Chạy giống nhau trên trình duyệt (Chrome, Safari, Firefox) và Node 22
// (globalThis.crypto.subtle). Không dùng thư viện ngoài.
//
// Vì sao cần: kênh bắt tay (Supabase/WebSocket) là nơi người khác có thể
// đọc hoặc chen tin. Lời đáp SDP của server chứa dấu vân tay chứng chỉ DTLS;
// nếu app con chỉ chấp nhận lời đáp có chữ ký khớp khoá công khai đã lấy lúc
// quét QR, kẻ chen giữa không thể thay dấu vân tay của mình vào.

const subtle = globalThis.crypto.subtle
const ALG = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGN = { name: 'ECDSA', hash: 'SHA-256' }
const enc = new TextEncoder()

export function toB64url(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (const b of u8) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4))
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function randomId(bytes = 16) {
  return toB64url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)))
}

export async function sha256(text) {
  return toB64url(await subtle.digest('SHA-256', enc.encode(text)))
}

export async function generateServerKey() {
  const pair = await subtle.generateKey(ALG, true, ['sign', 'verify'])
  return {
    privateJwk: await subtle.exportKey('jwk', pair.privateKey),
    publicJwk: await subtle.exportKey('jwk', pair.publicKey),
  }
}

/** Khoá công khai rút gọn để nhét vào QR: x.y (base64url). */
export function compactPublicKey(jwk) {
  return `${jwk.x}.${jwk.y}`
}

function jwkFromCompact(compact) {
  const [x, y] = String(compact).split('.')
  if (!x || !y) throw new Error('Khoá công khai của server không hợp lệ')
  return { kty: 'EC', crv: 'P-256', x, y, ext: true }
}

/** Chuỗi được ký: ràng buộc lời đáp với đúng lời mời và nonce của lần kết nối này. */
export async function answerSigningInput({ warehouseId, sessionId, nonce, offerSdp, answerSdp }) {
  return [
    'wareaxis-p2p-v1',
    warehouseId,
    sessionId,
    nonce,
    await sha256(offerSdp),
    await sha256(answerSdp),
  ].join('\n')
}

export async function signText(privateJwk, text) {
  const key = await subtle.importKey('jwk', privateJwk, ALG, false, ['sign'])
  return toB64url(await subtle.sign(SIGN, key, enc.encode(text)))
}

export async function verifyText(compactPub, text, sigB64) {
  const key = await subtle.importKey('jwk', jwkFromCompact(compactPub), ALG, false, ['verify'])
  return subtle.verify(SIGN, key, fromB64url(sigB64), enc.encode(text))
}

/** Dấu vân tay DTLS trong SDP (dòng a=fingerprint). */
export function sdpFingerprint(sdp) {
  const m = /a=fingerprint:(\S+)\s+([0-9A-Fa-f:]+)/.exec(sdp)
  return m ? `${m[1].toLowerCase()} ${m[2].toUpperCase()}` : null
}
