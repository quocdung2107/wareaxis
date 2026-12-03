// Mục 12 — chat tin đăng trên Sàn (freight_post_conversations).
// Logic thuần ở src/domain/freight/postChat.ts; các hàm khớp guard
// trong RPC freight_acct_open_post_conversation /
// freight_acct_send_post_message của migration (Phần 12):
// message_required (rỗng), message_too_long (> 2000 ký tự), và quy
// tắc chưa đọc của view freight_post_conversations_mine.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  POST_MESSAGE_MAX_LEN,
  countUnreadPostMessages,
  isPostChatPoster,
  postChatContextKind,
  postChatOtherAccountId,
  sortPostConversations,
  validatePostMessage,
  type PostConversationLike,
} from '../src/domain/freight/postChat.ts'

const conv = (over: Partial<PostConversationLike> = {}): PostConversationLike => ({
  load_id: 'load-1',
  vehicle_post_id: null,
  poster_account_id: 'poster',
  initiator_account_id: 'guest',
  last_message_at: null,
  created_at: '2026-12-03T01:00:00.000Z',
  ...over,
})

describe('Chat tin đăng — ngữ cảnh và phía hội thoại', () => {
  it('LOAD khi gắn tải, VEHICLE_POST khi gắn bài xe trống', () => {
    assert.equal(postChatContextKind(conv()), 'LOAD')
    assert.equal(postChatContextKind(conv({ load_id: null, vehicle_post_id: 'vp-1' })), 'VEHICLE_POST')
  })

  it('phía còn lại: chủ bài thấy người mở, người mở thấy chủ bài, người ngoài -> null', () => {
    assert.equal(postChatOtherAccountId(conv(), 'poster'), 'guest')
    assert.equal(postChatOtherAccountId(conv(), 'guest'), 'poster')
    assert.equal(postChatOtherAccountId(conv(), 'stranger'), null)
  })

  it('isPostChatPoster chỉ đúng với chủ bài đăng', () => {
    assert.equal(isPostChatPoster(conv(), 'poster'), true)
    assert.equal(isPostChatPoster(conv(), 'guest'), false)
  })
})

describe('Chat tin đăng — validate tin nhắn (khớp message_required / message_too_long)', () => {
  it('nội dung thường hợp lệ', () => {
    assert.deepEqual(validatePostMessage('Xe còn trống không anh?'), [])
  })

  it('rỗng / chỉ khoảng trắng / null -> lỗi bắt buộc nhập', () => {
    assert.ok(validatePostMessage('').some((e) => e.includes('nhập nội dung')))
    assert.ok(validatePostMessage('   ').some((e) => e.includes('nhập nội dung')))
    assert.ok(validatePostMessage(null).some((e) => e.includes('nhập nội dung')))
  })

  it(`quá ${POST_MESSAGE_MAX_LEN} ký tự -> lỗi quá dài; đúng giới hạn thì qua`, () => {
    assert.ok(validatePostMessage('a'.repeat(POST_MESSAGE_MAX_LEN + 1)).some((e) => e.includes('tối đa')))
    assert.deepEqual(validatePostMessage('a'.repeat(POST_MESSAGE_MAX_LEN)), [])
  })
})

describe('Chat tin đăng — đếm chưa đọc (khớp unread_count của view)', () => {
  const msgs = [
    { sender_account_id: 'guest', created_at: '2026-12-03T02:00:00.000Z' },
    { sender_account_id: 'poster', created_at: '2026-12-03T02:05:00.000Z' },
    { sender_account_id: 'guest', created_at: '2026-12-03T02:10:00.000Z' },
  ]

  it('chưa từng đọc: mọi tin của phía kia đều chưa đọc, tin của mình không tính', () => {
    assert.equal(countUnreadPostMessages(msgs, 'poster', null), 2)
    assert.equal(countUnreadPostMessages(msgs, 'guest', null), 1)
  })

  it('chỉ tính tin của phía kia SAU mốc đã đọc', () => {
    assert.equal(countUnreadPostMessages(msgs, 'poster', '2026-12-03T02:05:00.000Z'), 1)
    assert.equal(countUnreadPostMessages(msgs, 'poster', '2026-12-03T02:10:00.000Z'), 0)
  })
})

describe('Chat tin đăng — sắp xếp danh sách hội thoại', () => {
  it('tin cuối mới nhất trước; chưa có tin thì theo lúc mở; không sửa mảng gốc', () => {
    const a = conv({ created_at: '2026-12-03T01:00:00.000Z', last_message_at: '2026-12-03T03:00:00.000Z' })
    const b = conv({ created_at: '2026-12-03T04:00:00.000Z', last_message_at: null })
    const c = conv({ created_at: '2026-12-03T00:00:00.000Z', last_message_at: '2026-12-03T05:00:00.000Z' })
    const input = [a, b, c]
    const sorted = sortPostConversations(input)
    assert.deepEqual(sorted, [c, b, a])
    assert.deepEqual(input, [a, b, c])
  })
})
