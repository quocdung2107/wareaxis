# Warehouse Assistant (app)

Lệnh dev (chạy trong `app/`): `npm run dev`, `npm run build`, `npm run test`, `npm run lint`, `npm run preview`.

## GĐ1 — Nhập hàng theo đơn mua (PO → Nhận → QC → Cất hàng)

Từ v2 GĐ1, hàng mua vào đi theo quy trình có kiểm soát thay vì nhập tay tự do:

1. **Đơn mua hàng** (mục *Dữ liệu → Đơn mua hàng*): tạo PO chọn nhà cung cấp (tạo nhanh
   NCC ngay trong form), thêm dòng SKU / số lượng / giá dự kiến. PO đi qua các trạng
   thái Nháp → Đã gửi → Đã nhận một phần → Đã nhận đủ → Đã đóng (huỷ được khi còn
   Nháp/Đã gửi). Số PO-xxxx tự tăng, không tái dùng.
2. **Nhận hàng**: bấm *Nhận hàng* trong chi tiết PO, nhập số thực nhận, số hỏng, số lô,
   ngày sản xuất, hạn dùng, giá nhập cho từng dòng. Hệ thống tự tính thiếu/thừa so với
   đơn; mỗi dòng nhận sinh **một lô mới** và hàng vào **khu nhận chờ QC** (chưa bán/lấy được).
3. **QC**: trong phiếu nhận, nhập số đạt / số hỏng cho từng dòng — có hỏng bắt buộc chọn
   lý do; phần hỏng chuyển sang xô hàng hỏng.
4. **Cất hàng (putaway)**: nhập số cất và vị trí đích — app gợi ý sẵn vị trí (ưu tiên vị
   trí đang chứa cùng SKU, rồi vị trí lấy hàng trống theo thứ tự đi lấy, rồi khu hàng
   khối), chọn lại được. Cất xong hàng mới thành tồn khả dụng tại vị trí đó.

Quản lý vị trí ở mục *Dữ liệu → Kho & vị trí* (thêm vị trí, loại vị trí, thứ tự lấy,
bật/tắt). Lần chạy đầu app tự tạo kho chính với vị trí NHAN-01 (khu nhận), A01-01,
A01-02 (kệ lấy hàng).

**Ranh giới tồn kho:** hàng qua PO sống ở sổ cái theo lô (ledger/balances + lots),
tách khỏi tồn nạp file Excel ở các trang cũ — tồn hiển thị của hàng nạp file không
thay đổi, hai nguồn không trộn nhau. Warehouse Server (LAN) có cùng bộ API:
`GET/POST /api/purchase-orders`, `POST /api/purchase-orders/:id/receive`,
`POST /api/receipts/:id/qc`, `POST /api/receipts/:id/putaway`, `GET /api/lots`,
`GET /api/locations` (xem `server/README.md`).

## GĐ2 — Xuất kho theo lô (Đơn xuất → Phân bổ → Wave → Đóng gói → Giao → Trả hàng)

Mục *Lấy hàng → Xuất kho* (chỉ áp cho hàng theo lô của sổ cái — hàng nhận qua PO;
lệnh lấy hàng cũ cho hàng nạp file không đổi):

1. **Đơn xuất** (số XH-xxxx): tạo tay tại kho hoặc từ đơn Supabase — trường hợp
   Supabase chỉ **lưu mã đơn tham chiếu + tên xe dạng text**, không đồng bộ hai
   chiều, không sửa luồng Orders/Carriers.
2. **Phân bổ (allocation)**: giữ chỗ tồn thật trên lô theo **FEFO** (hết hạn sớm
   xuất trước; hoà thì FIFO; chọn được FIFO thuần). Chỉ lấy từ lô AVAILABLE ở
   vị trí lấy hàng/hàng khối, trừ phần đã giữ cho đơn khác, đóng băng, hỏng,
   chờ QC. Thiếu hàng → đơn *Phân bổ một phần* và mỗi dòng hiện **backorder**.
   Huỷ đơn (khi chưa lấy) nhả toàn bộ giữ chỗ.
