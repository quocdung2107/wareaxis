// Sinh desktop/shared/*.mjs từ mã TypeScript dùng chung của app (bỏ kiểu, giữ nguyên logic),
// để tiến trình chính của Electron dùng đúng cùng một quy tắc sao lưu như trình duyệt.
// Chạy: node desktop/scripts/gen-shared.mjs   (kiểm thử tests/desktop-host.test.ts báo nếu bản sinh bị cũ)
import { stripTypeScriptTypes } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const SHARED = [{ from: 'src/shared/db/backup.ts', to: 'desktop/shared/backup.mjs' }]

export function render(from) {
  const src = fs.readFileSync(path.join(root, from), 'utf8')
  const js = stripTypeScriptTypes(src, { mode: 'strip' })
  return `// TỰ SINH từ ${from} bởi desktop/scripts/gen-shared.mjs. Đừng sửa tay.\n${js}`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const { from, to } of SHARED) {
    fs.mkdirSync(path.dirname(path.join(root, to)), { recursive: true })
    fs.writeFileSync(path.join(root, to), render(from))
    console.log(`${from} -> ${to}`)
  }
}
