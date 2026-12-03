import { useEffect, useRef, useState } from 'react'
import { Button, Card, Notice, inputClass, useLoad } from '../../shared/ui/ui'
import {
  freightAcctErrText,
  listMyPostConversations,
  listPostMessages,
  markPostConversationRead,
  openPostConversation,
  sendPostMessage,
  subscribePostMessages,
  type PostConversationMine,
  type PostMessage,
} from '../../shared/supabase/freightAccount'
import { POST_CHAT_CONTEXT_LABELS, postChatContextKind, sortPostConversations, validatePostMessage } from '../../domain/freight/postChat'
import { FeedAvatar, GREEN_BTN, RoutePins, fmtDateTime, type FreightCtx } from './shared'

/** Cách mở khung chat: theo hội thoại đã có, hoặc mở-mới theo bài đăng. */
export type PostChatOpen = { conversationId: string } | { loadId: string } | { vehiclePostId: string }

export interface PostChatHeader {
  /** Tên đối tác (chủ bài đăng hoặc người nhắn tới). */
  otherName: string
  /** Dòng ngữ cảnh: "Tin tìm xe · <mã tải>" / "Tin xe trống". */
  contextTitle: string
  from: string | null
  to: string | null
}

export interface PostChatSession {
  header: PostChatHeader
  open: PostChatOpen
}

const wrap = <T,>(p: Promise<T>): Promise<T> =>
  p.catch((e) => {
    throw new Error(freightAcctErrText(e))
  })

/**
 * Khung chat gắn ĐÚNG một bài đăng (mục 12 — luồng mockup đã duyệt):
 * đầu khung là ngữ cảnh bài đăng (mã tin, tên đối tác, tuyến), tin
 * nhắn hai phía theo thời gian, ô soạn ở đáy. Mở ra là lấy/tạo hội
 * thoại qua RPC rồi đánh dấu đã đọc; tin mới của phía kia đến qua
 * Realtime (không có Realtime vẫn đúng nhờ nạp lại sau mỗi lần gửi).
 */
