# Bản thử: app kiểm kê kết nối P2P tới server kho (không cần VPN)

Mục tiêu: trả lời bằng thử nghiệm thật câu hỏi "điện thoại kiểm kê có nói chuyện
thẳng được với máy tính giữ dữ liệu kho không, mà người dùng không phải cài VPN?".

```
Điện thoại (trình duyệt/PWA)                    Máy tính tại kho (Node)
  shared/client-core.js  <==== WebRTC DataChannel (mã hoá DTLS) ====>  server/server.js
          |                                                              |
          +---- chỉ bắt tay: Supabase Realtime HOẶC WebSocket /signal ---+
                     (lời mời/lời đáp WebRTC, có chữ ký của server)
```

- **Dữ liệu kho chỉ đi trong DataChannel.** Kênh bắt tay chỉ thấy lời mời/lời đáp
  WebRTC; mã ghép và token thiết bị gửi trong kênh đã mã hoá.
- **Chống server giả:** lời đáp của server được ký ECDSA P-256; app con kiểm chữ ký
  bằng khoá công khai lấy từ mã QR lúc ghép. Ai chen vào kênh bắt tay cũng không
  thay được dấu vân tay DTLS.
- **Không ghi trùng:** mỗi lệnh có UUID; server ghi đúng một lần, gửi lại chỉ nhận
  xác nhận cũ.
- **Offline:** app con xếp lệnh vào hàng đợi khi mất kết nối, tự gửi khi nối lại.
- **Đồng bộ nhiều máy:** server đánh số thứ tự (seq) mọi thay đổi và đẩy cho các
  thiết bị đang kết nối; thiết bị nào hụt thì tự xin lại phần sau seq cuối.

Bản thử nằm riêng trong `poc/p2p-webrtc/`, không đụng app chính, không đụng
schema Supabase. Lệnh duy nhất là `count.record` (ghi số đếm SKU tại vị trí).

## Cần có

- Node.js 22.13 trở lên (đã thử trên 22.24). Windows, macOS, Linux đều được.
- `npm install` trong thư mục này (cài `node-datachannel`, `ws`, `qrcode`, `@supabase/supabase-js`).

## Chạy test tự động

```
cd poc/p2p-webrtc
npm install
npm test
```

10 test chạy trên một máy, không cần internet: ghép máy, ghi lệnh và gửi lại không
trùng, hàng đợi offline, mã ghép dùng một lần, thiết bị B nhận thay đổi của A,
từ chối server giả, thu hồi thiết bị, trang ghép máy không lộ qua tunnel.

## Ba cách chạy server

| Cách | Lệnh | Khi nào dùng |
| --- | --- | --- |
| A. Trong LAN, bắt tay qua server | `npm run server` | Thử nhanh trên Wi-Fi kho, kho không có internet |
| B. Bắt tay qua Supabase | đặt `WMS_P2P_SIGNAL=supabase`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` rồi `npm run server` | Điện thoại ở ngoài kho (4G), không muốn mở gì ra internet |
| C. Trang và bắt tay qua Cloudflare Quick Tunnel | chạy `cloudflared tunnel --url http://localhost:8790`, lấy địa chỉ `https://xxx.trycloudflare.com`, đặt `WMS_P2P_CLIENT_URL=https://xxx.trycloudflare.com/client/` rồi `npm run server` | Cần HTTPS để cài PWA mà chưa có hosting. Tunnel chỉ chở trang và tin bắt tay; dữ liệu vẫn đi P2P. Quick Tunnel chỉ để thử, và mình chưa kiểm nó có chở WebSocket ổn định không |

Biến môi trường (Windows cmd dùng `set TEN=giatri`, PowerShell dùng `$env:TEN="giatri"`):

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `WMS_P2P_PORT` | `8790` | Cổng HTTP của server (trang app con, `/signal`, `/pair`) |
| `WMS_P2P_DATA_DIR` | `./data` | Nơi lưu `identity.json` (khoá server, mã kho) và `p2p.db` |
| `WMS_P2P_SIGNAL` | `ws` | `ws` hoặc `supabase` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | | Chỉ cho cách B. Dùng anon/publishable key, **không** dùng service_role |
| `WMS_P2P_CLIENT_URL` | `http://<IP LAN>:8790/client/` | Địa chỉ trang app con in vào mã QR |
| `WMS_P2P_SIGNAL_URL` | cùng địa chỉ trang | Địa chỉ WebSocket bắt tay cho cách A/C, ví dụ `wss://xxx.trycloudflare.com/signal` |
| `CF_TURN_KEY_ID`, `CF_TURN_KEY_API_TOKEN` | | Tuỳ chọn: khoá TURN của Cloudflare Realtime. Không có thì chỉ dùng STUN miễn phí |