3. **Sóng lấy hàng (wave)**: tick chọn nhiều đơn đã phân bổ gộp thành 1 wave
   (số WV-xxxx, lưu thêm xe/giờ chốt để sau lọc tự động). Hệ thống gộp các phần
   cùng lô + vị trí thành **pick task** xếp theo lộ trình vị trí. Xác nhận lấy
   từng task: nhập số thực lấy — lấy thiếu thì phần thiếu tự nhả về backorder.
   Đơn lẻ không qua wave vẫn xác nhận lấy ngay trong chi tiết đơn.
4. **Đóng gói**: quét/nhập SKU + số lượng, app đối chiếu trực tiếp với số đã
   lấy của đơn (sai SKU hoặc vượt số đã lấy bị chặn ngay). Gói đủ → *Đã đóng gói*.
5. **Giao hàng**: tạo phiếu giao (số GH-xxxx) kèm **lô gốc của từng dòng** —
   móc truy vết cho hàng trả; ghi xe/đơn vị vận chuyển + mã vận đơn. Đơn hoàn
   tất ngay khi giao (tồn đã trừ ở bước lấy hàng).
6. **Trả hàng**: chọn phiếu giao → nhập số trả theo dòng (thấy rõ lô gốc) →
   hàng về **khu nhận chờ QC của đúng lô gốc**, QC đạt/hỏng và cất lại lên kệ
   bằng đúng quy trình GĐ1. Số phiếu trả TH-xxxx.

Warehouse Server có cùng bộ API (xem `server/README.md`): `GET/POST
/api/outbound-orders`, `POST /api/outbound-orders/:id/allocate|cancel|pack|ship`,
`GET/POST /api/waves`, `GET /api/waves/:id/tasks`, `POST
/api/pick-tasks/:id/confirm`, `GET /api/shipments`, `POST
/api/shipments/:id/returns`, `POST /api/returns/:id/qc|putaway`.

## GĐ3 — Vận hành kho (Kiểm kê quay vòng → Đóng băng → Chuyển kho → Gợi ý đặt hàng → Cảnh báo)

Mục *Kiểm đếm → Vận hành kho* (chỉ áp cho hàng theo lô của sổ cái; phiếu kiểm
mù cũ cho hàng nạp file ở mục Kiểm kho không đổi):

1. **Kiểm kê quay vòng** (số CC-xxxx): tạo phiên theo **vị trí / khu / SKU** —
   hệ thống chụp snapshot tồn sổ sách (chỉ đếm xô tồn vật lý; phần đang đóng
   băng / chờ QC ghi riêng để đối chiếu). Có **chế độ mù** (ẩn số sổ sách khi
   đếm). Đếm xong, người có quyền duyệt mới **áp chênh lệch** vào tồn bằng
   movement điều chỉnh kèm lý do *Chênh lệch kiểm kê*; đúng số thì không sinh
   biến động. Phiên có thể bị từ chối để đếm lại.
2. **Đóng băng (Freeze/Hold)**: khóa tồn theo lô + vị trí kèm lý do bắt buộc
   (chờ kiểm tra chất lượng, nghi hỏng…). Hàng đang băng **không được phân bổ**
   cho đơn xuất; mở băng từng phần khi xử lý xong.
3. **Chuyển kho**: chuyển vị trí nhanh trong kho (movement MOVE) và **phiếu
   chuyển kho** (số CK-xxxx) 2 bước có chứng từ: xuất ở kho nguồn (hàng sang
   trạng thái đang chuyển) → nhận ở kho đích.
4. **Gợi ý đặt hàng**: đặt min/max (và điểm đặt lại) cho từng SKU; khi khả
   dụng chạm ngưỡng, hệ thống gợi ý số cần đặt = max − khả dụng − đang đặt,
   **gom theo nhà cung cấp mặc định của SKU** và tạo **PO nháp** một chạm
   (giá lấy theo giá nhập gần nhất). SKU chưa gán NCC mặc định được tách nhóm
   cảnh báo riêng, không tạo PO.
5. **Cảnh báo**: bấm *Quét cảnh báo* để quét từ dữ liệu lô/tồn thật — sắp hết
   hạn (30/15/7 ngày, đã hết hạn), tồn thấp / hết hàng theo min, hàng chờ QC,
   hàng đang đóng băng. Cảnh báo tự đóng khi hết điều kiện; người dùng xác
   nhận "Đã biết" cho cảnh báo đang theo dõi.

