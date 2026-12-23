# App máy tính Trợ lý kho (Electron)

Cùng giao diện với bản web/PWA, nhưng dữ liệu kho nằm ở **một file SQLite trên ổ đĩa**
thay vì bộ nhớ trình duyệt (OPFS). Đây là bước 1 của lộ trình đồng bộ điện thoại ↔ máy tính:
máy tính giữ bản chính, sau này điện thoại gửi lần đếm lên qua P2P.

## Chạy thử

```bash
npm install                 # ở thư mục gốc (một lần)
cd desktop && npm install   # tải Electron (một lần)
npm start                   # build giao diện (vite --mode desktop) rồi mở app
```

Khi sửa giao diện: chạy `npm run dev` ở thư mục gốc, rồi trong `desktop/`:
`WMS_DEV_URL=http://localhost:5173 npx electron .`

## Đóng gói bộ cài Windows

```bash
cd desktop && npm run dist:win    # ra desktop/release/*.exe (bộ cài NSIS, chưa ký số)
```

Bộ cài chưa ký số nên Windows SmartScreen sẽ cảnh báo lần đầu. Ký số là bước sau.

## Dữ liệu nằm ở đâu

| | Windows |
|---|---|
| Kho dữ liệu | `%APPDATA%\tro-ly-kho\data\kho.sqlite3` |
| Sao lưu tự động | `%APPDATA%\tro-ly-kho\backups\` |

Menu **Tệp** có lối mở nhanh hai thư mục này.

- Mỗi ngày mở app lần đầu: tự sao lưu một bản (nếu đã có dữ liệu).
- Trước mỗi lần khôi phục: tự sao lưu bản hiện tại (tên có `truoc-khoi-phuc`).
- Giữ 20 bản gần nhất, bản cũ hơn tự xoá.

## Chuyển dữ liệu từ PWA sang app máy tính

1. Trong PWA: **Dữ liệu → Sao lưu** → lưu file `kho-backup-….sqlite`.
2. Trong app máy tính: **Dữ liệu → Khôi phục** → chọn file đó.

File sao lưu hai bên cùng định dạng, nên đi được cả chiều ngược lại.

## Cấu trúc

| File | Việc |
|---|---|
| `main.mjs` | Tiến trình chính: cửa sổ, giao thức `app://kho/`, IPC, menu, chỉ một cửa sổ |
| `preload.cjs` | Mở cho giao diện đúng 6 lệnh kho dữ liệu (`window.wmsDesktop.db`) |
| `db-host.mjs` | Kho SQLite bằng `node:sqlite`: query, batch, sao lưu, kiểm tra, khôi phục |
| `shared/backup.mjs` | **Tự sinh** từ `src/shared/db/backup.ts` (`npm run gen`). Đừng sửa tay |

Giao diện không biết mình chạy ở đâu: `src/shared/db/client.ts` gọi `window.wmsDesktop.db`
nếu có, không thì dùng Web Worker như cũ.

## Chưa làm ở bước này

- Đăng nhập Supabase bằng Google trong app máy tính (luồng chuyển hướng OAuth) chưa thử.
- Chưa ký số bộ cài, chưa tự cập nhật.
- Chưa nhận dữ liệu từ điện thoại (bước 2–3).
