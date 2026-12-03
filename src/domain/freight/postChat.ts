// Chat TIN ĐĂNG trên Sàn (freight_post_conversations /
// freight_post_messages) — logic thuần, không DB. Mục 12 của
// migration gộp bản sạch; thiết kế: thiet-ke-chat-tin-dang-san.md.
// Một hội thoại gắn đúng MỘT bài đăng: tải tìm xe (LOAD) hoặc bài
// xe trống (VEHICLE_POST); hai phía cố định là chủ bài đăng
// (poster) và người bấm "Nhắn tin" (initiator). Guard phía client ở
// đây khớp RPC freight_acct_open_post_conversation /
// freight_acct_send_post_message: cannot_chat_own_post,
// message_required, message_too_long.

/** Loại bài đăng mà hội thoại gắn vào. */
export type PostChatContextKind = 'LOAD' | 'VEHICLE_POST'

/** Độ dài tối đa một tin nhắn — khớp CHECK của freight_post_messages. */
export const POST_MESSAGE_MAX_LEN = 2000

export interface PostConversationLike {
  load_id: string | null
  vehicle_post_id: string | null
  poster_account_id: string
  initiator_account_id: string
  last_message_at: string | null
  created_at: string
}

/** Suy loại ngữ cảnh từ hội thoại (đúng một trong hai id bài đăng có giá trị). */
export function postChatContextKind(c: Pick<PostConversationLike, 'load_id' | 'vehicle_post_id'>): PostChatContextKind {
  return c.load_id ? 'LOAD' : 'VEHICLE_POST'
}

/** Tài khoản phía còn lại của hội thoại đối với `me` (null nếu me không phải một phía). */
export function postChatOtherAccountId(c: PostConversationLike, me: string): string | null {
  if (c.poster_account_id === me) return c.initiator_account_id
  if (c.initiator_account_id === me) return c.poster_account_id
  return null
}

/** `me` có là chủ bài đăng của hội thoại không. */
export function isPostChatPoster(c: PostConversationLike, me: string): boolean {
  return c.poster_account_id === me
}

/**
 * Validate nội dung tin nhắn trước khi gửi (RPC kiểm lại cùng điều
 * kiện). Trả danh sách lỗi tiếng Việt; rỗng = hợp lệ.
 */
export function validatePostMessage(body: string | null | undefined): string[] {
  const errs: string[] = []
  const t = (body ?? '').trim()
  if (!t) errs.push('Hãy nhập nội dung tin nhắn.')
  else if (t.length > POST_MESSAGE_MAX_LEN) errs.push(`Tin nhắn tối đa ${POST_MESSAGE_MAX_LEN} ký tự.`)
  return errs
}

/**
 * Số tin chưa đọc của `me` suy từ danh sách tin + mốc đã đọc của
 * phía mình — cùng quy tắc với cột unread_count trong view
 * freight_post_conversations_mine (tin của phía kia + mới hơn mốc
 * đã đọc; chưa từng đọc = mọi tin của phía kia đều chưa đọc).
 */
export function countUnreadPostMessages(
  messages: readonly { sender_account_id: string; created_at: string }[],
  me: string,
  myLastReadAt: string | null,
): number {
  const since = myLastReadAt ? new Date(myLastReadAt).getTime() : Number.NEGATIVE_INFINITY
  return messages.filter((m) => m.sender_account_id !== me && new Date(m.created_at).getTime() > since).length
}

/**
 * Sắp xếp danh sách hội thoại: có tin nhắn thì theo tin cuối mới
 * nhất trước; chưa có tin thì theo lúc mở hội thoại mới nhất trước.
 * Bản sao, không sửa mảng gốc.
 */
export function sortPostConversations<T extends PostConversationLike>(rows: readonly T[]): T[] {
  const key = (c: T) => c.last_message_at ?? c.created_at
  return [...rows].sort((a, b) => key(b).localeCompare(key(a)))
}

/** Nhãn loại bài đăng cho đầu khung chat / danh sách hội thoại. */
export const POST_CHAT_CONTEXT_LABELS: Record<PostChatContextKind, string> = {
  LOAD: 'Tin tìm xe',
  VEHICLE_POST: 'Tin xe trống',
}