Warehouse Server có cùng bộ API (xem `server/README.md`): `GET/POST
/api/cycle-counts` + `count|approve|reject`, `POST /api/inventory/freeze|
unfreeze|move`, `GET /api/inventory/frozen`, `GET/POST /api/transfer-orders`
+ `ship|receive|cancel`, `GET/PUT /api/stock-policies`, `GET
/api/replenishment/suggestions`, `POST /api/replenishment/create-pos`,
`POST /api/alerts/scan`, `GET /api/alerts`, `POST /api/alerts/:id/ack`.

## GĐ4 — Liên kho (Federation Portal: cổng tra tồn của nhiều kho)

Mỗi kho vẫn tự quản lý độc lập; liên kho chỉ **đọc ở mức truy vấn** — không có
cơ sở dữ liệu tồn trung tâm, không kho nào sửa được tồn của kho khác.

- **Khoá theo từng phía được cấp:** mục **Liên kho** trong app (nhóm Hệ thống)
  tạo khoá cho từng portal/kho đối tác — khoá plaintext chỉ hiển thị đúng 1
  lần, hệ thống chỉ lưu băm SHA-256. Mỗi khoá có 3 công tắc chia sẻ: tồn khả
  dụng, tồn thấp, và giá vốn (**mặc định tắt**; giá chỉ đi kèm khi bật riêng
  cho đúng khoá đó). Thu hồi từng khoá độc lập. Khoá hệ thống cũ qua biến
  `WMS_FEDERATION_KEY` vẫn dùng được với chính sách mặc định. Mọi truy vấn
  đều ghi nhật ký (ai hỏi, SKU gì, kết quả) xem ngay trong mục Liên kho.
- **API chỉ-đọc của mỗi kho:** `GET /federation/info`,
  `GET /federation/v1/inventory/availability?sku=` (dòng chuẩn hoá theo
  SKU/lô kèm hạn dùng), `GET /federation/low-stock` (chỉ khi khoá bật chia
  sẻ tồn thấp, chưa bật trả 403 rõ ràng) — đều kèm header `x-federation-key`.
- **Cổng liên kho (Portal)** chạy ngay trong Warehouse Server tại
  `http://<máy chủ>:8787/portal`: cấu hình danh sách kho peer (địa chỉ +
  khoá), tra một SKU thấy tồn của mọi kho và tổng toàn hệ thống; kho nào
  offline thì cổng hiển thị **số liệu gần nhất kèm nhãn "số liệu cũ" + thời
  điểm**, không giả vờ là số trực tiếp. Có thêm bảng trạng thái các kho và
  mục tồn thấp liên kho (kho không chia sẻ được ghi chú rõ). Trang portal là
  HTML tĩnh, in được; đăng nhập bằng token phiên của server.
- Các kho nối nhau qua **VPN riêng (Tailscale/WireGuard)** — tuyệt đối không
  mở cổng server ra Internet. Điều chuyển hàng thật giữa các kho vẫn làm
  bằng phiếu chuyển kho của GĐ3 tại từng kho; portal chỉ gợi ý, không tự
  sửa tồn. Chi tiết vận hành: `server/README.md`.

## GĐ5 — Báo cáo & tích hợp (giai đoạn cuối của kế hoạch v2)

Mục **Báo cáo** trong app (nhóm Kiểm đếm, cần quyền `reports_view`) gồm 5 tab
+ 1 tab Webhook. Báo cáo **chỉ đọc** `stock_movements` / `stock_balances` —
mọi con số đều truy được về sổ cái, không tính từ trạng thái giao diện:

- **Thẻ kho điện tử** theo từng lô: toàn bộ dòng biến động của lô kèm thay
  đổi từng xô và tồn lũy kế sau mỗi dòng; số dư cuối thẻ được đối chứng tự
  động với tổng `stock_balances` của lô ngay trên màn hình. Xuất CSV.
- **Nhập–Xuất–Tồn theo kỳ** theo SKU (lọc được theo kho): Nhập = RECEIVE /
  RETURN_IN / ADJUST_IN / TRANSFER_IN; Xuất = PICK / ADJUST_OUT / WRITE_OFF /
  TRANSFER_OUT — phân loại theo hiệu ứng on_hand thực tế trong sổ cái. Các
  movement chỉ đổi xô/vị trí (ALLOCATE, FREEZE, DAMAGE, MOVE, PUTAWAY...)
  không tính vào nhập/xuất. Xuất Excel.