export function PostChatDialog({
  ctx,
  session,
  onClose,
  onChanged,
}: {
  ctx: FreightCtx
  session: PostChatSession
  onClose: () => void
  /** Báo lên danh sách hội thoại/badge làm mới sau mở/gửi/đọc. */
  onChanged?: () => void
}) {
  const [conversationId, setConversationId] = useState<string | null>(
    'conversationId' in session.open ? session.open.conversationId : null,
  )
  const [messages, setMessages] = useState<PostMessage[]>([])
  const [draft, setDraft] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const changedRef = useRef(onChanged)
  changedRef.current = onChanged

  // Mở hội thoại (get-or-create qua RPC) + nạp tin + đánh dấu đã đọc.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        let cid = 'conversationId' in session.open ? session.open.conversationId : null
        if (!cid) {
          const conv = await openPostConversation(
            'loadId' in session.open ? { loadId: session.open.loadId } : { vehiclePostId: (session.open as { vehiclePostId: string }).vehiclePostId },
          )
          cid = conv.id
        }
        if (!alive) return
        setConversationId(cid)
        const rows = await listPostMessages(cid)
        if (!alive) return
        setMessages(rows)
        setLoading(false)
        markPostConversationRead(cid)
          .then(() => changedRef.current?.())
          .catch(() => {})
      } catch (e) {
        if (alive) {
          setErr(freightAcctErrText(e))
          setLoading(false)
        }
      }
    })()
    return () => {
      alive = false
    }
    // Chỉ chạy một lần khi dialog mở — session cố định trong suốt dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Realtime: tin mới của phía kia (và của chính mình từ thiết bị khác).
  useEffect(() => {
    if (!conversationId) return
    return subscribePostMessages(conversationId, (m) => {
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]))
      if (m.sender_account_id !== ctx.me) {
        markPostConversationRead(conversationId).catch(() => {})
        changedRef.current?.()
      }
    })
  }, [conversationId, ctx.me])

  // Cuộn xuống tin mới nhất mỗi khi danh sách tin đổi.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, loading])

  async function send() {
    const v = validatePostMessage(draft)
    if (v.length) {
      setErr(v.join(' '))
      return
    }
    if (!conversationId) return
    setBusy(true)
    setErr('')
    try {
      const m = await sendPostMessage(conversationId, draft.trim())
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]))
      setDraft('')
      onChanged?.()
    } catch (e) {
      setErr(freightAcctErrText(e))
    } finally {
      setBusy(false)
    }
  }

  const { header } = session
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Nhắn tin — ${header.contextTitle}`}
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-xl bg-white shadow-lg sm:rounded-xl"
      >
        {/* Đầu khung: ngữ cảnh bài đăng theo mockup đã duyệt */}
        <div className="border-b border-[#DCE5DE] p-4 pb-3">
          <div className="flex items-start gap-2.5">
            <FeedAvatar name={header.otherName} large />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-bold text-[#1A2B21]">{header.otherName}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[#5B6B60]">
                <span>{header.contextTitle}</span>
                <span aria-hidden>·</span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">Thông tin tự khai</span>
              </p>
              <p className="mt-1 text-[13px] font-semibold text-[#1A2B21]">
                <RoutePins from={header.from} to={header.to} />
              </p>
            </div>
            <button
              type="button"
              aria-label="Đóng"
              onClick={onClose}
              className="inline-flex min-h-11 min-w-11 flex-none items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-lg"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Thân: danh sách tin nhắn */}
        <div ref={scrollRef} className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
          {loading && <p className="text-slate-600">Đang mở cuộc trò chuyện…</p>}
          {!loading && messages.length === 0 && (
            <p className="text-slate-600">
              Chưa có tin nhắn nào. Hãy nhắn câu đầu tiên — ví dụ hỏi giờ bốc hàng, điều kiện xếp dỡ hoặc giá cả.
              Mọi trao đổi ở đây chỉ hai bên thấy, sàn không điều phối nội dung.
            </p>
          )}
          {messages.map((m) => {
            const mine = m.sender_account_id === ctx.me
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] rounded-2xl px-3 py-2 text-[14.5px] leading-snug whitespace-pre-wrap ${
                    mine ? 'bg-[#367858] text-white' : 'bg-[#F2F5F2] text-[#1A2B21]'
                  }`}
                >
                  <p>{m.body}</p>
                  <p className={`mt-1 text-[11px] ${mine ? 'text-white/70' : 'text-slate-400'}`}>{fmtDateTime(m.created_at)}</p>
                </div>
              </div>
            )
          })}
        </div>

        {/* Đáy: ô soạn tin */}
        <div className="border-t border-[#DCE5DE] p-3">
          {err && (
            <div className="pb-2">
              <Notice kind="error">{err}</Notice>
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              className={`${inputClass} min-h-11 resize-none`}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
              placeholder="Nhập tin nhắn… (Enter để gửi, Shift+Enter xuống dòng)"
              aria-label="Nội dung tin nhắn"
              disabled={!conversationId || busy}
            />
            <Button kind="primary" className={GREEN_BTN} onClick={send} disabled={!conversationId || busy}>
              {busy ? 'Đang gửi…' : 'Gửi'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Dựng header khung chat từ một dòng danh sách hội thoại của tôi. */
export function postChatSessionFromMine(row: PostConversationMine): PostChatSession {
  const kind = postChatContextKind(row)
  return {
    open: { conversationId: row.id },
    header: {
      otherName: row.other_display_name ?? 'Đối tác',
      contextTitle: `${POST_CHAT_CONTEXT_LABELS[kind]}${row.load_code ? ` · ${row.load_code}` : ''}`,
      from: kind === 'LOAD' ? row.load_pickup_province : row.post_from_province,
      to: kind === 'LOAD' ? row.load_delivery_province : row.post_to_province,
    },
  }
}

/**
 * Mục "Tin nhắn của tôi" ở đầu mỗi bảng tin: mọi hội thoại gắn bài
 * đăng mà tôi là một phía (chủ bài hoặc người nhắn), tin cuối + badge
 * chưa đọc; bấm một dòng mở lại đúng khung chat đó. Chưa có hội thoại
 * nào thì mục tự ẩn.
 */
export function MyPostChatsCard({ ctx }: { ctx: FreightCtx }) {
  const [openSession, setOpenSession] = useState<PostChatSession | null>(null)
  const data = useLoad(() => wrap(listMyPostConversations()), [ctx.me])
  if (!data.data || data.data.length === 0) return null
  const rows = sortPostConversations(data.data)
  const totalUnread = rows.reduce((a, r) => a + (r.unread_count ?? 0), 0)
  return (
    <Card className="space-y-2 border border-[#DCE5DE]">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">💬 Tin nhắn của tôi</h3>
        {totalUnread > 0 && (
          <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">
            {totalUnread} chưa đọc
          </span>
        )}
      </div>
      {rows.map((r) => {
        const s = postChatSessionFromMine(r)
        const lastMine = r.last_message_sender_account_id === ctx.me
        return (
          <button
            key={r.id}
            type="button"
            onClick={() => setOpenSession(s)}
            className="flex w-full items-center gap-2.5 rounded-lg border border-slate-100 px-2 py-2 text-left hover:bg-slate-50"
          >
            <FeedAvatar name={s.header.otherName} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="truncate text-[14.5px] font-semibold text-[#1A2B21]">{s.header.otherName}</span>
                <span className="text-xs text-slate-500">{s.header.contextTitle}</span>
              </span>
              <span className="block truncate text-[13px] text-slate-500">
                {r.last_message_body
                  ? `${lastMine ? 'Bạn: ' : ''}${r.last_message_body}`
                  : 'Chưa có tin nhắn — bấm để nhắn câu đầu tiên.'}
              </span>
            </span>
            <span className="flex flex-none flex-col items-end gap-1">
              <span className="text-[11px] text-slate-400">{r.last_message_at ? fmtDateTime(r.last_message_at) : ''}</span>
              {r.unread_count > 0 && (
                <span className="rounded-full bg-[#367858] px-1.5 text-[11px] font-bold text-white">{r.unread_count}</span>
              )}
            </span>
          </button>
        )
      })}
      {openSession && (
        <PostChatDialog
          ctx={ctx}
          session={openSession}
          onClose={() => setOpenSession(null)}
          onChanged={data.reload}
        />
      )}
    </Card>
  )
}
