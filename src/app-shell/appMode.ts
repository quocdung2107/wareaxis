import { useCallback, useState } from 'react'

/**
 * Chế độ tài khoản của app (UI v2, điều chỉnh A2): tại một thời điểm
 * người dùng chỉ thao tác với MỘT trong hai "tài khoản" — Kho hoặc Vận
 * tải — chuyển đổi ẩn trong menu Avatar. Mode chỉ là lớp HIỂN THỊ sau
 * khi đăng nhập (không đổi luồng đăng nhập / Warehouse Server LAN),
 * nhớ trong localStorage, mặc định 'kho' như hành vi cũ.
 */
export type AppMode = 'kho' | 'vantai'

const KEY = 'wareaxis-mode'

export function loadAppMode(): AppMode {
  try {
    return localStorage.getItem(KEY) === 'vantai' ? 'vantai' : 'kho'
  } catch {
    return 'kho'
  }
}

export function useAppMode() {
  const [mode, setModeState] = useState<AppMode>(loadAppMode)
  const setMode = useCallback((m: AppMode) => {
    setModeState(m)
    try {
      localStorage.setItem(KEY, m)
    } catch {
      /* bỏ qua */
    }
  }, [])
  return [mode, setMode] as const
}