- **Định giá tồn theo lô**: tồn còn lại của mỗi lô × giá nhập của chính lô đó
  (hàng xuất theo FEFO/FIFO nên lô cũ đi trước). Hàng hỏng tách cột và định
  giá riêng, không gộp vào tổng giá trị bán được; lô chưa có giá nhập đi vào
  nhóm "chưa có giá" — chỉ đếm số lượng, không âm thầm tính 0 vào tổng.
- **Đối chiếu MISA/file**: so tồn sổ cái với tồn luồng file (Σ `qty_system`
  kỳ hiện hành − số đã lấy kể từ lần nạp file — đúng công thức app hiển thị),
  trạng thái Khớp / Lệch / Chỉ có ở sổ cái / Chỉ có ở file. Hai nguồn tồn
  song song là có chủ đích; bảng này để đối soát, không phải báo lỗi.
- **Nhật ký biến động**: lọc theo kỳ / loại movement / người thực hiện / SKU.
- **Webhook** (chỉ chạy phía Warehouse Server): sự kiện `shipment.shipped`,
  `po.received`, `alert.critical` — POST JSON kèm chữ ký HMAC-SHA256 khi có
  secret, timeout 3 giây + thử lại 1 lần, mọi lần bắn ghi log; lỗi webhook
  không làm hỏng nghiệp vụ chính. Client standalone không bắn webhook.
  API: `server/README.md`.

Warehouse Server cũng phục vụ các báo cáo qua API (`/api/reports/*`, quyền
`reports_view`) — riêng đối chiếu phía server chỉ có phía sổ cái vì server
không quản lý luồng nạp file.

## Tổng kết bản v2 (WareAxis) — GĐ0 → GĐ5

**Bản đồ tính năng:**

| Giai đoạn | Nội dung chính |
|---|---|
| GĐ0 | Sổ cái tồn kho (`stock_movements` append-only + `stock_balances` dựng lại được), ma trận quyền 5 vai trò local, master data tối thiểu, đưa schema Supabase vào repo dạng ghi chép |
| GĐ-LAN | Warehouse Server localhost tại kho (Node thuần, SQLite), đăng nhập + duyệt thiết bị, điện thoại làm việc qua LAN, sao lưu local, API liên kho bản đầu |
| GĐ1 | Inbound: PO → nhận hàng (thiếu/thừa/hỏng trên dòng) → QC → gợi ý cất hàng; sổ cái là nguồn tồn chính cho hàng theo lô |
| GĐ2 | Outbound: phân bổ FEFO/FIFO + backorder → wave lấy hàng theo lộ trình → đóng gói quét kiểm chứng → phiếu giao truy vết lô → trả hàng về đúng lô gốc |
| GĐ3 | Vận hành: kiểm kê quay vòng (duyệt mới áp chênh lệch) → đóng băng/mở băng → chuyển vị trí + phiếu chuyển kho 2 bước → gợi ý đặt hàng min/max gom theo NCC thành PO nháp → trung tâm cảnh báo hạn dùng/tồn thấp |
| GĐ4 | Federation Portal: khoá liên kho theo phía được cấp (lưu băm), chính sách chia sẻ 3 công tắc, cổng tra tồn nhiều kho chỉ-đọc qua VPN, kho offline hiện số liệu cũ kèm thời điểm |
| GĐ5 | Báo cáo (thẻ kho, nhập–xuất–tồn, định giá theo lô, đối chiếu MISA, nhật ký) + webhook trạng thái |

**Kiến trúc cuối (giữ nguyên quyết định v1.1):** một app React + SQLite
local (standalone trên trình duyệt, hoặc qua Warehouse Server tại kho);
Supabase chỉ cho tính năng chia sẻ (danh bạ xe, chat/theo dõi đơn) — **không
chứa tồn kho**; tồn kho không rời kho, liên kho chỉ truy vấn chỉ-đọc qua VPN
riêng; mọi thay đổi tồn đều qua một cổng duy nhất `applyMovement()` và ghi
sổ cái kèm người thực hiện + lý do bắt buộc cho điều chỉnh/hỏng/xuất hủy.

**Checklist bàn giao / vận hành ngắn:**

1. Máy trung tâm tại kho: đặt `WMS_ADMIN_PASS` riêng, chạy
   `npm run server`, sao lưu thư mục `server/data/` định kỳ (đây là tuyến
   bảo vệ dữ liệu duy nhất — xem `server/README.md`).