Supabase ở cách B chỉ dùng **Realtime Broadcast**, không tạo bảng, không cần SQL.
Kênh tên `wms-signal:<mã kho>`, mã kho là chuỗi ngẫu nhiên 128 bit trong `identity.json`.
Kênh đang là kênh công khai: người biết mã kho có thể đọc lời mời/lời đáp nhưng
không giả được server (lời đáp có chữ ký) và không đọc được dữ liệu. Bản thật nên
bật Realtime Authorization (kênh riêng tư) cho kênh này.

## Ghép điện thoại

1. Chạy server. Màn hình in một mã QR; hoặc mở `http://localhost:8790/pair` **trên
   chính máy server** để lấy mã mới (mỗi mã dùng cho một thiết bị, hết hạn sau 15 phút).
2. Quét mã bằng camera điện thoại, mở liên kết. App lưu mã ghép rồi xoá khỏi thanh địa chỉ.
3. App tự kết nối. Dòng trạng thái cho biết đường đi:
   - **Đi thẳng trong mạng nội bộ**: cùng Wi-Fi, không ra internet.
   - **Đi thẳng qua internet (P2P)**: xuyên NAT thành công nhờ STUN.
   - **Qua máy chuyển tiếp TURN**: mạng chặn đi thẳng; vẫn mã hoá đầu cuối.

## Bốn trường hợp cần thử

Sau mỗi lần, bấm **Sao chép** ở khung "Kết quả thử" và gửi lại cho Claude.

| # | Trường hợp | Cách làm | Muốn biết |
| --- | --- | --- | --- |
| 1 | Cùng Wi-Fi | Cách A, điện thoại cùng Wi-Fi với máy server | Có "Đi thẳng trong mạng nội bộ" không; thời gian kết nối |
| 2 | 4G | Cách B (Supabase). Mở trang khi còn Wi-Fi, giữ nguyên tab, tắt Wi-Fi, bấm Ngắt rồi Kết nối (hoặc dùng cách C để mở trang từ 4G) | Đi thẳng qua internet hay phải qua TURN |
| 3 | iPhone Safari | Lặp lại 1 và 2 trên iPhone | Safari có mở được DataChannel tới server không; ứng viên `.local` có làm hỏng đường nội bộ không |
| 4 | Kho mất internet | Cách A, rút mạng internet của router (Wi-Fi vẫn bật) | Vẫn kết nối được trong LAN; nếu trang mở từ HTTPS thì có bị chặn không |

Thử thêm hàng đợi offline: bấm **Ngắt (giả lập mất mạng)**, ghi vài số đếm,
bấm **Kết nối** lại và xem "Đã gửi hết".

## Giới hạn đã biết của bản thử

- Trang app con mở qua `http://<IP LAN>` (cách A) không phải ngữ cảnh an toàn, nên
  không cài được PWA và không có service worker. Để thử PWA cần cách B hoặc C (HTTPS).
- Mở trang từ HTTPS mà bắt tay qua `ws://<IP LAN>` là nội dung hỗn hợp; trình duyệt có
  thể chặn. Vì vậy cách B và C dùng bắt tay qua Supabase hoặc `wss://`.
- Duyệt thiết bị: mã ghép một lần coi như đã duyệt (vì chỉ người đứng ở máy server
  mới thấy mã). Bản thật nên nối với bảng `devices` và màn hình duyệt của Warehouse Server.
- Ghép máy bằng liên kết: mã QR chứa cả mã ghép; ai thấy được mã QR trong 15 phút
  có thể ghép trước. Đó là lý do mã dùng một lần.
- Chưa có trang quản lý thiết bị; thu hồi hiện chỉ gọi được trong code (`revokeDevice`).
- Trình duyệt tải `@supabase/supabase-js` từ esm.sh (chỉ ở cách B). Bản thật nên đóng gói sẵn.
