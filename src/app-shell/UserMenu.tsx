import { useEffect, useRef, useState } from 'react'
import { supabase } from '../shared/supabase/client'
import { freightStatus } from '../shared/supabase/freight'
import { getMyAccountProfile } from '../shared/supabase/freightAccount'
import { Icon } from '../shared/ui/icons.tsx'
import { useSession } from '../features/orders/useSession'
import type { AppMode } from './appMode'

/**
 * Avatar người dùng ở góc trên (UI v2, điều chỉnh A2): vòng tròn chữ cái
 * đầu của email; bấm mở menu gồm thông tin tài khoản đang dùng, mục
 * CHUYỂN ĐỔI giữa hai tài khoản Kho ↔ Vận tải (chỉ một tài khoản active
 * tại một thời điểm), Hồ sơ & Kết nối của Sàn (khi đang ở Vận tải),
 * Điều khoản và Đăng xuất. Menu đóng khi bấm ra ngoài / Esc / chọn mục.
 */
export default function UserMenu({
  mode,
  onSwitchMode,
  onOpenFreightProfile,
  onOpenTerms,
  onGoAccount,
}: {
  mode: AppMode
  onSwitchMode: (m: AppMode) => void
  /** Chỉ truyền khi đang ở mode Vận tải: mở view Hồ sơ & Kết nối trong FreightPage. */
  onOpenFreightProfile?: () => void
  onOpenTerms: () => void
  /** Chỉ truyền ở mode Kho: mở trang Tài khoản & cài đặt hiện có. */
  onGoAccount?: () => void
}) {
  const session = useSession()
  const [open, setOpen] = useState(false)
  const [freightName, setFreightName] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const email = session?.user.email ?? null
  const me = session?.user.id ?? null

  // Tên đơn vị freight (nếu tài khoản đã đăng ký hồ sơ) để hiện trong menu.
  useEffect(() => {
    if (!me || freightStatus() === 'unconfigured') {
      setFreightName(null)
      return
    }
    let alive = true
    getMyAccountProfile(me)
      .then((p) => {
        if (alive) setFreightName(p?.display_name ?? null)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [me])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open ])

  const run = (fn?: () => void) => () => {
    setOpen(false)
    fn?.()
  }
  const itemClass =
    'flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-base text-slate-700 hover:bg-slate-50'

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Menu tài khoản người dùng"
        className={`flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold text-white ${
          mode === 'vantai' ? 'bg-blue-600 ring-2 ring-white/30' : 'bg-brand-600'
        }`}
      >
        {email ? email.trim().charAt(0).toUpperCase() : <Icon name="user" size={22} />}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          <div className="border-b border-slate-100 px-3 py-2">
            {email ? (
              <>
                <p className="truncate font-medium text-slate-800">{email}</p>
                <p className="text-sm text-slate-500">
                  Đang dùng: <strong className="text-slate-700">{mode === 'kho' ? 'Tài khoản Kho' : 'Tài khoản Vận tải'}</strong>
                </p>
                {freightName && <p className="truncate text-sm text-slate-500">Đơn vị trên Sàn: {freightName}</p>}
              </>
            ) : (
              <p className="text-slate-600">{session === undefined ? 'Đang kiểm tra đăng nhập…' : 'Chưa đăng nhập'}</p>
            )}
          </div>
          <div className="pt-1">
            {mode === 'kho' ? (
              <button type="button" role="menuitem" className={itemClass} onClick={run(() => onSwitchMode('vantai'))}>
                🚚 Chuyển sang tài khoản Vận tải
              </button>
            ) : (
              <button type="button" role="menuitem" className={itemClass} onClick={run(() => onSwitchMode('kho'))}>
                🏭 Chuyển sang tài khoản Kho
              </button>
            )}
            {mode === 'vantai' && onOpenFreightProfile && (
              <button type="button" role="menuitem" className={itemClass} onClick={run(onOpenFreightProfile)}>
                👤 Hồ sơ &amp; Kết nối
              </button>
            )}
            <button type="button" role="menuitem" className={itemClass} onClick={run(onOpenTerms)}>
              📄 Điều khoản sử dụng
            </button>
            {onGoAccount && (
              <button type="button" role="menuitem" className={itemClass} onClick={run(onGoAccount)}>
                ⚙️ Tài khoản &amp; cài đặt
              </button>
            )}
            {email && supabase && (
              <>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  className={`${itemClass} font-medium text-red-700 hover:bg-red-50`}
                  onClick={run(() => void supabase!.auth.signOut())}
                >
                  Đăng xuất
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