2. Tạo tài khoản cho từng vai trò (quản trị kho / thủ kho / NV lấy hàng /
   NV nhận hàng / kế toán chỉ xem) và duyệt thiết bị trước khi cho làm việc.
3. Việc cần làm tay trên GitHub: thêm `.github/workflows/deploy.yml` qua
   giao diện web nếu muốn bật GitHub Pages cho bản sao này (API tích hợp
   không có quyền ghi file workflow).
4. Kiểm thử trước khi dùng thật: `npm test` (chỉ còn 5 test đọc file mẫu
   Excel ngoài repo là fail do thiếu file mẫu) và
   `node server/test-smoke.mjs` phải PASS.
5. Giới hạn còn lại (chưa làm, theo đúng phạm vi kế hoạch): giao diện đăng
   nhập/quản trị thiết bị ngay trong app LAN (hiện quản trị qua API), chữ ký
   HMAC theo timestamp cho federation (hiện dùng khoá bearer qua VPN + băm
   phía server), POS tại quầy và đơn vị chứa pallet (chỉ làm khi vận hành
   thật cần).

## Lớp trung gian giao tiếp (Bản A) — mô hình theo TÀI KHOẢN

Lớp chia sẻ mới trên Supabase (tách hẳn khỏi tồn kho localhost): kho/chủ hàng và nhà xe
tự tìm thấy nhau, chốt chuyến và ghi lại quá trình giao nhận. Triết lý Bản A: hệ thống
chỉ là công cụ giao tiếp và ghi nhận — **không duyệt/xác thực đơn vị, không chặn theo
hạn giấy tờ** (hạn giấy tờ chỉ hiển thị), hồ sơ là **thông tin do đơn vị tự khai — các
bên tự xác minh khi giao dịch**, không phân xử tranh chấp, không xử lý thanh toán.

Mô hình hiện tại (chốt 2026-11-28, thay mô hình theo group của T1): hồ sơ đăng ký
thuộc về **tài khoản**, không thuộc group — xoá group không làm mất hồ sơ/tải/chuyến;
group chỉ còn là không gian trao đổi giữa chủ hàng và vận tải. Một tài khoản có thể có
nhiều kho và bật cả hai vai (chủ kho + vận tải) trên cùng một hồ sơ.

Điều hướng (UI v2, chốt 2026-11-29): app có hai "tài khoản" hiển thị — **Kho** và
**Vận tải** — chỉ một cái active tại một thời điểm, chuyển đổi trong **menu Avatar**
(góc trên): Avatar → "Chuyển sang tài khoản Vận tải/Kho". Ở tài khoản Vận tải, toàn bộ
khung Kho ẩn đi và **Sàn vận tải** chiếm toàn bộ màn hình với 2 mục chính: **Sàn**
(2 bảng tin con: 🔍 Tìm xe — feed tải làm trung tâm, thẻ bài đăng kiểu mạng xã hội có
sao đánh giá của chủ tải; 🚚 Tìm hàng — bảng tin xe trống: nhà xe đăng xe đang chờ
hàng, chủ hàng bấm “Mời chở” để chỉ định thẳng nhà xe đó) và
**Chuyến của tôi** (badge đỏ = số chuyến "Cần xử lý"). Trong Sàn có **công tắc thực
thể** Chủ hàng / Nhà xe: mọi dữ liệu "của tôi" chỉ theo phía đang chọn. **Hồ sơ & Kết
nối** (gộp đăng ký của tôi + kết nối đối tác) mở từ menu Avatar khi đang ở Vận tải.
Danh sách chuyến lọc theo 5 nhóm (Cần xử lý / Đang chạy / Hoàn thành / Đã huỷ / Tất
cả — quy tắc thuần ở `bookingFilterGroup`), thẻ chuyến gọn với chip trạng thái có màu
(`bookingStatusTone`: hổ phách/xanh dương/ngọc/xanh lá/đỏ/xám) và một hành động chính;
POD/cước/GPS/đánh giá nằm trong **trang chi tiết chuyến** 4 tab con (Diễn biến / POD &
Cước / Vị trí / Đánh giá). Sàn không còn nằm trong sidebar Kho (hash cũ `#/freight` tự
chuyển sang tài khoản Vận tải), kèm trang **Điều khoản sử dụng** tối thiểu (mở từ menu
Avatar).

Đã có trong code:

- Migration gộp bản sạch `supabase/migrations/20261128020000_freight_account_model_fresh.sql`:
  toàn bộ schema freight ở trạng thái cuối của mô hình tài khoản — 17 bảng `freight_*`
  (`freight_account_profiles`, `freight_my_warehouses/vehicles/drivers/routes`,
  `freight_account_links`, `freight_loads`, `freight_bookings`,
  `freight_booking_events`, `freight_load_groups`, từ R2: `freight_bids`,
  `freight_bid_history`, từ T3: `pod_records`, `freight_records`, từ T4:
  `freight_reviews`, `freight_driver_locations`, từ UI-3: `freight_vehicle_posts`), view
  `freight_loads_discover` (có cột `open_for_bids`) + view `freight_vehicle_posts_feed`
  (feed xe trống rút gọn, không SĐT), RLS theo tài khoản và chỉ bộ RPC
  `freight_acct_*` (12 RPC của R1 + 6 RPC chào giá của R2 + 13 RPC của T3 + 2 RPC
  của T4 + 2 RPC xe trống của UI-3, cộng RPC công khai `freight_public_tracking`). Chỉ tạo đối tượng `freight_*` (ngoại lệ duy
  nhất: bucket storage `pod-documents` cho ảnh POD); trạng thái chuyến ánh xạ một
  chiều sang 6 trạng thái đơn cũ qua lớp đồng bộ bọc lỗi (`freight_sync_order`).
- **R2 — T2 chào giá** (đã có trong file fresh): nhà xe đặt giá vào tải đang mở
  (`freight_loads.open_for_bids` — DIRECT mặc định tắt, NETWORK/PUBLIC mặc định mở);
  mỗi (tải, tài khoản) tối đa một bid đang hiệu lực, sửa giá cập nhật tại chỗ + ghi
  `freight_bid_history`; chủ tải chấp nhận một bid qua RPC `freight_acct_accept_bid`
  **nguyên tử** — sinh booking ở trạng thái `BOOKED` ngay (giá đóng băng = giá bid,
  xe/tài xế dự kiến gán sẵn, `freight_bookings.bid_id` ghi bid nguồn), các bid còn
  lại tự đóng `REJECTED/lost`. Bid hết hạn được đóng lười trong RPC +
  `freight_acct_expire_stale()` quét cơ hội; chủ tải **không** tự đặt bid cho tải
  của mình (tự vận chuyển đi đường chỉ định trực tiếp). Máy trạng thái tải không
  thêm trạng thái BIDDING. Hướng dẫn: `wms-nang-cap/huong-dan-r2-chao-gia.md`.
- **T3 — POD + link tracking công khai + ghi nhận cước** (đã có trong file fresh):
  nhà xe nộp POD (ít nhất 1 ảnh vào bucket `pod-documents` + tên người nhận) ở mốc
  giao → chuyến `DELIVERED`; chủ hàng xác nhận (`POD_CONFIRMED`) hoặc phản hồi
  (`DISPUTED`, nhà xe nộp lại). Hoàn thành chuyến đi qua cổng riêng
  `freight_acct_complete_booking` — chuyến đã có POD thì POD phải `CONFIRMED`,
  cước đang tranh chấp thì chưa đóng được; chuyến chưa dùng POD giữ đường T1.
  Link tracking `#/track/<token>` mở được khi **chưa đăng nhập** (token ngẫu nhiên,
  hạn 30 ngày, tái tạo/thu hồi được; RPC công khai chỉ trả mã chuyến, trạng thái,
  tỉnh đi/đến và mốc sự kiện — không giá/SĐT/địa chỉ). `freight_records` ghi nhận
  cước: giá chốt snapshot, phụ phí một phía đề xuất — phía còn lại xác nhận mới vào
  tổng, đánh dấu đã thanh toán ngoài app hai phía xác nhận; thẻ chuyến hiển thị đủ
  biển số/loại xe/tải trọng, tên + SĐT tài xế và SĐT đối tác cho cả hai phía.
  Hướng dẫn: `wms-nang-cap/huong-dan-t3-pod-tracking-cuoc.md`.
- **T4 — Đánh giá tham khảo + GPS mức 2** (đã có trong file fresh): sau chuyến
  `COMPLETED`, hai phía đánh giá lẫn nhau (`freight_reviews`, mỗi phía 1 lần/chuyến,
  hiển thị thuần tham khảo trên hồ sơ/thư mục — **không** có điểm tổng hợp lưu sẵn,
  không dùng để chặn/lọc). GPS mức 2: tài xế/nhà xe chủ động bật chia sẻ vị trí
  trong chuyến đang chạy (`freight_driver_locations`, chỉ `PICKED_UP`/`IN_TRANSIT`,
  tắt là dừng; chỉ hai phía của chuyến xem được — trang tracking công khai không có
  vị trí). Kèm **bản sửa luồng xác nhận POD**: trạng thái `POD_CONFIRMED` chỉ đến
  được qua panel POD (`freight_acct_confirm_pod`) — nút hành động generic không còn
  "Xác nhận POD", `advance_booking` từ chối bằng mã `pod_confirm_via_panel`, và nút
  Hoàn thành trong thẻ chuyến bị khoá kèm lý do khi POD chưa xác nhận / cước đang
  tranh chấp. Hướng dẫn: `wms-nang-cap/huong-dan-t4-danh-gia-gps.md`.
- **UI-3 — Bài đăng xe trống** (đã có trong file fresh, Phần 11): nhà xe đăng
  “xe trống tuyến X, trống từ giờ A đến giờ B” lên bảng tin **Tìm hàng**
  (`freight_vehicle_posts`, gắn xe cụ thể tuỳ chọn, tối đa 10 bài đang mở, hết hạn
  lười theo `available_to` — không trạng thái EXPIRED); feed qua view rút gọn
  `freight_vehicle_posts_feed` (tên nhà xe + tuyến + xe + cửa sổ trống, **không
  SĐT**, sao tính từ `freight_reviews` khi hiển thị). Chủ hàng bấm **“Mời chở
  chuyến”** = tạo tải DIRECT chỉ định đúng nhà xe đó rồi chỉ định ngay
  (`freight_acct_create_load` + `freight_acct_assign_booking` sẵn có — không thêm
  đường chốt chuyến mới), nhà xe nhận chuyến `PENDING_CONFIRM` ở nhóm “Cần xử
  lý”. Ghi bài đăng chỉ qua RPC `freight_acct_create_vehicle_post` /
  `freight_acct_close_vehicle_post`. Hướng dẫn: `wms-nang-cap/huong-dan-ui-v2.md`.
- **UI-4 — Lọc khớp tuyến** (thuần UI + domain, không đổi schema/RPC): feed Tìm xe
  (vai Nhà xe) có toggle “⚡ Khớp tuyến của tôi” — chỉ hiện tải chạy trên hành lang
  các tuyến đang bật đã khai (`freight_my_routes`); feed Tìm hàng (vai Chủ hàng) có
  toggle “⚡ Khớp với tải của tôi” — chỉ hiện xe trống khớp hành lang của tải đang mở
  (POSTED) của mình. Khớp tuyến là **hành lang hai chiều** (chiều ngược/xe quay đầu
  cũng khớp) và **không xét loại xe** (text tự do hai phía khai khác nhau) — logic
  thuần ở `routeMatch.ts`. Cả hai toggle mặc định tắt; thẻ tải của chủ hàng hiện chip
  “N chào giá chờ chốt” khi có bid đang hiệu lực chờ xử lý.
- Domain thuần `src/domain/freight/` (máy trạng thái Load/Booking giữ nguyên từ T1,
  ánh xạ sang đơn cũ, validate mềm hồ sơ tự khai, logic tài khoản ở `account.ts`,
  logic chào giá ở `bid.ts`, logic POD ở `pod.ts`, logic cước ở `record.ts`, logic
  đánh giá ở `review.ts`, logic vị trí ở `location.ts`, logic bài xe trống ở
  `vehiclePost.ts`, logic khớp tuyến ở `routeMatch.ts`) + test
  `tests/freight.test.ts`, `tests/freight-account.test.ts`, `tests/freight-bid.test.ts`,
  `tests/freight-t3.test.ts`, `tests/freight-t4.test.ts`, `tests/freight-vehicle-post.test.ts`,
  `tests/freight-route-match.test.ts`.
- API client `src/shared/supabase/freightAccount.ts` (file `freight.ts` chỉ còn phần
  nền dùng chung + đọc groups/orders_view tối thiểu + tra cứu tracking công khai);
  UI bằng **dialog Thêm/Sửa** (component `FormDialog` dùng chung): tab Đăng ký của
  tôi / Tìm xe & Tải (gồm khối “Đang mở chào giá” + “Chào giá của tôi”, dialog Xem
  chào giá phía chủ tải) / Chuyến của tôi (gồm panel “POD, cước & link theo dõi”,
  khối “Vị trí chuyến (GPS)” và khối “Đánh giá đối tác” trong từng thẻ chuyến) /
  Kết nối (thư mục hiện tóm tắt đánh giá tham khảo của từng đối tác); trang công
  khai `#/track/<token>` cho khách nhận.

### Quy trình phát triển freight: RESET — CÀI MỚI (không di trú)

Dự án đang phát triển, dữ liệu freight chỉ là dữ liệu test nên **không làm migration
di trú nữa**. Mỗi đợt sửa freight, Muse cập nhật file migration gộp ở trên; người
dùng cài lại trên Supabase Dashboard → SQL Editor theo 3 bước:

1. (Tuỳ chọn) Chạy `supabase/wipe_legacy_test_data.sql` — file RIÊNG, chỉ TRUNCATE
   **dữ liệu** trong các bảng cũ (orders, groups, messages, carriers, profiles...)
   để xoá dữ liệu test cũ; không DROP cấu trúc, không đụng tài khoản đăng nhập
   (profiles bị xoá dữ liệu nên tên hiển thị phải đặt lại).
2. Chạy `supabase/reset_freight.sql` — xoá sạch **chỉ** các đối tượng `freight_*`
   (bảng/view/sequence/hàm), tuyệt đối không đụng dữ liệu app đang chạy.
3. Chạy migration gộp bản sạch ở trên, rồi kiểm chứng theo khối cuối file đó.

Hướng dẫn chi tiết: `wms-nang-cap/huong-dan-reset-va-cai-lai-freight.md` (cài lại
nền) và `wms-nang-cap/huong-dan-r2-chao-gia.md` (cập nhật + nghiệm thu chào giá).
Hai migration freight cũ (T1 `20261127000000...` và R1 `20261128000000...`) đã bị
xoá khỏi repo khi chuyển sang quy trình này. Chưa làm: T3 POD + link theo dõi +
ghi nhận cước, T4 đánh giá + GPS mức 2.

## Triển khai lên GitHub Pages

Địa chỉ app: `https://quocdung2107.github.io/wms/`

Các bước làm một lần trên GitHub (repo `wms`):

1. Mở **Settings > Pages**. Ở mục **Build and deployment > Source**, chọn **GitHub Actions**.
2. Mở **Settings > Secrets and variables > Actions**, chuyển sang tab **Variables**, bấm **New repository variable** và thêm 2 biến:
   - `VITE_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = anon key (public) của project Supabase
   (Lấy ở Supabase: Project Settings > API. Không dùng service_role key.)
3. Mở tab **Actions**, chạy lại workflow deploy (hoặc push lên `main`). Chờ workflow xanh.
4. Mở `https://quocdung2107.github.io/wms/` kiểm tra app tải được.

## Cấu hình Supabase Auth (cho đăng nhập OTP của Order Chat)

Vào Supabase Dashboard > **Authentication > URL Configuration**:

1. **Site URL** = `https://quocdung2107.github.io/wms/`
2. **Redirect URLs** > Add URL = `https://quocdung2107.github.io/wms/`
3. Bấm Save. Thử đăng nhập OTP trên địa chỉ Pages, đảm bảo quay về đúng địa chỉ này.

(Khi dev cục bộ, có thể thêm thêm `http://localhost:5173/` vào Redirect URLs.)

## Cài vào màn hình chính (PWA)

- **iPhone (Safari)**: mở địa chỉ app > nút Chia sẻ > **Thêm vào Màn hình chính** > Thêm.
- **Android (Chrome)**: mở địa chỉ app > menu ba chấm > **Cài đặt ứng dụng** / **Thêm vào màn hình chính**.
- **Máy tính (Chrome/Edge)**: bấm biểu tượng cài đặt ở cuối thanh địa chỉ.

Lần đầu cần có mạng để tải app; sau đó công cụ kho chạy offline.
