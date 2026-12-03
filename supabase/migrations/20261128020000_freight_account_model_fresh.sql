-- =====================================================================
-- MIGRATION GỘP BẢN SẠCH — Lớp trung gian giao tiếp Kho <-> Vận tải
-- Mô hình danh tính THEO TÀI KHOẢN (trạng thái cuối sau T1 + R1)
-- Tên file: 20261128020000_freight_account_model_fresh.sql
-- =====================================================================
-- ⚠️ BẢN CÀI SẠCH — chạy supabase/reset_freight.sql TRƯỚC.
--   File này THAY THẾ hai migration freight trước:
--     - 20261127000000_freight_t1_foundation.sql (đã xoá khỏi repo)
--     - 20261128000000_freight_r1_account_model.sql (đã xoá khỏi repo)
--   Quy trình phát triển hiện tại (người dùng chốt 2026-11-28): dữ liệu
--   freight chỉ là dữ liệu test, KHÔNG di trú nữa — mỗi đợt sửa freight
--   thì cập nhật file này, người dùng reset + chạy lại từ đầu.
--   File tạo TOÀN BỘ schema freight từ trạng thái trống: chỉ bộ RPC
--   freight_acct_* (mô hình tài khoản), KHÔNG còn RPC group của T1,
--   KHÔNG có khối di trú, KHÔNG có đánh dấu deprecated.
--
--   R2 (T2 — CHÀO GIÁ) đã gộp vào file này (mục 8): cột
--   freight_loads.open_for_bids, bảng freight_bids + freight_bid_history,
--   freight_bookings.bid_id, RPC freight_acct_place_bid / update_bid /
--   withdraw_bid / reject_bid / accept_bid (nguyên tử) /
--   expire_stale. Thiết kế: thiet-ke-lai-tai-khoan-va-t2-chao-gia.md
--   Phần 3. Máy trạng thái tải KHÔNG thêm trạng thái BIDDING — "đang có
--   chào giá" là trạng thái hiển thị suy ra từ bid PENDING.
--
--   T3 (mục 9): bảng pod_records + bucket storage 'pod-documents',
--   bảng freight_records (ghi nhận cước hai phía xác nhận), cột
--   freight_bookings.tracking_token / tracking_expires_at + RPC công
--   khai freight_public_tracking (GRANT cho anon — chỉ mốc sự kiện,
--   không giá/SĐT/địa chỉ), RPC freight_acct_submit_pod /
--   confirm_pod / reject_pod / complete_booking (cổng duy nhất vào
--   COMPLETED; advance_booking uỷ thác sang) / create_tracking_link /
--   revoke_tracking_link / get_or_create_freight_record /
--   propose_extra_fee / confirm_extra_fee / remove_extra_fee /
--   mark_paid / confirm_payment / dispute_record. Mã lỗi T3:
--   pod_not_found, pod_not_submitted, pod_photo_required,
--   receiver_required, pod_not_confirmed, record_disputed,
--   record_not_found, invalid_amount, fee_not_found,
--   fee_already_confirmed, cannot_confirm_own_fee, payment_not_marked,
--   cannot_confirm_own_payment, payment_already_confirmed,
--   tracking_not_found.
--
--   T4 (mục 10): bảng freight_reviews (đánh giá tham khảo hai phía sau
--   COMPLETED — hiển thị thuần tuý, KHÔNG tổng hợp điểm vào hồ sơ) +
--   bảng freight_driver_locations (GPS mức 2: tài xế/nhà xe chủ động
--   bật chia sẻ, chỉ chảy khi chuyến đang chạy, chỉ hai phía xem
--   được); RPC freight_acct_create_review / freight_acct_ping_location.
--   Mã lỗi T4: booking_not_completed, review_exists, invalid_stars,
--   cannot_review_self, not_carrier_side, invalid_coords,
--   trip_not_running. Kèm bản sửa luồng POD: advance_booking từ chối
--   advance thẳng sang POD_CONFIRMED bằng mã pod_confirm_via_panel —
--   POD_CONFIRMED chỉ đến được qua freight_acct_confirm_pod (xác nhận
--   nguyên tử cả bản ghi pod_records lẫn trạng thái chuyến).
--
--   UI-3 (mục 11): bảng freight_vehicle_posts (bài đăng XE TRỐNG của
--   nhà xe — nửa còn thiếu của sàn hai chiều) + view feed rút gọn
--   freight_vehicle_posts_feed (không SĐT) + RPC
--   freight_acct_create_vehicle_post / freight_acct_close_vehicle_post.
--   Hết hạn lười theo available_to (không trạng thái EXPIRED). "Mời
--   chở" phía client = freight_acct_create_load DIRECT chỉ định nhà
--   xe của bài đăng — không thêm RPC chốt chuyến mới. Mã lỗi UI-3:
--   invalid_route, invalid_window, vehicle_not_owned,
--   too_many_open_posts, post_not_found, not_owner, post_not_open
--   (+ not_carrier dùng chung).
--
--   Mục 12: CHAT TIN ĐĂNG trên Sàn (nút "Nhắn tin" trên thẻ tin —
--   người dùng duyệt luồng qua mockup 2026-12-03): bảng
--   freight_post_conversations (một hội thoại = một bài đăng tải/xe
--   trống + một người quan tâm) + freight_post_messages (append-only)
--   + view freight_post_conversations_mine (ngữ cảnh + tin cuối + số
--   chưa đọc) + RPC freight_acct_open_post_conversation /
--   freight_acct_send_post_message /
--   freight_acct_mark_post_conversation_read. Thiết kế:
--   thiet-ke-chat-tin-dang-san.md. Mã lỗi mục 12:
--   cannot_chat_own_post, conversation_not_found, message_required,
--   message_too_long.
--
-- Nội dung:
--   Mỗi tài khoản (auth.users) có MỘT hồ sơ đăng ký riêng
--   (freight_account_profiles, hai cờ độc lập is_shipper / is_carrier),
--   kho/xe/tài xế/tuyến thuộc tài khoản (freight_my_*), kết nối giữa hai
--   TÀI KHOẢN (freight_account_links), tải/chuyến lấy tài khoản làm hai
--   phía giao dịch. GROUP chỉ còn là không gian trao đổi: nguồn tạo tải
--   từ đơn (group_id/order_id trên freight_loads = tham chiếu nguồn tuỳ
--   chọn, nullable) và nơi chủ tải chủ động chia sẻ tải vào
--   (freight_load_groups). Không bảng freight nào có FK tới groups —
--   xoá group không xoá được hồ sơ/tải/chuyến của tài khoản.
--
-- Triết lý Bản A — BẮT BUỘC giữ khi sửa file này:
--   * KHÔNG xác thực/duyệt tổ chức, KHÔNG trạng thái "chờ duyệt".
--   * Ngày hết hạn giấy tờ (đăng kiểm / bảo hiểm / bằng lái) chỉ là cột
--     thông tin tự khai để HIỂN THỊ. Không RPC nào đọc *_expires_at để
--     chặn giao dịch (xem ghi chú NT-02 trong
--     freight_acct_assign_vehicle_driver).
--   * Chốt chuyến là xác nhận giữa HAI PHÍA; RPC chỉ bảo đảm toàn vẹn
--     dữ liệu (một load tối đa một booking đang sống, chuyển trạng thái
--     đúng máy trạng thái) — không có bước "sàn phê duyệt".
--
-- Ảnh hưởng: CHỈ tạo mới đối tượng tiền tố freight_. Bảng cũ của app
-- (groups, group_members, orders...) chỉ bị ĐỌC; duy nhất
-- freight_sync_order UPDATE orders.status theo ánh xạ một chiều kèm
-- INSERT order_events, trong khối EXCEPTION bảo vệ: lỗi đồng bộ đơn cũ
-- KHÔNG bao giờ chặn nghiệp vụ chuyến.
--
-- Giả định về schema cũ (đã đối chiếu export thật 2026-11-27):
--   groups(id uuid PK, name, created_by), group_members(group_id,
--   user_id, roles text[]), orders(id, group_id, code, status thuộc
--   CREATED/CONFIRMED/PICKING/IN_TRANSIT/DELIVERED/COMPLETED,
--   updated_at, ...) — bảng orders KHÔNG có completed_at (chỉ có ở
--   orders_view dạng tính toán); order_events(order_id, group_id
--   NOT NULL, actor_id, type, from_status, to_status, note).
--   RPC complete_order(p_order uuid, p_note text) tồn tại — chỉ gọi
--   khi kiểm tra thấy có trong pg_proc, lỗi thì fallback UPDATE.
--   auth.uid() dùng được trong RLS/RPC (Supabase Auth chuẩn).
--
-- Client phụ thuộc: src/shared/supabase/freightAccount.ts,
--   src/shared/supabase/freight.ts (phần nền dùng chung),
--   src/features/freight/*, src/domain/freight/* (máy trạng thái phía
--   client khớp 1-1 với freight_booking_transition_allowed ở đây).
--   Danh sách đối chiếu client <-> file này: xem cuối file.
--
-- Cách áp: Supabase Dashboard -> SQL Editor:
--   1) chạy supabase/reset_freight.sql (xoá sạch freight_* cũ);
--   2) dán toàn bộ file này -> Run;
--   3) chạy khối KIỂM CHỨNG ở cuối file.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. HÀM HỖ TRỢ NỀN (dùng trong RLS và RPC)
-- ---------------------------------------------------------------------

/** Người dùng hiện tại đã đăng nhập hay chưa; chưa thì ném mã lỗi chuẩn. */
CREATE OR REPLACE FUNCTION public.freight_require_uid()
RETURNS uuid
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  RETURN v_uid;
END;
$$;

/** auth.uid() có là thành viên của group không (group = không gian trao đổi). */
CREATE OR REPLACE FUNCTION public.freight_is_group_member(p_group_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = p_group_id AND gm.user_id = auth.uid()
  );
$$;

/** Tập group mà auth.uid() là thành viên (dùng trong view tra cứu). */
CREATE OR REPLACE FUNCTION public.freight_my_group_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT gm.group_id FROM public.group_members gm WHERE gm.user_id = auth.uid();
$$;

/** Thứ hạng trạng thái đơn cũ (khớp ORDER_FLOW phía client). */
CREATE OR REPLACE FUNCTION public.freight_order_rank(p_status text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_status
    WHEN 'CREATED' THEN 0
    WHEN 'CONFIRMED' THEN 1
    WHEN 'PICKING' THEN 2
    WHEN 'IN_TRANSIT' THEN 3
    WHEN 'DELIVERED' THEN 4
    WHEN 'COMPLETED' THEN 5
    ELSE -1
  END;
$$;

/**
 * Máy trạng thái Booking — KHỚP 1-1 với src/domain/freight/booking.ts.
 * p_side: 'SHIPPER' | 'CARRIER' | 'DRIVER' (phía của người thực hiện).
 */
CREATE OR REPLACE FUNCTION public.freight_booking_transition_allowed(p_from text, p_to text, p_side text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_from = 'PENDING_CONFIRM' AND p_to = 'BOOKED'    AND p_side = 'CARRIER' THEN true
    WHEN p_from = 'PENDING_CONFIRM' AND p_to = 'DECLINED'  AND p_side = 'CARRIER' THEN true
    WHEN p_from = 'PENDING_CONFIRM' AND p_to = 'CANCELLED' AND p_side = 'SHIPPER' THEN true
    WHEN p_from = 'BOOKED' AND p_to = 'ARRIVED_PICKUP' AND p_side IN ('CARRIER', 'DRIVER') THEN true
    WHEN p_from = 'BOOKED' AND p_to = 'CANCELLED' THEN true
    WHEN p_from = 'ARRIVED_PICKUP' AND p_to = 'PICKED_UP' THEN true
    WHEN p_from = 'ARRIVED_PICKUP' AND p_to = 'CANCELLED' THEN true
    WHEN p_from = 'PICKED_UP' AND p_to = 'IN_TRANSIT' AND p_side IN ('CARRIER', 'DRIVER') THEN true
    WHEN p_from = 'IN_TRANSIT' AND p_to = 'ARRIVED_DELIVERY' AND p_side IN ('CARRIER', 'DRIVER') THEN true
    WHEN p_from = 'ARRIVED_DELIVERY' AND p_to = 'DELIVERED' AND p_side IN ('CARRIER', 'DRIVER') THEN true
    WHEN p_from = 'DELIVERED' AND p_to = 'POD_CONFIRMED' AND p_side = 'SHIPPER' THEN true
    WHEN p_from = 'DELIVERED' AND p_to = 'COMPLETED' AND p_side = 'SHIPPER' THEN true
    WHEN p_from = 'DELIVERED' AND p_to = 'DISPUTED' THEN true
    WHEN p_from = 'POD_CONFIRMED' AND p_to = 'COMPLETED' AND p_side = 'SHIPPER' THEN true
    WHEN p_from = 'POD_CONFIRMED' AND p_to = 'DISPUTED' THEN true
    WHEN p_from = 'DISPUTED' AND p_to = 'POD_CONFIRMED' AND p_side = 'SHIPPER' THEN true
    WHEN p_from = 'DISPUTED' AND p_to = 'COMPLETED' AND p_side = 'SHIPPER' THEN true
    ELSE false
  END;
$$;

/** Trigger giữ updated_at. */
CREATE OR REPLACE FUNCTION public.freight_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------
-- 2. BẢNG THEO TÀI KHOẢN
-- Mọi bảng sở hữu đều FK về auth.users ON DELETE CASCADE (xoá TÀI KHOẢN
-- thì dữ liệu của tài khoản đi theo — đúng nghĩa sở hữu). Không bảng nào
-- có FK tới groups: xoá group không chạm được vào dữ liệu tài khoản.
-- ---------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS public.freight_load_code_seq;
CREATE SEQUENCE IF NOT EXISTS public.freight_booking_code_seq;

-- Một tài khoản = MỘT dòng đăng ký duy nhất; hai vai trò là hai cờ độc
-- lập (vừa chủ kho vừa vận tải được).
CREATE TABLE IF NOT EXISTS public.freight_account_profiles (
  account_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  display_name text NOT NULL,
  legal_name text,
  tax_code text,
  contact_name text,
  contact_phone text,
  address text,
  province text,
  is_shipper boolean NOT NULL DEFAULT false,
  is_carrier boolean NOT NULL DEFAULT false,
  business_license_no text,
  capability_note text,
  self_declared_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (is_shipper OR is_carrier)
);

CREATE TABLE IF NOT EXISTS public.freight_my_warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  name text NOT NULL,
  address text NOT NULL,
  province text,
  lat double precision,
  lng double precision,
  open_hours jsonb,
  dock_count int,
  arrival_requirements text,
  contact_name text,
  contact_phone text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_my_warehouses_account ON public.freight_my_warehouses (account_id);

-- inspection_expires_at / insurance_expires_at: TỰ KHAI, chỉ hiển thị —
-- không dùng để chặn bất kỳ thao tác nào.
CREATE TABLE IF NOT EXISTS public.freight_my_vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  plate text NOT NULL,
  vehicle_type text NOT NULL,
  payload_kg numeric,
  box_length_m numeric,
  box_width_m numeric,
  box_height_m numeric,
  photo_path text,
  inspection_expires_at date,
  insurance_expires_at date,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, plate)
);
CREATE INDEX IF NOT EXISTS idx_freight_my_vehicles_account ON public.freight_my_vehicles (account_id);

-- account_id = tài khoản NHÀ XE sở hữu dòng; user_id = tài khoản của
-- CHÍNH tài xế (nullable — tài xế chưa có tài khoản vẫn khai được).
CREATE TABLE IF NOT EXISTS public.freight_my_drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  user_id uuid,
  full_name text NOT NULL,
  phone text,
  license_class text,
  license_expires_at date,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_my_drivers_account ON public.freight_my_drivers (account_id);
CREATE INDEX IF NOT EXISTS idx_freight_my_drivers_user ON public.freight_my_drivers (user_id);

CREATE TABLE IF NOT EXISTS public.freight_my_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  from_province text NOT NULL,
  to_province text NOT NULL,
  vehicle_type text,
  ref_price numeric,
  note text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_my_routes_account ON public.freight_my_routes (account_id);

-- Kết nối giữa hai TÀI KHOẢN: một phía mời (PENDING) -> phía kia chấp
-- nhận (ACCEPTED) -> một phía kết thúc (ENDED). Đồng ý hai bên giữa hai
-- tài khoản, không phải duyệt của sàn.
CREATE TABLE IF NOT EXISTS public.freight_account_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  addressee_account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'PAST_DEAL')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'ENDED')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (requester_account_id <> addressee_account_id)
);
-- Một cặp tài khoản chỉ có MỘT dòng kết nối, bất kể chiều mời.
CREATE UNIQUE INDEX IF NOT EXISTS uq_freight_account_links_pair
  ON public.freight_account_links
     (LEAST(requester_account_id, addressee_account_id),
      GREATEST(requester_account_id, addressee_account_id));
CREATE INDEX IF NOT EXISTS idx_freight_account_links_req ON public.freight_account_links (requester_account_id);
CREATE INDEX IF NOT EXISTS idx_freight_account_links_addr ON public.freight_account_links (addressee_account_id);

-- ---------------------------------------------------------------------
-- 3. BẢNG GIAO DỊCH: LOAD, BOOKING, SỰ KIỆN CHUYẾN, CHIA SẺ VÀO GROUP
-- Sinh ra đã ở trạng thái mô hình tài khoản: hai phía là account_id;
-- group_id / directed_group_id / pickup_warehouse_id chỉ là tham chiếu
-- nguồn tuỳ chọn (nullable, không FK) để tương thích dữ liệu hiển thị.
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.freight_loads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  group_id uuid,
  order_id uuid,
  shipment_code text,
  goods_desc text NOT NULL,
  weight_kg numeric,
  packages int,
  volume_m3 numeric,
  vehicle_type_required text,
  pickup_warehouse_id uuid,
  pickup_point_id uuid REFERENCES public.freight_my_warehouses (id) ON DELETE SET NULL,
  pickup_address text,
  pickup_province text,
  delivery_address text,
  delivery_province text,
  delivery_contact_name text,
  delivery_contact_phone text,
  pickup_window_from timestamptz,
  pickup_window_to timestamptz,
  delivery_window_to timestamptz,
  visibility text NOT NULL DEFAULT 'NETWORK' CHECK (visibility IN ('DIRECT', 'NETWORK', 'PUBLIC')),
  directed_group_id uuid,
  directed_account_id uuid,
  asking_price numeric,
  -- T2: tải có nhận chào giá không. Mặc định theo mức hiển thị do RPC
  -- tạo tải quyết (DIRECT=false, NETWORK/PUBLIC=true), chủ tải đổi được.
  open_for_bids boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('DRAFT', 'POSTED', 'ASSIGNED', 'BOOKED', 'EXPIRED', 'CANCELLED')),
  expires_at timestamptz,
  created_by uuid,
  poster_account_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_loads_group ON public.freight_loads (group_id);
CREATE INDEX IF NOT EXISTS idx_freight_loads_status ON public.freight_loads (status, visibility);
CREATE INDEX IF NOT EXISTS idx_freight_loads_order ON public.freight_loads (order_id);
CREATE INDEX IF NOT EXISTS idx_freight_loads_poster ON public.freight_loads (poster_account_id);
CREATE INDEX IF NOT EXISTS idx_freight_loads_directed ON public.freight_loads (directed_account_id);

CREATE TABLE IF NOT EXISTS public.freight_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  load_id uuid NOT NULL REFERENCES public.freight_loads (id),
  order_id uuid,
  shipper_group_id uuid,
  carrier_group_id uuid,
  shipper_account_id uuid,
  carrier_account_id uuid,
  vehicle_id uuid,
  driver_id uuid,
  my_vehicle_id uuid REFERENCES public.freight_my_vehicles (id) ON DELETE SET NULL,
  my_driver_id uuid REFERENCES public.freight_my_drivers (id) ON DELETE SET NULL,
  price_agreed numeric,
  status text NOT NULL DEFAULT 'PENDING_CONFIRM' CHECK (status IN (
    'PENDING_CONFIRM', 'BOOKED', 'ARRIVED_PICKUP', 'PICKED_UP', 'IN_TRANSIT',
    'ARRIVED_DELIVERY', 'DELIVERED', 'POD_CONFIRMED', 'COMPLETED',
    'DISPUTED', 'CANCELLED', 'DECLINED'
  )),
  pickup_at_actual timestamptz,
  delivered_at_actual timestamptz,
  cancel_reason text,
  cancelled_by_side text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_bookings_load ON public.freight_bookings (load_id);
CREATE INDEX IF NOT EXISTS idx_freight_bookings_shipper ON public.freight_bookings (shipper_group_id);
CREATE INDEX IF NOT EXISTS idx_freight_bookings_carrier ON public.freight_bookings (carrier_group_id);
CREATE INDEX IF NOT EXISTS idx_freight_bookings_shipper_acct ON public.freight_bookings (shipper_account_id);
CREATE INDEX IF NOT EXISTS idx_freight_bookings_carrier_acct ON public.freight_bookings (carrier_account_id);
-- Một load chỉ có tối đa MỘT booking đang sống (chưa CANCELLED/DECLINED).
CREATE UNIQUE INDEX IF NOT EXISTS uq_freight_bookings_live_per_load
  ON public.freight_bookings (load_id)
  WHERE status NOT IN ('CANCELLED', 'DECLINED');

-- Sự kiện chuyến: APPEND-ONLY. Không có policy INSERT/UPDATE/DELETE trực
-- tiếp — chỉ RPC (SECURITY DEFINER) được ghi; không ai sửa/xoá được dòng
-- đã ghi. Đây là "bộ nhớ chung" để hai bên đối chiếu khi cần.
CREATE TABLE IF NOT EXISTS public.freight_booking_events (
  id bigserial PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES public.freight_bookings (id) ON DELETE CASCADE,
  event_type text NOT NULL,
  actor_id uuid,
  actor_side text CHECK (actor_side IN ('SHIPPER', 'CARRIER', 'DRIVER', 'SYSTEM')),
  from_status text,
  to_status text,
  lat double precision,
  lng double precision,
  note text,
  source text NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'GPS', 'SYSTEM')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_events_booking ON public.freight_booking_events (booking_id, id);

-- Chủ tải "chia sẻ tải vào group": group_id là uuid MỀM, không FK —
-- xoá group chỉ làm dòng chia sẻ vô nghĩa, không xoá được tải.
CREATE TABLE IF NOT EXISTS public.freight_load_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES public.freight_loads (id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  shared_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (load_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_freight_load_groups_load ON public.freight_load_groups (load_id);
CREATE INDEX IF NOT EXISTS idx_freight_load_groups_group ON public.freight_load_groups (group_id);

-- Trigger updated_at cho các bảng có cột updated_at.
DROP TRIGGER IF EXISTS trg_freight_account_profiles_touch ON public.freight_account_profiles;
CREATE TRIGGER trg_freight_account_profiles_touch BEFORE UPDATE ON public.freight_account_profiles
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();
DROP TRIGGER IF EXISTS trg_freight_my_warehouses_touch ON public.freight_my_warehouses;
CREATE TRIGGER trg_freight_my_warehouses_touch BEFORE UPDATE ON public.freight_my_warehouses
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();
DROP TRIGGER IF EXISTS trg_freight_my_vehicles_touch ON public.freight_my_vehicles;
CREATE TRIGGER trg_freight_my_vehicles_touch BEFORE UPDATE ON public.freight_my_vehicles
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();
DROP TRIGGER IF EXISTS trg_freight_my_drivers_touch ON public.freight_my_drivers;
CREATE TRIGGER trg_freight_my_drivers_touch BEFORE UPDATE ON public.freight_my_drivers
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();
DROP TRIGGER IF EXISTS trg_freight_account_links_touch ON public.freight_account_links;
CREATE TRIGGER trg_freight_account_links_touch BEFORE UPDATE ON public.freight_account_links
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();
DROP TRIGGER IF EXISTS trg_freight_loads_touch ON public.freight_loads;
CREATE TRIGGER trg_freight_loads_touch BEFORE UPDATE ON public.freight_loads
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();
DROP TRIGGER IF EXISTS trg_freight_bookings_touch ON public.freight_bookings;
CREATE TRIGGER trg_freight_bookings_touch BEFORE UPDATE ON public.freight_bookings
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();

-- ---------------------------------------------------------------------
-- 4. HELPER THEO TÀI KHOẢN + GHI SỰ KIỆN + ĐỒNG BỘ ĐƠN CŨ
-- ---------------------------------------------------------------------

/** Hai tài khoản đã kết nối ACCEPTED với nhau chưa (bất kể chiều mời). */
CREATE OR REPLACE FUNCTION public.freight_acct_is_linked(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_a IS NOT NULL AND p_b IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.freight_account_links lk
    WHERE lk.status = 'ACCEPTED'
      AND ((lk.requester_account_id = p_a AND lk.addressee_account_id = p_b)
        OR (lk.requester_account_id = p_b AND lk.addressee_account_id = p_a))
  );
$$;

/** Tập tài khoản đã kết nối ACCEPTED với auth.uid(). */
CREATE OR REPLACE FUNCTION public.freight_acct_my_linked_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lk.addressee_account_id FROM public.freight_account_links lk
  WHERE lk.status = 'ACCEPTED' AND lk.requester_account_id = auth.uid()
  UNION
  SELECT lk.requester_account_id FROM public.freight_account_links lk
  WHERE lk.status = 'ACCEPTED' AND lk.addressee_account_id = auth.uid();
$$;

/** Hai tài khoản có cùng thuộc ít nhất một group trao đổi không. */
CREATE OR REPLACE FUNCTION public.freight_acct_shares_group(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_a IS NOT NULL AND p_b IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.group_members gm1
    JOIN public.group_members gm2 ON gm2.group_id = gm1.group_id
    WHERE gm1.user_id = p_a AND gm2.user_id = p_b
  );
$$;

/**
 * Phía của người gọi đối với một chuyến THEO TÀI KHOẢN — khớp
 * src/domain/freight/account.ts (accountActorSide):
 *   'SHIPPER' nếu auth.uid() = p_shipper_account_id;
 *   'DRIVER'  nếu có freight_my_drivers d: d.user_id = auth.uid()
 *             AND d.account_id = p_carrier_account_id AND d.active;
 *   'CARRIER' nếu auth.uid() = p_carrier_account_id;
 *   NULL nếu không liên quan.
 * Trường hợp tự vận chuyển (shipper = carrier = người gọi): trả SHIPPER;
 * freight_acct_advance_booking tự phân phía theo chuyển đổi khi cần.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_actor_side(p_shipper_account_id uuid, p_carrier_account_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() = p_shipper_account_id THEN
    RETURN 'SHIPPER';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.freight_my_drivers d
    WHERE d.user_id = auth.uid() AND d.account_id = p_carrier_account_id AND d.active
  ) THEN
    RETURN 'DRIVER';
  END IF;
  IF auth.uid() IS NOT NULL AND auth.uid() = p_carrier_account_id THEN
    RETURN 'CARRIER';
  END IF;
  RETURN NULL;
END;
$$;

/** Ghi một dòng sự kiện chuyến (append-only). */
CREATE OR REPLACE FUNCTION public.freight_add_event(
  p_booking_id uuid, p_event_type text, p_actor_side text,
  p_from text, p_to text, p_note text, p_lat double precision, p_lng double precision
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.freight_booking_events
    (booking_id, event_type, actor_id, actor_side, from_status, to_status, note, lat, lng)
  VALUES
    (p_booking_id, p_event_type, auth.uid(), p_actor_side, p_from, p_to, p_note, p_lat, p_lng);
END;
$$;

/**
 * Đồng bộ ánh xạ Booking -> orders.status (Bản A mục 2.6, một chiều, chỉ
 * tiến). Toàn bộ khối nằm trong EXCEPTION: đồng bộ là PHỤ TRỢ — lỗi ở
 * đây không bao giờ được chặn nghiệp vụ chuyến (sự kiện freight là
 * nguồn sự thật của lớp giao tiếp). orders KHÔNG có completed_at nên
 * chỉ UPDATE status/updated_at; order_events.group_id là NOT NULL nên
 * INSERT phải kèm group_id của đơn (đã đối chiếu schema thật
 * 2026-11-27).
 */
CREATE OR REPLACE FUNCTION public.freight_sync_order(p_order_id uuid, p_booking_code text, p_to_booking_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target text := CASE p_to_booking_status
    WHEN 'BOOKED' THEN 'CONFIRMED'
    WHEN 'PICKED_UP' THEN 'PICKING'
    WHEN 'IN_TRANSIT' THEN 'IN_TRANSIT'
    WHEN 'DELIVERED' THEN 'DELIVERED'
    WHEN 'COMPLETED' THEN 'COMPLETED'
    ELSE NULL
  END;
  v_cur text;
  v_group uuid;
BEGIN
  IF p_order_id IS NULL OR v_target IS NULL THEN
    RETURN;
  END IF;
  BEGIN
    SELECT o.status, o.group_id INTO v_cur, v_group FROM public.orders o WHERE o.id = p_order_id;
    IF v_cur IS NULL THEN
      RETURN;
    END IF;
    IF public.freight_order_rank(v_target) <= public.freight_order_rank(v_cur) THEN
      RETURN;
    END IF;
    IF v_target = 'COMPLETED' AND EXISTS (
      SELECT 1 FROM pg_proc pr
      JOIN pg_namespace ns ON ns.oid = pr.pronamespace
      WHERE ns.nspname = 'public' AND pr.proname = 'complete_order'
    ) THEN
      BEGIN
        PERFORM public.complete_order(p_order_id, 'Đồng bộ từ chuyến ' || p_booking_code);
      EXCEPTION WHEN OTHERS THEN
        UPDATE public.orders SET status = 'COMPLETED', updated_at = now()
        WHERE id = p_order_id AND status = v_cur;
      END;
    ELSE
      UPDATE public.orders SET status = v_target, updated_at = now() WHERE id = p_order_id AND status = v_cur;
      IF FOUND THEN
        INSERT INTO public.order_events (order_id, group_id, actor_id, type, from_status, to_status, note)
        VALUES (p_order_id, v_group, auth.uid(), 'freight_status', v_cur, v_target, 'Đồng bộ từ chuyến ' || p_booking_code);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
END;
$$;

-- ---------------------------------------------------------------------
-- 5. RLS — đọc theo quan hệ giao dịch; ghi nhạy cảm chỉ qua RPC;
-- ghi danh mục của chính mình qua RLS.
--
-- QUY TẮC CHỐNG ĐỆ QUY RLS (bài học 2026-11-28): biểu thức policy
-- KHÔNG ĐƯỢC chứa subquery trần (EXISTS SELECT...) chạm sang bảng
-- freight_* khác — Postgres đánh giá policy của bảng bị chạm tới và
-- hai bảng tham chiếu lẫn nhau (bookings ⇄ drivers) sẽ gây lỗi
-- 42P17 "infinite recursion detected in policy" cho MỌI truy vấn
-- authenticated (anon không dính vì không có policy áp cho anon).
-- Mọi kiểm tra xuyên bảng PHẢI qua helper SECURITY DEFINER dưới đây
-- (chạy quyền owner, bỏ qua RLS của bảng bên trong → cắt vòng lặp).
-- ---------------------------------------------------------------------

ALTER TABLE public.freight_account_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_my_warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_my_vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_my_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_my_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_account_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_loads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_booking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_load_groups ENABLE ROW LEVEL SECURITY;

-- ----- Helper SECURITY DEFINER cho policy (cắt đệ quy RLS) -----

/** auth.uid() có là tài xế ĐANG HOẠT ĐỘNG liên kết với nhà xe này không. */
CREATE OR REPLACE FUNCTION public.freight_acct_driver_linked_to(p_carrier_account_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_my_drivers d
    WHERE d.user_id = auth.uid() AND d.account_id = p_carrier_account_id AND d.active
  );
$$;

/** auth.uid() thấy được booking này không (một phía hoặc tài xế liên kết). */
CREATE OR REPLACE FUNCTION public.freight_acct_booking_visible(p_booking_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_bookings b
    WHERE b.id = p_booking_id
      AND (b.shipper_account_id = auth.uid() OR b.carrier_account_id = auth.uid()
        OR public.freight_acct_driver_linked_to(b.carrier_account_id))
  );
$$;

/** Trên tải này có booking mà auth.uid() là một phía không. */
CREATE OR REPLACE FUNCTION public.freight_acct_load_has_my_booking(p_load_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_bookings b
    WHERE b.load_id = p_load_id
      AND (b.shipper_account_id = auth.uid() OR b.carrier_account_id = auth.uid())
  );
$$;

/** Xe này có nằm trong booking mà auth.uid() là chủ hàng không. */
CREATE OR REPLACE FUNCTION public.freight_acct_vehicle_in_my_booking(p_vehicle_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_bookings b
    WHERE b.my_vehicle_id = p_vehicle_id AND b.shipper_account_id = auth.uid()
  );
$$;

/** Tài xế này có nằm trong booking mà auth.uid() là chủ hàng không. */
CREATE OR REPLACE FUNCTION public.freight_acct_driver_in_my_booking(p_driver_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_bookings b
    WHERE b.my_driver_id = p_driver_id AND b.shipper_account_id = auth.uid()
  );
$$;

/** Kho này có là điểm lấy của một booking ĐANG SỐNG mà auth.uid() là nhà xe không. */
CREATE OR REPLACE FUNCTION public.freight_acct_warehouse_pickup_for_me(p_warehouse_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_loads l
    JOIN public.freight_bookings b ON b.load_id = l.id
    WHERE l.pickup_point_id = p_warehouse_id
      AND b.carrier_account_id = auth.uid()
      AND b.status NOT IN ('CANCELLED', 'DECLINED')
  );
$$;

-- (Hai helper *_proposed_to_me tham chiếu freight_bids — bảng chỉ được
-- tạo ở Phần T2 — nên chúng được định nghĩa ở Phần T2, ngay trước các
-- policy dùng chúng. Hàm LANGUAGE sql kiểm tra bảng tham chiếu ngay
-- khi CREATE nên không thể định nghĩa trước khi bảng tồn tại.)

-- Hồ sơ tài khoản: mọi người đã đăng nhập đọc được (thư mục đối tác —
-- thông tin tự khai để hai bên liên lạc, luôn hiển thị kèm nhãn tự khai
-- phía client). Ghi chỉ qua RPC freight_acct_upsert_profile.
DROP POLICY IF EXISTS freight_account_profiles_select ON public.freight_account_profiles;
CREATE POLICY freight_account_profiles_select ON public.freight_account_profiles
  FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);

-- Kho của tôi: chủ sở hữu đọc/ghi; nhà xe có booking ĐANG SỐNG gắn với
-- load lấy hàng tại kho này đọc được (biết điểm lấy sau khi chốt).
DROP POLICY IF EXISTS freight_my_warehouses_select ON public.freight_my_warehouses;
CREATE POLICY freight_my_warehouses_select ON public.freight_my_warehouses
  FOR SELECT TO authenticated USING (
    account_id = auth.uid()
    OR public.freight_acct_warehouse_pickup_for_me(freight_my_warehouses.id)
  );
DROP POLICY IF EXISTS freight_my_warehouses_insert ON public.freight_my_warehouses;
CREATE POLICY freight_my_warehouses_insert ON public.freight_my_warehouses
  FOR INSERT TO authenticated WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_warehouses_update ON public.freight_my_warehouses;
CREATE POLICY freight_my_warehouses_update ON public.freight_my_warehouses
  FOR UPDATE TO authenticated USING (account_id = auth.uid()) WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_warehouses_delete ON public.freight_my_warehouses;
CREATE POLICY freight_my_warehouses_delete ON public.freight_my_warehouses
  FOR DELETE TO authenticated USING (account_id = auth.uid());

-- Xe của tôi: chủ sở hữu đọc/ghi; chủ hàng của booking đã gán xe này
-- đọc được (hiển thị cho đối tác sau khi chốt).
DROP POLICY IF EXISTS freight_my_vehicles_select ON public.freight_my_vehicles;
CREATE POLICY freight_my_vehicles_select ON public.freight_my_vehicles
  FOR SELECT TO authenticated USING (
    account_id = auth.uid()
    OR public.freight_acct_vehicle_in_my_booking(freight_my_vehicles.id)
  );
DROP POLICY IF EXISTS freight_my_vehicles_insert ON public.freight_my_vehicles;
CREATE POLICY freight_my_vehicles_insert ON public.freight_my_vehicles
  FOR INSERT TO authenticated WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_vehicles_update ON public.freight_my_vehicles;
CREATE POLICY freight_my_vehicles_update ON public.freight_my_vehicles
  FOR UPDATE TO authenticated USING (account_id = auth.uid()) WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_vehicles_delete ON public.freight_my_vehicles;
CREATE POLICY freight_my_vehicles_delete ON public.freight_my_vehicles
  FOR DELETE TO authenticated USING (account_id = auth.uid());

-- Tài xế của tôi: chủ sở hữu đọc/ghi; chính tài xế (user_id) đọc được;
-- chủ hàng của booking đã gán tài xế này đọc được.
DROP POLICY IF EXISTS freight_my_drivers_select ON public.freight_my_drivers;
CREATE POLICY freight_my_drivers_select ON public.freight_my_drivers
  FOR SELECT TO authenticated USING (
    account_id = auth.uid()
    OR user_id = auth.uid()
    OR public.freight_acct_driver_in_my_booking(freight_my_drivers.id)
  );
DROP POLICY IF EXISTS freight_my_drivers_insert ON public.freight_my_drivers;
CREATE POLICY freight_my_drivers_insert ON public.freight_my_drivers
  FOR INSERT TO authenticated WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_drivers_update ON public.freight_my_drivers;
CREATE POLICY freight_my_drivers_update ON public.freight_my_drivers
  FOR UPDATE TO authenticated USING (account_id = auth.uid()) WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_drivers_delete ON public.freight_my_drivers;
CREATE POLICY freight_my_drivers_delete ON public.freight_my_drivers
  FOR DELETE TO authenticated USING (account_id = auth.uid());

-- Tuyến của tôi: thông tin nhà xe TỰ CÔNG BỐ — mọi người đã đăng nhập
-- đọc được; ghi chỉ chủ sở hữu.
DROP POLICY IF EXISTS freight_my_routes_select ON public.freight_my_routes;
CREATE POLICY freight_my_routes_select ON public.freight_my_routes
  FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS freight_my_routes_insert ON public.freight_my_routes;
CREATE POLICY freight_my_routes_insert ON public.freight_my_routes
  FOR INSERT TO authenticated WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_routes_update ON public.freight_my_routes;
CREATE POLICY freight_my_routes_update ON public.freight_my_routes
  FOR UPDATE TO authenticated USING (account_id = auth.uid()) WITH CHECK (account_id = auth.uid());
DROP POLICY IF EXISTS freight_my_routes_delete ON public.freight_my_routes;
CREATE POLICY freight_my_routes_delete ON public.freight_my_routes
  FOR DELETE TO authenticated USING (account_id = auth.uid());

-- Kết nối tài khoản: một trong hai phía đọc được; tạo PENDING chỉ với
-- requester = chính mình (RPC là đường chính, policy là lớp bảo hiểm);
-- cập nhật bởi một trong hai phía (RPC guard trạng thái chặt hơn).
DROP POLICY IF EXISTS freight_account_links_select ON public.freight_account_links;
CREATE POLICY freight_account_links_select ON public.freight_account_links
  FOR SELECT TO authenticated USING (
    requester_account_id = auth.uid() OR addressee_account_id = auth.uid()
  );
DROP POLICY IF EXISTS freight_account_links_insert ON public.freight_account_links;
CREATE POLICY freight_account_links_insert ON public.freight_account_links
  FOR INSERT TO authenticated WITH CHECK (
    requester_account_id = auth.uid() AND status = 'PENDING'
  );
DROP POLICY IF EXISTS freight_account_links_update ON public.freight_account_links;
CREATE POLICY freight_account_links_update ON public.freight_account_links
  FOR UPDATE TO authenticated
  USING (requester_account_id = auth.uid() OR addressee_account_id = auth.uid())
  WITH CHECK (requester_account_id = auth.uid() OR addressee_account_id = auth.uid());

-- Tải: chủ tải, tài khoản được chỉ định, hai phía của một booking trên
-- tải, và thành viên group được chủ tải chia sẻ tải vào — đọc được.
-- Ghi chỉ qua RPC.
DROP POLICY IF EXISTS freight_loads_select_acct ON public.freight_loads;
CREATE POLICY freight_loads_select_acct ON public.freight_loads
  FOR SELECT TO authenticated USING (
    poster_account_id = auth.uid()
    OR directed_account_id = auth.uid()
    OR public.freight_acct_load_has_my_booking(freight_loads.id)
    OR EXISTS (
      SELECT 1 FROM public.freight_load_groups lg
      WHERE lg.load_id = freight_loads.id AND public.freight_is_group_member(lg.group_id)
    )
  );

-- Booking: hai phía giao dịch + tài xế liên kết của nhà xe đọc được.
-- Ghi chỉ qua RPC.
DROP POLICY IF EXISTS freight_bookings_select_acct ON public.freight_bookings;
CREATE POLICY freight_bookings_select_acct ON public.freight_bookings
  FOR SELECT TO authenticated USING (
    shipper_account_id = auth.uid()
    OR carrier_account_id = auth.uid()
    OR public.freight_acct_driver_linked_to(freight_bookings.carrier_account_id)
  );

-- Sự kiện: hai phía của booking + tài xế liên kết đọc được; append-only
-- (không policy ghi).
DROP POLICY IF EXISTS freight_events_select_acct ON public.freight_booking_events;
CREATE POLICY freight_events_select_acct ON public.freight_booking_events
  FOR SELECT TO authenticated USING (
    public.freight_acct_booking_visible(freight_booking_events.booking_id)
  );

-- Chia sẻ tải vào group: chủ tải và thành viên group đích đọc được.
-- Ghi chỉ qua RPC share/unshare.
DROP POLICY IF EXISTS freight_load_groups_select ON public.freight_load_groups;
CREATE POLICY freight_load_groups_select ON public.freight_load_groups
  FOR SELECT TO authenticated USING (
    shared_by = auth.uid() OR public.freight_is_group_member(group_id)
  );

GRANT SELECT ON public.freight_account_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.freight_my_warehouses TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.freight_my_vehicles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.freight_my_drivers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.freight_my_routes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.freight_account_links TO authenticated;
GRANT SELECT ON public.freight_loads, public.freight_bookings, public.freight_booking_events TO authenticated;
GRANT SELECT ON public.freight_load_groups TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_is_group_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_my_group_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_is_linked(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_actor_side(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_my_linked_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_shares_group(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_driver_linked_to(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_booking_visible(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_load_has_my_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_vehicle_in_my_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_driver_in_my_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_warehouse_pickup_for_me(uuid) TO authenticated;

-- ---------------------------------------------------------------------
-- 6. VIEW TRA CỨU freight_loads_discover (bản rút gọn theo tài khoản)
-- Chỉ tỉnh đi/đến, loại hàng, khối lượng/kiện, cửa sổ giờ, giá mong
-- muốn — KHÔNG địa chỉ chi tiết/SĐT. Điều kiện thấy:
--   - tải của chính mình;
--   - PUBLIC: mọi tài khoản đã đăng nhập;
--   - DIRECT: đúng tài khoản được chỉ định;
--   - NETWORK: đã kết nối ACCEPTED với chủ tải, HOẶC cùng thuộc một
--     group trao đổi với chủ tải (group là nơi gặp nhau);
--   - tải được chủ tải chia sẻ vào một group mà mình là thành viên.
-- View chạy với quyền owner (bỏ qua RLS bảng gốc) như carriers_public —
-- điều kiện lọc nằm trong WHERE.
-- ---------------------------------------------------------------------

CREATE OR REPLACE VIEW public.freight_loads_discover AS
SELECT
  l.id,
  l.code,
  l.poster_account_id,
  ap.display_name AS poster_display_name,
  l.goods_desc,
  l.weight_kg,
  l.packages,
  l.volume_m3,
  l.vehicle_type_required,
  l.pickup_province,
  l.delivery_province,
  l.pickup_window_from,
  l.pickup_window_to,
  l.delivery_window_to,
  l.visibility,
  l.asking_price,
  l.status,
  l.expires_at,
  l.created_at,
  l.open_for_bids
FROM public.freight_loads l
LEFT JOIN public.freight_account_profiles ap ON ap.account_id = l.poster_account_id
WHERE l.status = 'POSTED'
  AND (
    l.poster_account_id = auth.uid()
    OR l.visibility = 'PUBLIC'
    OR (l.visibility = 'DIRECT' AND l.directed_account_id = auth.uid())
    OR (l.visibility = 'NETWORK' AND (
      public.freight_acct_is_linked(l.poster_account_id, auth.uid())
      OR public.freight_acct_shares_group(l.poster_account_id, auth.uid())
    ))
    OR EXISTS (
      SELECT 1 FROM public.freight_load_groups lg
      WHERE lg.load_id = l.id AND lg.group_id IN (SELECT public.freight_my_group_ids())
    )
  );
GRANT SELECT ON public.freight_loads_discover TO authenticated;

-- ---------------------------------------------------------------------
-- 7. RPC freight_acct_* (SECURITY DEFINER — cổng ghi nhạy cảm)
-- Mã lỗi là chuỗi cấu trúc, client map sang tiếng Việt
-- (src/shared/supabase/freight.ts + freightAccount.ts):
-- not_authenticated, not_member, forbidden, not_party, not_poster,
-- not_carrier, invalid_transition, note_required, reason_required,
-- load_not_found, load_not_open, booking_not_found, carrier_not_found,
-- invalid_visibility, directed_required, not_linked,
-- order_not_in_group, warehouse_not_found, vehicle_not_found,
-- driver_not_found, has_active_booking, already_booked, invalid_role,
-- account_not_found, already_linked, link_not_found, cannot_link_self.
-- Mã lỗi T2 (mục 8): own_load, bidding_closed, not_visible,
-- invalid_price, invalid_expiry, bid_not_found, bid_expired,
-- not_bid_owner.
-- ---------------------------------------------------------------------

-- ----- Hồ sơ tài khoản (tự khai) -----

CREATE OR REPLACE FUNCTION public.freight_acct_upsert_profile(
  p_display_name text, p_legal_name text, p_tax_code text,
  p_contact_name text, p_contact_phone text, p_address text, p_province text,
  p_is_shipper boolean, p_is_carrier boolean,
  p_business_license_no text, p_capability_note text
)
RETURNS public.freight_account_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_row public.freight_account_profiles;
BEGIN
  IF COALESCE(btrim(p_display_name), '') = '' THEN
    RAISE EXCEPTION 'note_required';
  END IF;
  IF NOT COALESCE(p_is_shipper, false) AND NOT COALESCE(p_is_carrier, false) THEN
    RAISE EXCEPTION 'invalid_role';
  END IF;
  INSERT INTO public.freight_account_profiles
    (account_id, display_name, legal_name, tax_code, contact_name, contact_phone,
     address, province, is_shipper, is_carrier, business_license_no, capability_note)
  VALUES
    (v_uid, btrim(p_display_name), p_legal_name, p_tax_code, p_contact_name, p_contact_phone,
     p_address, p_province, COALESCE(p_is_shipper, false), COALESCE(p_is_carrier, false),
     p_business_license_no, p_capability_note)
  ON CONFLICT (account_id) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    legal_name = EXCLUDED.legal_name,
    tax_code = EXCLUDED.tax_code,
    contact_name = EXCLUDED.contact_name,
    contact_phone = EXCLUDED.contact_phone,
    address = EXCLUDED.address,
    province = EXCLUDED.province,
    is_shipper = EXCLUDED.is_shipper,
    is_carrier = EXCLUDED.is_carrier,
    business_license_no = EXCLUDED.business_license_no,
    capability_note = EXCLUDED.capability_note
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- ----- Tải đăng theo tài khoản -----

CREATE OR REPLACE FUNCTION public.freight_acct_create_load(
  p_source_group_id uuid, p_order_id uuid, p_shipment_code text, p_goods_desc text,
  p_weight_kg numeric, p_packages int, p_volume_m3 numeric, p_vehicle_type_required text,
  p_pickup_point_id uuid, p_pickup_address text, p_pickup_province text,
  p_delivery_address text, p_delivery_province text,
  p_delivery_contact_name text, p_delivery_contact_phone text,
  p_pickup_window_from timestamptz, p_pickup_window_to timestamptz, p_delivery_window_to timestamptz,
  p_visibility text, p_directed_account_id uuid, p_asking_price numeric, p_expires_at timestamptz,
  p_open_for_bids boolean
)
RETURNS public.freight_loads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_group uuid := p_source_group_id;
  -- T2 (thiết kế 3.4): DIRECT mặc định KHÔNG nhận bid (chỉ bật khi chủ
  -- tải chủ động chọn — khi đó chỉ tài khoản được chỉ định chào được);
  -- NETWORK/PUBLIC mặc định MỞ chào giá, chủ tải tắt được.
  v_open boolean := COALESCE(p_open_for_bids, p_visibility <> 'DIRECT');
  v_row public.freight_loads;
BEGIN
  IF COALESCE(btrim(p_goods_desc), '') = '' THEN
    RAISE EXCEPTION 'note_required';
  END IF;
  IF p_visibility NOT IN ('DIRECT', 'NETWORK', 'PUBLIC') THEN
    RAISE EXCEPTION 'invalid_visibility';
  END IF;
  IF p_visibility = 'DIRECT' THEN
    IF p_directed_account_id IS NULL THEN
      RAISE EXCEPTION 'directed_required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.freight_account_profiles ap WHERE ap.account_id = p_directed_account_id
    ) THEN
      RAISE EXCEPTION 'carrier_not_found';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.freight_account_profiles ap
      WHERE ap.account_id = p_directed_account_id AND ap.is_carrier
    ) THEN
      RAISE EXCEPTION 'not_carrier';
    END IF;
  END IF;
  -- Nguồn tuỳ chọn: gắn đơn thì đơn phải thuộc một group mà người gọi là
  -- thành viên (kiểm tra NGUỒN DỮ LIỆU, không phải quyền sở hữu tải).
  IF p_order_id IS NOT NULL THEN
    SELECT o.group_id INTO v_group FROM public.orders o WHERE o.id = p_order_id;
    IF v_group IS NULL OR NOT public.freight_is_group_member(v_group) THEN
      RAISE EXCEPTION 'order_not_in_group';
    END IF;
  ELSIF v_group IS NOT NULL AND NOT public.freight_is_group_member(v_group) THEN
    RAISE EXCEPTION 'not_member';
  END IF;
  IF p_pickup_point_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_warehouses w
    WHERE w.id = p_pickup_point_id AND w.account_id = v_uid
  ) THEN
    RAISE EXCEPTION 'warehouse_not_found';
  END IF;
  INSERT INTO public.freight_loads (
    code, group_id, order_id, shipment_code, goods_desc, weight_kg, packages, volume_m3,
    vehicle_type_required, pickup_point_id, pickup_address, pickup_province,
    delivery_address, delivery_province, delivery_contact_name, delivery_contact_phone,
    pickup_window_from, pickup_window_to, delivery_window_to,
    visibility, directed_account_id, asking_price, open_for_bids, status, expires_at, created_by,
    poster_account_id
  ) VALUES (
    'TAI-' || lpad(nextval('public.freight_load_code_seq')::text, 6, '0'),
    v_group, p_order_id, p_shipment_code, btrim(p_goods_desc), p_weight_kg, p_packages, p_volume_m3,
    p_vehicle_type_required, p_pickup_point_id, p_pickup_address, p_pickup_province,
    p_delivery_address, p_delivery_province, p_delivery_contact_name, p_delivery_contact_phone,
    p_pickup_window_from, p_pickup_window_to, p_delivery_window_to,
    p_visibility, p_directed_account_id, p_asking_price, v_open, 'POSTED', p_expires_at, v_uid,
    v_uid
  )
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.freight_acct_cancel_load(p_load_id uuid, p_reason text)
RETURNS public.freight_loads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_load public.freight_loads;
  v_booking public.freight_bookings;
  v_row public.freight_loads;
BEGIN
  SELECT * INTO v_load FROM public.freight_loads WHERE id = p_load_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'load_not_found';
  END IF;
  IF v_load.poster_account_id IS DISTINCT FROM v_uid AND v_load.created_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_poster';
  END IF;
  IF v_load.status NOT IN ('DRAFT', 'POSTED', 'ASSIGNED') THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  SELECT * INTO v_booking FROM public.freight_bookings
  WHERE load_id = v_load.id AND status NOT IN ('CANCELLED', 'DECLINED')
  LIMIT 1;
  IF FOUND THEN
    IF v_booking.status <> 'PENDING_CONFIRM' THEN
      RAISE EXCEPTION 'has_active_booking';
    END IF;
    UPDATE public.freight_bookings
    SET status = 'CANCELLED', cancel_reason = p_reason, cancelled_by_side = 'SHIPPER'
    WHERE id = v_booking.id;
    PERFORM public.freight_add_event(v_booking.id, 'CANCELLED', 'SHIPPER', v_booking.status, 'CANCELLED', p_reason, NULL, NULL);
  END IF;
  UPDATE public.freight_loads SET status = 'CANCELLED' WHERE id = v_load.id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- ----- Chia sẻ tải vào group (group = nơi trao đổi, không phải sở hữu) -----

CREATE OR REPLACE FUNCTION public.freight_acct_share_load_to_group(p_load_id uuid, p_group_id uuid)
RETURNS public.freight_load_groups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_load public.freight_loads;
  v_row public.freight_load_groups;
BEGIN
  SELECT * INTO v_load FROM public.freight_loads WHERE id = p_load_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'load_not_found';
  END IF;
  IF v_load.poster_account_id IS DISTINCT FROM v_uid AND v_load.created_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_poster';
  END IF;
  IF NOT public.freight_is_group_member(p_group_id) THEN
    RAISE EXCEPTION 'not_member';
  END IF;
  INSERT INTO public.freight_load_groups (load_id, group_id, shared_by)
  VALUES (p_load_id, p_group_id, v_uid)
  ON CONFLICT (load_id, group_id) DO UPDATE SET shared_by = EXCLUDED.shared_by
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.freight_acct_unshare_load(p_load_id uuid, p_group_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_load public.freight_loads;
BEGIN
  SELECT * INTO v_load FROM public.freight_loads WHERE id = p_load_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'load_not_found';
  END IF;
  IF v_load.poster_account_id IS DISTINCT FROM v_uid AND v_load.created_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_poster';
  END IF;
  DELETE FROM public.freight_load_groups WHERE load_id = p_load_id AND group_id = p_group_id;
END;
$$;

-- ----- Chốt chuyến theo tài khoản -----

CREATE OR REPLACE FUNCTION public.freight_acct_assign_booking(
  p_load_id uuid, p_carrier_account_id uuid, p_price_agreed numeric
)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_load public.freight_loads;
  v_booking public.freight_bookings;
BEGIN
  SELECT * INTO v_load FROM public.freight_loads WHERE id = p_load_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'load_not_found';
  END IF;
  IF v_load.poster_account_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_poster';
  END IF;
  IF v_load.status <> 'POSTED' THEN
    RAISE EXCEPTION 'load_not_open';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.freight_account_profiles ap WHERE ap.account_id = p_carrier_account_id
  ) THEN
    RAISE EXCEPTION 'carrier_not_found';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.freight_account_profiles ap
    WHERE ap.account_id = p_carrier_account_id AND ap.is_carrier
  ) THEN
    RAISE EXCEPTION 'not_carrier';
  END IF;
  -- Tự chỉ định CHÍNH MÌNH được phép (tự vận chuyển bằng đội xe riêng):
  -- không có guard carrier <> poster ở đây.
  IF v_load.visibility = 'DIRECT' AND v_load.directed_account_id IS DISTINCT FROM p_carrier_account_id THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_load.visibility = 'NETWORK'
     AND v_load.directed_account_id IS DISTINCT FROM p_carrier_account_id
     AND p_carrier_account_id IS DISTINCT FROM v_uid
     AND NOT public.freight_acct_is_linked(v_uid, p_carrier_account_id)
     AND NOT public.freight_acct_shares_group(v_uid, p_carrier_account_id) THEN
    RAISE EXCEPTION 'not_linked';
  END IF;
  BEGIN
    INSERT INTO public.freight_bookings
      (code, load_id, order_id, shipper_group_id, carrier_group_id,
       shipper_account_id, carrier_account_id, price_agreed, status)
    VALUES
      ('CH-' || lpad(nextval('public.freight_booking_code_seq')::text, 6, '0'),
       v_load.id, v_load.order_id, v_load.group_id, NULL,
       v_uid, p_carrier_account_id,
       COALESCE(p_price_agreed, v_load.asking_price), 'PENDING_CONFIRM')
    RETURNING * INTO v_booking;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'already_booked';
  END;
  UPDATE public.freight_loads SET status = 'ASSIGNED' WHERE id = v_load.id;
  PERFORM public.freight_add_event(v_booking.id, 'ASSIGNED', 'SHIPPER', NULL, 'PENDING_CONFIRM', NULL, NULL, NULL);
  RETURN v_booking;
END;
$$;

CREATE OR REPLACE FUNCTION public.freight_acct_respond_booking(
  p_booking_id uuid, p_accept boolean, p_note text
)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_row public.freight_bookings;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  IF v_b.carrier_account_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF v_b.status <> 'PENDING_CONFIRM' THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  IF p_accept THEN
    UPDATE public.freight_bookings SET status = 'BOOKED' WHERE id = v_b.id
    RETURNING * INTO v_row;
    UPDATE public.freight_loads SET status = 'BOOKED' WHERE id = v_b.load_id AND status = 'ASSIGNED';
    PERFORM public.freight_add_event(v_b.id, 'BOOKED', 'CARRIER', 'PENDING_CONFIRM', 'BOOKED', p_note, NULL, NULL);
    PERFORM public.freight_sync_order(v_b.order_id, v_b.code, 'BOOKED');
  ELSE
    UPDATE public.freight_bookings SET status = 'DECLINED' WHERE id = v_b.id
    RETURNING * INTO v_row;
    UPDATE public.freight_loads SET status = 'POSTED' WHERE id = v_b.load_id AND status = 'ASSIGNED';
    PERFORM public.freight_add_event(v_b.id, 'DECLINED', 'CARRIER', 'PENDING_CONFIRM', 'DECLINED', p_note, NULL, NULL);
  END IF;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.freight_acct_assign_vehicle_driver(
  p_booking_id uuid, p_my_vehicle_id uuid, p_my_driver_id uuid
)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_row public.freight_bookings;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  IF v_b.carrier_account_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF v_b.status NOT IN ('BOOKED', 'ARRIVED_PICKUP') THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  IF p_my_vehicle_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_vehicles v
    WHERE v.id = p_my_vehicle_id AND v.account_id = v_b.carrier_account_id
  ) THEN
    RAISE EXCEPTION 'vehicle_not_found';
  END IF;
  IF p_my_driver_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_drivers d
    WHERE d.id = p_my_driver_id AND d.account_id = v_b.carrier_account_id
  ) THEN
    RAISE EXCEPTION 'driver_not_found';
  END IF;
  -- LƯU Ý BẢN A (cố ý, không phải thiếu sót): RPC này KHÔNG kiểm tra
  -- inspection_expires_at / insurance_expires_at của xe và
  -- license_expires_at của tài xế. Hạn giấy tờ là thông tin tự khai chỉ
  -- để hiển thị cho đối tác tự đánh giá; tính hợp lệ là cam kết của
  -- chính nhà xe. Cơ chế chặn theo hạn giấy tờ là khoản nợ NT-02 (Bản B).
  UPDATE public.freight_bookings
  SET my_vehicle_id = COALESCE(p_my_vehicle_id, my_vehicle_id),
      my_driver_id = COALESCE(p_my_driver_id, my_driver_id)
  WHERE id = v_b.id
  RETURNING * INTO v_row;
  PERFORM public.freight_add_event(v_b.id, 'VEHICLE_DRIVER_ASSIGNED', 'CARRIER', v_b.status, v_b.status, NULL, NULL, NULL);
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.freight_acct_advance_booking(
  p_booking_id uuid, p_to_status text, p_note text, p_lat double precision, p_lng double precision
)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_row public.freight_bookings;
  v_side text;
BEGIN
  -- T3 (Phần 9): hoàn thành chuyến PHẢI qua cổng riêng
  -- freight_acct_complete_booking (guard: POD đã CONFIRMED nếu chuyến
  -- đã dùng POD + ghi nhận cước không ở trạng thái tranh chấp). Hàm đó
  -- định nghĩa ở Phần 9 — plpgsql tra cứu hàm lúc chạy nên gọi xuôi
  -- được; uỷ thác tại đây để không còn đường vòng qua advance.
  IF p_to_status = 'COMPLETED' THEN
    RETURN public.freight_acct_complete_booking(p_booking_id, p_note);
  END IF;
  -- POD_CONFIRMED CHỈ đến được qua freight_acct_confirm_pod (Phần 9):
  -- advance thẳng sang POD_CONFIRMED chỉ đổi trạng thái booking mà
  -- KHÔNG xác nhận bản ghi pod_records (vẫn SUBMITTED), khiến chủ hàng
  -- tưởng đã xong nhưng complete_booking chặn bằng pod_not_confirmed.
  -- Chặn tại đây (kể cả từ DELIVERED hay DISPUTED) để mọi đường gọi đều
  -- nhận một mã lỗi nhất quán, hướng về panel POD.
  IF p_to_status = 'POD_CONFIRMED' THEN
    RAISE EXCEPTION 'pod_confirm_via_panel';
  END IF;
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF p_to_status = 'CANCELLED' AND COALESCE(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  IF NOT public.freight_booking_transition_allowed(v_b.status, p_to_status, v_side) THEN
    -- Tự vận chuyển (shipper = carrier = người gọi): phân phía theo
    -- chuyển đổi — thử phía CARRIER/DRIVER khi phía SHIPPER không được.
    IF v_b.shipper_account_id = v_uid AND v_b.carrier_account_id = v_uid
       AND public.freight_booking_transition_allowed(v_b.status, p_to_status, 'CARRIER') THEN
      v_side := 'CARRIER';
    ELSIF v_b.shipper_account_id = v_uid AND v_b.carrier_account_id = v_uid
       AND public.freight_booking_transition_allowed(v_b.status, p_to_status, 'DRIVER') THEN
      v_side := 'DRIVER';
    ELSE
      RAISE EXCEPTION 'invalid_transition';
    END IF;
  END IF;
  UPDATE public.freight_bookings
  SET status = p_to_status,
      pickup_at_actual = CASE WHEN p_to_status = 'PICKED_UP' THEN now() ELSE pickup_at_actual END,
      delivered_at_actual = CASE WHEN p_to_status = 'DELIVERED' THEN now() ELSE delivered_at_actual END,
      cancel_reason = CASE WHEN p_to_status = 'CANCELLED' THEN p_note ELSE cancel_reason END,
      cancelled_by_side = CASE WHEN p_to_status = 'CANCELLED' THEN v_side ELSE cancelled_by_side END
  WHERE id = v_b.id
  RETURNING * INTO v_row;
  IF p_to_status = 'CANCELLED' THEN
    UPDATE public.freight_loads SET status = 'POSTED'
    WHERE id = v_b.load_id AND status IN ('ASSIGNED', 'BOOKED');
  END IF;
  IF p_to_status = 'COMPLETED'
     AND v_b.shipper_account_id IS NOT NULL AND v_b.carrier_account_id IS NOT NULL
     AND v_b.shipper_account_id <> v_b.carrier_account_id THEN
    -- Hai phía đã hoàn thành một chuyến cùng nhau -> tự kết nối
    -- PAST_DEAL (ACCEPTED). Lỗi ở đây không chặn việc hoàn thành chuyến.
    BEGIN
      INSERT INTO public.freight_account_links
        (requester_account_id, addressee_account_id, source, status, created_by)
      VALUES
        (v_b.shipper_account_id, v_b.carrier_account_id, 'PAST_DEAL', 'ACCEPTED', NULL)
      ON CONFLICT (LEAST(requester_account_id, addressee_account_id),
                   GREATEST(requester_account_id, addressee_account_id))
      DO UPDATE SET status = 'ACCEPTED';
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'Khong tu tao duoc ket noi PAST_DEAL cho chuyen %: %', v_b.code, SQLERRM;
    END;
  END IF;
  PERFORM public.freight_add_event(v_b.id, p_to_status, v_side, v_b.status, p_to_status, p_note, p_lat, p_lng);
  PERFORM public.freight_sync_order(v_b.order_id, v_b.code, p_to_status);
  RETURN v_row;
END;
$$;

/** Huỷ chuyến (bắt buộc lý do) — vỏ mỏng trên advance theo tài khoản. */
CREATE OR REPLACE FUNCTION public.freight_acct_cancel_booking(p_booking_id uuid, p_reason text)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  RETURN public.freight_acct_advance_booking(p_booking_id, 'CANCELLED', p_reason, NULL, NULL);
END;
$$;

-- ----- Kết nối giữa hai tài khoản -----

CREATE OR REPLACE FUNCTION public.freight_acct_invite_link(p_other_account_id uuid)
RETURNS public.freight_account_links
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_row public.freight_account_links;
BEGIN
  IF p_other_account_id = v_uid THEN
    RAISE EXCEPTION 'cannot_link_self';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.freight_account_profiles ap WHERE ap.account_id = p_other_account_id
  ) THEN
    RAISE EXCEPTION 'account_not_found';
  END IF;
  SELECT * INTO v_row FROM public.freight_account_links lk
  WHERE (LEAST(lk.requester_account_id, lk.addressee_account_id),
         GREATEST(lk.requester_account_id, lk.addressee_account_id))
      = (LEAST(v_uid, p_other_account_id), GREATEST(v_uid, p_other_account_id));
  IF FOUND THEN
    IF v_row.status = 'ACCEPTED' THEN
      RAISE EXCEPTION 'already_linked';
    END IF;
    IF v_row.status = 'PENDING' THEN
      -- Đã có lời mời đang chờ (một trong hai chiều) — trả lại để UI xử lý.
      RETURN v_row;
    END IF;
    -- ENDED -> mời lại bằng cách cập nhật dòng cũ.
    UPDATE public.freight_account_links
    SET requester_account_id = v_uid, addressee_account_id = p_other_account_id,
        source = 'MANUAL', status = 'PENDING', created_by = v_uid
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;
  INSERT INTO public.freight_account_links
    (requester_account_id, addressee_account_id, source, status, created_by)
  VALUES (v_uid, p_other_account_id, 'MANUAL', 'PENDING', v_uid)
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.freight_acct_respond_link(p_link_id uuid, p_accept boolean)
RETURNS public.freight_account_links
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_row public.freight_account_links;
BEGIN
  SELECT * INTO v_row FROM public.freight_account_links WHERE id = p_link_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'link_not_found';
  END IF;
  IF v_row.requester_account_id <> v_uid AND v_row.addressee_account_id <> v_uid THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF p_accept THEN
    -- Chấp nhận chỉ phía NHẬN lời mời, khi đang PENDING.
    IF v_row.status <> 'PENDING' OR v_row.addressee_account_id <> v_uid THEN
      RAISE EXCEPTION 'invalid_transition';
    END IF;
    UPDATE public.freight_account_links SET status = 'ACCEPTED' WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;
  IF v_row.status = 'PENDING' THEN
    -- Từ chối lời mời (phía nhận) hoặc rút lời mời (phía gửi): XOÁ dòng
    -- cho danh sách sạch.
    DELETE FROM public.freight_account_links WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;
  IF v_row.status = 'ACCEPTED' THEN
    -- Kết thúc một kết nối đang có hiệu lực: một trong hai phía đều được.
    UPDATE public.freight_account_links SET status = 'ENDED' WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;
  RAISE EXCEPTION 'invalid_transition';
END;
$$;

GRANT EXECUTE ON FUNCTION public.freight_acct_upsert_profile(text, text, text, text, text, text, text, boolean, boolean, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_create_load(uuid, uuid, text, text, numeric, int, numeric, text, uuid, text, text, text, text, text, text, timestamptz, timestamptz, timestamptz, text, uuid, numeric, timestamptz, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_cancel_load(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_share_load_to_group(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_unshare_load(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_assign_booking(uuid, uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_respond_booking(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_assign_vehicle_driver(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_advance_booking(uuid, text, text, double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_cancel_booking(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_invite_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_respond_link(uuid, boolean) TO authenticated;

-- ---------------------------------------------------------------------
-- 8. T2 — CHÀO GIÁ (R2)
-- Thiết kế: thiet-ke-lai-tai-khoan-va-t2-chao-gia.md Phần 3.
--   * Bid là ĐỀ NGHỊ chủ động của nhà xe (giá + xe/tài xế dự kiến + giờ
--     lấy + hạn hiệu lực). Sửa giá = cập nhật chính bid đó + ghi
--     freight_bid_history. Một (tải, tài khoản) tối đa MỘT bid PENDING.
--   * freight_acct_accept_bid NGUYÊN TỬ: RPC không quyết định chọn ai —
--     quyết định là của chủ tải; RPC chỉ bảo đảm toàn vẹn dữ liệu trong
--     khoảnh khắc chốt (một tải tối đa một booking sống, giá chốt đóng
--     băng = giá bid, bid hết hạn/rút không chốt được). Booking thắng
--     bid vào thẳng BOOKED (không qua PENDING_CONFIRM) vì hai phía đã
--     xác nhận lẫn nhau qua chào/chấp nhận.
--   * Hết hạn theo cơ chế LƯỜI: các RPC liên quan tự đóng bid quá hạn
--     khi chạm vào; freight_acct_expire_stale() để client gọi cơ hội
--     (không phụ thuộc pg_cron).
--   * Xe/tài xế dự kiến trong bid cũng KHÔNG kiểm tra hạn giấy tờ
--     (NT-02, nhất quán toàn hệ).
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.freight_bids (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id             uuid NOT NULL REFERENCES public.freight_loads (id) ON DELETE CASCADE,
  -- Tài khoản nhà xe chào giá (tên theo thiết kế Phần 3.1).
  carrier_account_id  uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  bid_price           numeric NOT NULL CHECK (bid_price > 0),
  currency            text NOT NULL DEFAULT 'VND',
  proposed_vehicle_id uuid REFERENCES public.freight_my_vehicles (id) ON DELETE SET NULL,
  proposed_driver_id  uuid REFERENCES public.freight_my_drivers (id) ON DELETE SET NULL,
  eta_pickup_at       timestamptz,
  note                text,
  status              text NOT NULL DEFAULT 'PENDING'
                      CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'EXPIRED')),
  -- 'lost' (thua bid thắng) | 'load_cancelled' | 'expired' | lý do chủ tải từ chối.
  closed_reason       text,
  expires_at          timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_bids_load ON public.freight_bids (load_id, status);
CREATE INDEX IF NOT EXISTS idx_freight_bids_carrier ON public.freight_bids (carrier_account_id, status);
-- Một tài khoản chỉ có TỐI ĐA MỘT bid đang hiệu lực cho một tải.
CREATE UNIQUE INDEX IF NOT EXISTS uq_freight_bids_live_per_load_carrier
  ON public.freight_bids (load_id, carrier_account_id) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS public.freight_bid_history (
  id          bigserial PRIMARY KEY,
  bid_id      uuid NOT NULL REFERENCES public.freight_bids (id) ON DELETE CASCADE,
  old_price   numeric,
  new_price   numeric,
  old_eta_pickup_at timestamptz,
  new_eta_pickup_at timestamptz,
  changed_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_bid_history_bid ON public.freight_bid_history (bid_id, id);

-- Booking thắng bid ghi lại bid nguồn — giá chốt đã đóng băng ở
-- price_agreed = bid_price tại thời điểm accept.
ALTER TABLE public.freight_bookings
  ADD COLUMN IF NOT EXISTS bid_id uuid REFERENCES public.freight_bids (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_freight_bookings_bid ON public.freight_bookings (bid_id);

DROP TRIGGER IF EXISTS trg_freight_bids_touch ON public.freight_bids;
CREATE TRIGGER trg_freight_bids_touch BEFORE UPDATE ON public.freight_bids
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();

-- ----- Helper T2 -----

/**
 * Tài khoản p_uid có THẤY ĐƯỢC tải p_load_id không — cùng quy tắc với
 * view freight_loads_discover (Phần 1.5): của mình / PUBLIC / DIRECT
 * được chỉ định / NETWORK đã kết nối hoặc cùng group / được chia sẻ
 * vào group mình là thành viên.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_load_visible_to(p_load_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_loads l
    WHERE l.id = p_load_id AND (
      l.poster_account_id = p_uid
      OR l.visibility = 'PUBLIC'
      OR (l.visibility = 'DIRECT' AND l.directed_account_id = p_uid)
      OR (l.visibility = 'NETWORK' AND (
        public.freight_acct_is_linked(l.poster_account_id, p_uid)
        OR public.freight_acct_shares_group(l.poster_account_id, p_uid)))
      OR EXISTS (
        SELECT 1 FROM public.freight_load_groups lg
        JOIN public.group_members gm ON gm.group_id = lg.group_id
        WHERE lg.load_id = l.id AND gm.user_id = p_uid
      )
    )
  );
$$;

/**
 * auth.uid() có quyền ĐỌC bid này không: chính bên chào, chủ tải của
 * tải chứa bid, hoặc một phía của booking sinh ra từ bid. Dùng trong
 * RLS của freight_bids / freight_bid_history (SECURITY DEFINER để
 * tránh đệ quy RLS).
 */
CREATE OR REPLACE FUNCTION public.freight_acct_can_see_bid(p_bid_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_bids b
    WHERE b.id = p_bid_id AND (
      b.carrier_account_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.freight_loads l
        WHERE l.id = b.load_id AND l.poster_account_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.freight_bookings bk
        WHERE bk.bid_id = b.id
          AND (bk.shipper_account_id = auth.uid() OR bk.carrier_account_id = auth.uid())
      )
    )
  );
$$;

/** Đóng (EXPIRED) các bid PENDING đã quá hạn của MỘT tải. Trả số dòng. */
CREATE OR REPLACE FUNCTION public.freight_acct_expire_bids(p_load_id uuid)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n int;
BEGIN
  UPDATE public.freight_bids
  SET status = 'EXPIRED', closed_reason = 'expired'
  WHERE load_id = p_load_id AND status = 'PENDING' AND expires_at <= now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

/**
 * Quét hết hạn cơ hội (client gọi khi mở tab Tìm xe / Chuyến, lỗi được
 * bỏ qua phía client): đóng mọi bid PENDING quá hạn + tải POSTED quá
 * hạn đăng mà chưa có booking sống. Trả tổng số dòng đã đóng.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_expire_stale()
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bids int;
  v_loads int;
BEGIN
  PERFORM public.freight_require_uid();
  UPDATE public.freight_bids
  SET status = 'EXPIRED', closed_reason = 'expired'
  WHERE status = 'PENDING' AND expires_at <= now();
  GET DIAGNOSTICS v_bids = ROW_COUNT;
  UPDATE public.freight_loads
  SET status = 'EXPIRED'
  WHERE status = 'POSTED' AND expires_at IS NOT NULL AND expires_at <= now()
    AND NOT EXISTS (
      SELECT 1 FROM public.freight_bookings b
      WHERE b.load_id = freight_loads.id AND b.status NOT IN ('CANCELLED', 'DECLINED')
    );
  GET DIAGNOSTICS v_loads = ROW_COUNT;
  RETURN v_bids + v_loads;
END;
$$;

-- ----- RLS T2: bid/history CHỈ ĐỌC qua RLS; mọi thao tác ghi qua RPC -----

ALTER TABLE public.freight_bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_bid_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freight_bids_select ON public.freight_bids;
CREATE POLICY freight_bids_select ON public.freight_bids
  FOR SELECT TO authenticated USING (public.freight_acct_can_see_bid(id));
DROP POLICY IF EXISTS freight_bid_history_select ON public.freight_bid_history;
CREATE POLICY freight_bid_history_select ON public.freight_bid_history
  FOR SELECT TO authenticated USING (public.freight_acct_can_see_bid(bid_id));

-- Chủ tải đọc được xe/tài xế ĐƯỢC ĐỀ XUẤT trong bid cho tải của mình
-- (hiển thị biển số/loại xe trong bảng chào giá trước khi chốt).
-- Helper đặt TẠI ĐÂY (sau khi freight_bids đã tồn tại) vì hàm LANGUAGE
-- sql kiểm tra bảng tham chiếu ngay khi CREATE — xem ghi chú Phần 5.

/** Xe này có được ĐỀ XUẤT trong bid cho một tải của auth.uid() không. */
CREATE OR REPLACE FUNCTION public.freight_acct_vehicle_proposed_to_me(p_vehicle_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_bids b
    JOIN public.freight_loads l ON l.id = b.load_id
    WHERE b.proposed_vehicle_id = p_vehicle_id AND l.poster_account_id = auth.uid()
  );
$$;

/** Tài xế này có được ĐỀ XUẤT trong bid cho một tải của auth.uid() không. */
CREATE OR REPLACE FUNCTION public.freight_acct_driver_proposed_to_me(p_driver_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_bids b
    JOIN public.freight_loads l ON l.id = b.load_id
    WHERE b.proposed_driver_id = p_driver_id AND l.poster_account_id = auth.uid()
  );
$$;

GRANT EXECUTE ON FUNCTION public.freight_acct_vehicle_proposed_to_me(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_driver_proposed_to_me(uuid) TO authenticated;

DROP POLICY IF EXISTS freight_my_vehicles_select_bid ON public.freight_my_vehicles;
CREATE POLICY freight_my_vehicles_select_bid ON public.freight_my_vehicles
  FOR SELECT TO authenticated USING (
    public.freight_acct_vehicle_proposed_to_me(freight_my_vehicles.id)
  );
DROP POLICY IF EXISTS freight_my_drivers_select_bid ON public.freight_my_drivers;
CREATE POLICY freight_my_drivers_select_bid ON public.freight_my_drivers
  FOR SELECT TO authenticated USING (
    public.freight_acct_driver_proposed_to_me(freight_my_drivers.id)
  );

GRANT SELECT ON public.freight_bids, public.freight_bid_history TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_load_visible_to(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_can_see_bid(uuid) TO authenticated;

-- ----- RPC chào giá -----

/**
 * Đặt chào giá cho một tải. Điều kiện (thiết kế 3.2): tải còn POSTED +
 * chưa có booking sống + chưa hết hạn đăng (load_not_open); tải bật
 * chào giá (bidding_closed); người gọi THẤY ĐƯỢC tải (not_visible);
 * người gọi có vai trò vận tải (not_carrier) và KHÔNG phải chủ tải
 * (own_load — tự vận chuyển đi đường chỉ định, không qua bid).
 * Nếu đã có bid PENDING của chính mình cho tải này: CẬP NHẬT bid đó
 * (giá/ghi chú/hạn/xe/tài xế dự kiến) + ghi history khi giá/ETA đổi —
 * không tạo bid mới (giữ bất biến 1 bid hiệu lực/tài khoản/tải).
 * Hạn hiệu lực mặc định nếu không khai: LEAST(now()+72h, hạn đăng tải).
 */
CREATE OR REPLACE FUNCTION public.freight_acct_place_bid(
  p_load_id uuid, p_bid_price numeric, p_proposed_vehicle_id uuid, p_proposed_driver_id uuid,
  p_eta_pickup_at timestamptz, p_note text, p_expires_at timestamptz
)
RETURNS public.freight_bids
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_load public.freight_loads;
  v_bid public.freight_bids;
  v_expires timestamptz;
BEGIN
  SELECT * INTO v_load FROM public.freight_loads WHERE id = p_load_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'load_not_found';
  END IF;
  IF v_load.poster_account_id = v_uid THEN
    RAISE EXCEPTION 'own_load';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.freight_account_profiles ap
    WHERE ap.account_id = v_uid AND ap.is_carrier
  ) THEN
    RAISE EXCEPTION 'not_carrier';
  END IF;
  -- Hết hạn lười cho tải này trước khi xét điều kiện mở.
  PERFORM public.freight_acct_expire_bids(v_load.id);
  IF v_load.status = 'POSTED' AND v_load.expires_at IS NOT NULL AND v_load.expires_at <= now() THEN
    UPDATE public.freight_loads SET status = 'EXPIRED' WHERE id = v_load.id;
    v_load.status := 'EXPIRED';
  END IF;
  IF v_load.status <> 'POSTED' THEN
    RAISE EXCEPTION 'load_not_open';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.freight_bookings b
    WHERE b.load_id = v_load.id AND b.status NOT IN ('CANCELLED', 'DECLINED')
  ) THEN
    RAISE EXCEPTION 'load_not_open';
  END IF;
  IF NOT v_load.open_for_bids THEN
    RAISE EXCEPTION 'bidding_closed';
  END IF;
  IF NOT public.freight_acct_load_visible_to(v_load.id, v_uid) THEN
    RAISE EXCEPTION 'not_visible';
  END IF;
  IF p_bid_price IS NULL OR p_bid_price <= 0 THEN
    RAISE EXCEPTION 'invalid_price';
  END IF;
  IF p_proposed_vehicle_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_vehicles v
    WHERE v.id = p_proposed_vehicle_id AND v.account_id = v_uid
  ) THEN
    RAISE EXCEPTION 'vehicle_not_found';
  END IF;
  IF p_proposed_driver_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_drivers d
    WHERE d.id = p_proposed_driver_id AND d.account_id = v_uid
  ) THEN
    RAISE EXCEPTION 'driver_not_found';
  END IF;
  -- Hạn hiệu lực là hạn của một ĐỀ NGHỊ do chính người chào tự đặt:
  -- chặn giá trị đã ở quá khứ là toàn vẹn dữ liệu, không phải kiểm
  -- soát giấy tờ bên thứ ba.
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'invalid_expiry';
  END IF;
  v_expires := COALESCE(
    p_expires_at,
    LEAST(now() + interval '72 hours', COALESCE(v_load.expires_at, now() + interval '72 hours'))
  );

  SELECT * INTO v_bid FROM public.freight_bids
  WHERE load_id = v_load.id AND carrier_account_id = v_uid AND status = 'PENDING';
  IF FOUND THEN
    IF v_bid.bid_price <> p_bid_price OR v_bid.eta_pickup_at IS DISTINCT FROM p_eta_pickup_at THEN
      INSERT INTO public.freight_bid_history
        (bid_id, old_price, new_price, old_eta_pickup_at, new_eta_pickup_at, changed_by)
      VALUES
        (v_bid.id, v_bid.bid_price, p_bid_price, v_bid.eta_pickup_at, p_eta_pickup_at, v_uid);
    END IF;
    UPDATE public.freight_bids
    SET bid_price = p_bid_price,
        proposed_vehicle_id = p_proposed_vehicle_id,
        proposed_driver_id = p_proposed_driver_id,
        eta_pickup_at = p_eta_pickup_at,
        note = p_note,
        expires_at = v_expires
    WHERE id = v_bid.id
    RETURNING * INTO v_bid;
    RETURN v_bid;
  END IF;

  INSERT INTO public.freight_bids
    (load_id, carrier_account_id, bid_price, proposed_vehicle_id, proposed_driver_id,
     eta_pickup_at, note, expires_at)
  VALUES
    (v_load.id, v_uid, p_bid_price, p_proposed_vehicle_id, p_proposed_driver_id,
     p_eta_pickup_at, p_note, v_expires)
  RETURNING * INTO v_bid;
  RETURN v_bid;
END;
$$;

/**
 * Sửa bid của chính mình (chỉ khi PENDING và chưa hết hạn). Ghi
 * freight_bid_history nếu giá hoặc ETA thay đổi rồi mới cập nhật.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_update_bid(
  p_bid_id uuid, p_bid_price numeric, p_proposed_vehicle_id uuid, p_proposed_driver_id uuid,
  p_eta_pickup_at timestamptz, p_note text, p_expires_at timestamptz
)
RETURNS public.freight_bids
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_bid public.freight_bids;
  v_load public.freight_loads;
BEGIN
  SELECT * INTO v_bid FROM public.freight_bids WHERE id = p_bid_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bid_not_found';
  END IF;
  IF v_bid.carrier_account_id <> v_uid THEN
    RAISE EXCEPTION 'not_bid_owner';
  END IF;
  IF v_bid.status <> 'PENDING' THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  IF v_bid.expires_at <= now() THEN
    UPDATE public.freight_bids SET status = 'EXPIRED', closed_reason = 'expired' WHERE id = v_bid.id;
    RAISE EXCEPTION 'bid_expired';
  END IF;
  SELECT * INTO v_load FROM public.freight_loads WHERE id = v_bid.load_id;
  IF v_load.status <> 'POSTED' THEN
    RAISE EXCEPTION 'load_not_open';
  END IF;
  IF p_bid_price IS NULL OR p_bid_price <= 0 THEN
    RAISE EXCEPTION 'invalid_price';
  END IF;
  IF p_proposed_vehicle_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_vehicles v
    WHERE v.id = p_proposed_vehicle_id AND v.account_id = v_uid
  ) THEN
    RAISE EXCEPTION 'vehicle_not_found';
  END IF;
  IF p_proposed_driver_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_drivers d
    WHERE d.id = p_proposed_driver_id AND d.account_id = v_uid
  ) THEN
    RAISE EXCEPTION 'driver_not_found';
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'invalid_expiry';
  END IF;
  IF v_bid.bid_price <> p_bid_price OR v_bid.eta_pickup_at IS DISTINCT FROM p_eta_pickup_at THEN
    INSERT INTO public.freight_bid_history
      (bid_id, old_price, new_price, old_eta_pickup_at, new_eta_pickup_at, changed_by)
    VALUES
      (v_bid.id, v_bid.bid_price, p_bid_price, v_bid.eta_pickup_at, p_eta_pickup_at, v_uid);
  END IF;
  UPDATE public.freight_bids
  SET bid_price = p_bid_price,
      proposed_vehicle_id = p_proposed_vehicle_id,
      proposed_driver_id = p_proposed_driver_id,
      eta_pickup_at = p_eta_pickup_at,
      note = p_note,
      expires_at = COALESCE(p_expires_at, v_bid.expires_at)
  WHERE id = v_bid.id
  RETURNING * INTO v_bid;
  RETURN v_bid;
END;
$$;

/** Rút chào giá của chính mình (PENDING -> WITHDRAWN, không cần lý do). */
CREATE OR REPLACE FUNCTION public.freight_acct_withdraw_bid(p_bid_id uuid)
RETURNS public.freight_bids
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_bid public.freight_bids;
BEGIN
  SELECT * INTO v_bid FROM public.freight_bids WHERE id = p_bid_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bid_not_found';
  END IF;
  IF v_bid.carrier_account_id <> v_uid THEN
    RAISE EXCEPTION 'not_bid_owner';
  END IF;
  IF v_bid.status <> 'PENDING' THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  IF v_bid.expires_at <= now() THEN
    UPDATE public.freight_bids SET status = 'EXPIRED', closed_reason = 'expired' WHERE id = v_bid.id;
    RAISE EXCEPTION 'bid_expired';
  END IF;
  UPDATE public.freight_bids SET status = 'WITHDRAWN' WHERE id = v_bid.id
  RETURNING * INTO v_bid;
  RETURN v_bid;
END;
$$;

/** Chủ tải từ chối MỘT bid (PENDING -> REJECTED, lý do tuỳ chọn). */
CREATE OR REPLACE FUNCTION public.freight_acct_reject_bid(p_bid_id uuid, p_reason text)
RETURNS public.freight_bids
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_bid public.freight_bids;
  v_load public.freight_loads;
BEGIN
  SELECT * INTO v_bid FROM public.freight_bids WHERE id = p_bid_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bid_not_found';
  END IF;
  SELECT * INTO v_load FROM public.freight_loads WHERE id = v_bid.load_id;
  IF v_load.poster_account_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_poster';
  END IF;
  IF v_bid.status <> 'PENDING' THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  IF v_bid.expires_at <= now() THEN
    UPDATE public.freight_bids SET status = 'EXPIRED', closed_reason = 'expired' WHERE id = v_bid.id;
    RAISE EXCEPTION 'bid_expired';
  END IF;
  UPDATE public.freight_bids
  SET status = 'REJECTED',
      closed_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'rejected_by_shipper')
  WHERE id = v_bid.id
  RETURNING * INTO v_bid;
  RETURN v_bid;
END;
$$;

/**
 * Chấp nhận MỘT bid — NGUYÊN TỬ trong một transaction (thiết kế 3.3.1):
 * khoá bid + khoá tải, kiểm tra còn chốt được, tạo booking BOOKED với
 * giá đóng băng = giá bid và xe/tài xế dự kiến đã gán sẵn, bid thắng ->
 * ACCEPTED, các bid PENDING còn lại -> REJECTED (closed_reason='lost'),
 * tải -> BOOKED, ghi sự kiện, đồng bộ đơn cũ (lỗi đồng bộ không chặn).
 * accept_bid KHÔNG tạo liên kết PAST_DEAL — việc đó chỉ ở một chỗ duy
 * nhất: khi chuyến sang COMPLETED trong freight_acct_advance_booking.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_accept_bid(p_bid_id uuid)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_bid public.freight_bids;
  v_load public.freight_loads;
  v_booking public.freight_bookings;
BEGIN
  -- 1. Khoá dòng bid.
  SELECT * INTO v_bid FROM public.freight_bids WHERE id = p_bid_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'bid_not_found';
  END IF;
  -- 2. Khoá dòng tải; chỉ chủ tải mới chốt được bid cho tải của mình.
  SELECT * INTO v_load FROM public.freight_loads WHERE id = v_bid.load_id FOR UPDATE;
  IF v_load.poster_account_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  -- Hết hạn lười: đóng các bid quá hạn của tải (kể cả bid đang xét) rồi
  -- đọc lại trạng thái bid trước khi kiểm tra.
  PERFORM public.freight_acct_expire_bids(v_load.id);
  SELECT * INTO v_bid FROM public.freight_bids WHERE id = p_bid_id;
  -- 3. Kiểm tra còn chốt được không.
  IF v_bid.status = 'EXPIRED' THEN
    RAISE EXCEPTION 'bid_expired';
  END IF;
  IF v_bid.status <> 'PENDING' THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  IF v_load.status <> 'POSTED' THEN
    RAISE EXCEPTION 'load_not_open';
  END IF;
  -- 4. Tạo booking ở trạng thái BOOKED ngay, giá đóng băng theo bid.
  BEGIN
    INSERT INTO public.freight_bookings
      (code, load_id, order_id, shipper_group_id, carrier_group_id,
       shipper_account_id, carrier_account_id, bid_id, price_agreed,
       my_vehicle_id, my_driver_id, status)
    VALUES
      ('CH-' || lpad(nextval('public.freight_booking_code_seq')::text, 6, '0'),
       v_load.id, v_load.order_id, v_load.group_id, NULL,
       v_load.poster_account_id, v_bid.carrier_account_id, v_bid.id, v_bid.bid_price,
       v_bid.proposed_vehicle_id, v_bid.proposed_driver_id, 'BOOKED')
    RETURNING * INTO v_booking;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'already_booked';
  END;
  -- 5-7. Đóng bid thắng / bid thua / tải.
  UPDATE public.freight_bids SET status = 'ACCEPTED' WHERE id = v_bid.id;
  UPDATE public.freight_bids
  SET status = 'REJECTED', closed_reason = 'lost'
  WHERE load_id = v_load.id AND status = 'PENDING' AND id <> v_bid.id;
  UPDATE public.freight_loads SET status = 'BOOKED' WHERE id = v_load.id;
  -- 8-9. Sự kiện chuyến + đồng bộ ánh xạ sang đơn cũ (phụ trợ).
  PERFORM public.freight_add_event(
    v_booking.id, 'BOOKED', 'SHIPPER', NULL, 'BOOKED',
    'Chốt qua chào giá ' || v_bid.bid_price::text || ' ' || v_bid.currency, NULL, NULL
  );
  PERFORM public.freight_sync_order(v_load.order_id, v_booking.code, 'BOOKED');
  RETURN v_booking;
END;
$$;

GRANT EXECUTE ON FUNCTION public.freight_acct_place_bid(uuid, numeric, uuid, uuid, timestamptz, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_update_bid(uuid, numeric, uuid, uuid, timestamptz, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_withdraw_bid(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_reject_bid(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_accept_bid(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_expire_stale() TO authenticated;

-- ---------------------------------------------------------------------
-- 9. T3 — POD + LINK TRACKING CÔNG KHAI + GHI NHẬN CƯỚC
-- Thiết kế: thiet-ke-lop-trung-gian-giao-tiep-v1.md mục 2.5 + T3.
-- Triết lý Bản A giữ nguyên: hệ thống CHỈ GHI NHẬN — POD do nhà xe nộp,
-- chủ hàng tự xác nhận/phản hồi; cước do hai phía tự đề xuất/xác nhận
-- lẫn nhau; không có bước sàn phê duyệt hay phân xử nào. Guard duy
-- nhất ở mốc COMPLETED là TOÀN VẸN DỮ LIỆU: chuyến ĐÃ dùng POD thì
-- POD phải ở trạng thái CONFIRMED mới hoàn thành được, và phần ghi
-- nhận cước đang bị gắn cờ tranh chấp thì chưa đóng chuyến được (hai
-- bên tự chốt lại). Chuyến CHƯA từng có POD giữ đường hoàn thành T1
-- (tương thích ngược với dữ liệu/luồng trước T3).
-- Thứ tự: phần này đứng SAU mọi bảng freight_* và helper
-- freight_acct_booking_visible (Phần 5) mà nó tham chiếu.
-- ---------------------------------------------------------------------

-- ----- 9.1 Bảng POD + ghi nhận cước; cột tracking trên booking -----

CREATE TABLE IF NOT EXISTS public.pod_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.freight_bookings (id) ON DELETE CASCADE,
  submitted_by uuid NOT NULL,
  receiver_name text NOT NULL,
  -- jsonb mảng đường dẫn trong bucket 'pod-documents', dạng
  -- '<booking_id>/<file>.jpg'; RPC bắt buộc >= 1 ảnh.
  photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  packages_delivered int,
  damage_note text,
  signature_path text,
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'CONFIRMED', 'REJECTED')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  responded_by uuid,
  responded_at timestamptz,
  response_note text
);
CREATE INDEX IF NOT EXISTS idx_pod_records_booking ON public.pod_records (booking_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS public.freight_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES public.freight_bookings (id) ON DELETE CASCADE,
  price_agreed numeric,
  -- Mảng khoản phụ phí: {label, amount, proposed_by, proposed_side,
  -- confirmed_by (null = chưa xác nhận), confirmed_at, created_at}.
  -- Chỉ khoản có confirmed_by mới tính vào final_amount.
  extra_fees jsonb NOT NULL DEFAULT '[]'::jsonb,
  final_amount numeric NOT NULL DEFAULT 0,
  payment_status text NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID_OUTSIDE', 'DISPUTED_BY_SIDE')),
  marked_paid_by uuid,
  marked_paid_at timestamptz,
  confirmed_by uuid,
  confirmed_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_freight_records_touch ON public.freight_records;
CREATE TRIGGER trg_freight_records_touch
  BEFORE UPDATE ON public.freight_records
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();

-- Link tracking công khai: token ngẫu nhiên 64 ký tự hex (2 uuid ghép),
-- không chứa bất kỳ thông tin nghiệp vụ nào; tái tạo token = link cũ
-- chết ngay. Hạn mặc định 30 ngày do RPC tạo link ấn định.
ALTER TABLE public.freight_bookings ADD COLUMN IF NOT EXISTS tracking_token text;
ALTER TABLE public.freight_bookings ADD COLUMN IF NOT EXISTS tracking_expires_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS uq_freight_bookings_tracking_token
  ON public.freight_bookings (tracking_token) WHERE tracking_token IS NOT NULL;

-- ----- 9.2 RLS: chỉ hai phía của booking đọc được; ghi chỉ qua RPC -----

ALTER TABLE public.pod_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pod_records_select ON public.pod_records;
CREATE POLICY pod_records_select ON public.pod_records
  FOR SELECT TO authenticated USING (public.freight_acct_booking_visible(booking_id));
DROP POLICY IF EXISTS freight_records_select ON public.freight_records;
CREATE POLICY freight_records_select ON public.freight_records
  FOR SELECT TO authenticated USING (public.freight_acct_booking_visible(booking_id));

GRANT SELECT ON public.pod_records, public.freight_records TO authenticated;

-- ----- 9.3 Bucket ảnh POD + policy storage -----
-- Bám pattern bucket 'chat-images' của phần đơn/chat: bucket riêng tư,
-- client tự nén ảnh rồi upload, đọc qua signed URL. Đường dẫn
-- '<booking_id>/<file>' — chỉ phía của booking đó mới upload/đọc/xoá.

INSERT INTO storage.buckets (id, name, public)
VALUES ('pod-documents', 'pod-documents', false)
ON CONFLICT (id) DO NOTHING;

/** Đường dẫn POD thuộc booking mà auth.uid() thấy được không (parse an toàn). */
CREATE OR REPLACE FUNCTION public.freight_acct_pod_path_visible(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking_id uuid;
BEGIN
  BEGIN
    v_booking_id := split_part(COALESCE(p_name, ''), '/', 1)::uuid;
  EXCEPTION WHEN OTHERS THEN
    RETURN false;
  END;
  RETURN public.freight_acct_booking_visible(v_booking_id);
END;
$$;

DROP POLICY IF EXISTS pod_documents_select ON storage.objects;
CREATE POLICY pod_documents_select ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'pod-documents' AND public.freight_acct_pod_path_visible(name));
DROP POLICY IF EXISTS pod_documents_insert ON storage.objects;
CREATE POLICY pod_documents_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'pod-documents' AND public.freight_acct_pod_path_visible(name));
DROP POLICY IF EXISTS pod_documents_delete ON storage.objects;
CREATE POLICY pod_documents_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'pod-documents' AND public.freight_acct_pod_path_visible(name));

-- ----- 9.4 Helper tính tiền + lấy/tạo ghi nhận cước -----

/** Tổng cuối = giá chốt + tổng phụ phí ĐÃ được phía còn lại xác nhận. */
CREATE OR REPLACE FUNCTION public.freight_record_final_amount(p_price numeric, p_fees jsonb)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(p_price, 0) + COALESCE((
    SELECT sum((e ->> 'amount')::numeric)
    FROM jsonb_array_elements(COALESCE(p_fees, '[]'::jsonb)) AS e
    WHERE e ->> 'confirmed_by' IS NOT NULL
  ), 0);
$$;

/**
 * Lấy ghi nhận cước của booking, chưa có thì tạo với price_agreed lấy
 * snapshot từ booking. Người gọi phải là một phía của booking.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_ensure_record(p_booking_id uuid)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_r public.freight_records;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  IF public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id) IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  SELECT * INTO v_r FROM public.freight_records WHERE booking_id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.freight_records (booking_id, price_agreed, final_amount)
    VALUES (p_booking_id, v_b.price_agreed, public.freight_record_final_amount(v_b.price_agreed, '[]'::jsonb))
    ON CONFLICT (booking_id) DO NOTHING
    RETURNING * INTO v_r;
    IF v_r.id IS NULL THEN
      SELECT * INTO v_r FROM public.freight_records WHERE booking_id = p_booking_id;
    END IF;
  END IF;
  RETURN v_r;
END;
$$;

-- ----- 9.5 RPC POD -----

/**
 * Nhà xe/tài xế nộp POD (tối thiểu 1 ảnh + tên người nhận):
 *   ARRIVED_DELIVERY -> DELIVERED (+ delivered_at_actual, đồng bộ đơn);
 *   DELIVERED khi chuyến chưa có POD nào -> giữ DELIVERED (nộp bổ sung);
 *   DISPUTED với POD gần nhất bị REJECTED -> DELIVERED (nộp lại).
 * Sự kiện POD_SUBMITTED. Ảnh phải đã upload lên bucket 'pod-documents'
 * ở đường dẫn '<booking_id>/...' trước khi gọi (client chịu trách
 * nhiệm upload; RPC chỉ ghi nhận đường dẫn).
 */
CREATE OR REPLACE FUNCTION public.freight_acct_submit_pod(
  p_booking_id uuid, p_receiver_name text, p_photos jsonb,
  p_packages_delivered int, p_damage_note text
)
RETURNS public.pod_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_latest public.pod_records;
  v_row public.pod_records;
  v_new_status text;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  -- Tự vận chuyển: người gọi là cả hai phía — nộp POD là việc phía nhà xe.
  IF v_side = 'SHIPPER' AND v_b.shipper_account_id = v_uid AND v_b.carrier_account_id = v_uid THEN
    v_side := 'CARRIER';
  END IF;
  IF v_side NOT IN ('CARRIER', 'DRIVER') THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF COALESCE(btrim(p_receiver_name), '') = '' THEN
    RAISE EXCEPTION 'receiver_required';
  END IF;
  IF p_photos IS NULL OR jsonb_typeof(p_photos) <> 'array' OR jsonb_array_length(p_photos) = 0 THEN
    RAISE EXCEPTION 'pod_photo_required';
  END IF;
  SELECT * INTO v_latest FROM public.pod_records
  WHERE booking_id = v_b.id ORDER BY submitted_at DESC LIMIT 1;
  IF v_b.status = 'ARRIVED_DELIVERY' THEN
    v_new_status := 'DELIVERED';
  ELSIF v_b.status = 'DELIVERED' AND v_latest.id IS NULL THEN
    v_new_status := 'DELIVERED';
  ELSIF v_b.status = 'DISPUTED' AND v_latest.status = 'REJECTED' THEN
    v_new_status := 'DELIVERED';
  ELSE
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  INSERT INTO public.pod_records
    (booking_id, submitted_by, receiver_name, photos, packages_delivered, damage_note, status)
  VALUES
    (v_b.id, v_uid, btrim(p_receiver_name), p_photos, p_packages_delivered, p_damage_note, 'SUBMITTED')
  RETURNING * INTO v_row;
  IF v_b.status <> v_new_status OR v_b.delivered_at_actual IS NULL THEN
    UPDATE public.freight_bookings
    SET status = v_new_status,
        delivered_at_actual = COALESCE(delivered_at_actual, now())
    WHERE id = v_b.id;
  END IF;
  PERFORM public.freight_add_event(v_b.id, 'POD_SUBMITTED', v_side, v_b.status, v_new_status, p_damage_note, NULL, NULL);
  PERFORM public.freight_sync_order(v_b.order_id, v_b.code, 'DELIVERED');
  RETURN v_row;
END;
$$;

/** Chủ hàng xác nhận POD đang chờ: POD -> CONFIRMED, chuyến -> POD_CONFIRMED. */
CREATE OR REPLACE FUNCTION public.freight_acct_confirm_pod(p_booking_id uuid)
RETURNS public.pod_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_latest public.pod_records;
  v_row public.pod_records;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  IF public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id) IS DISTINCT FROM 'SHIPPER' THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  SELECT * INTO v_latest FROM public.pod_records
  WHERE booking_id = v_b.id ORDER BY submitted_at DESC LIMIT 1;
  IF v_latest.id IS NULL THEN
    RAISE EXCEPTION 'pod_not_found';
  END IF;
  IF v_latest.status <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'pod_not_submitted';
  END IF;
  IF v_b.status NOT IN ('DELIVERED', 'DISPUTED') THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  UPDATE public.pod_records
  SET status = 'CONFIRMED', responded_by = v_uid, responded_at = now(), response_note = NULL
  WHERE id = v_latest.id
  RETURNING * INTO v_row;
  UPDATE public.freight_bookings SET status = 'POD_CONFIRMED' WHERE id = v_b.id;
  PERFORM public.freight_add_event(v_b.id, 'POD_CONFIRMED', 'SHIPPER', v_b.status, 'POD_CONFIRMED', NULL, NULL, NULL);
  RETURN v_row;
END;
$$;

/**
 * Chủ hàng phản hồi POD (bắt buộc ghi lý do): POD -> REJECTED, chuyến
 * -> DISPUTED + sự kiện ISSUE_OPENED. Hai bên tự xử qua chat; nhà xe
 * nộp lại POD để chuyến quay về DELIVERED. Hệ thống không phân xử.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_reject_pod(p_booking_id uuid, p_note text)
RETURNS public.pod_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_latest public.pod_records;
  v_row public.pod_records;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  IF public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id) IS DISTINCT FROM 'SHIPPER' THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF COALESCE(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  SELECT * INTO v_latest FROM public.pod_records
  WHERE booking_id = v_b.id ORDER BY submitted_at DESC LIMIT 1;
  IF v_latest.id IS NULL THEN
    RAISE EXCEPTION 'pod_not_found';
  END IF;
  IF v_latest.status <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'pod_not_submitted';
  END IF;
  IF v_b.status NOT IN ('DELIVERED', 'DISPUTED') THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  UPDATE public.pod_records
  SET status = 'REJECTED', responded_by = v_uid, responded_at = now(), response_note = btrim(p_note)
  WHERE id = v_latest.id
  RETURNING * INTO v_row;
  UPDATE public.freight_bookings SET status = 'DISPUTED' WHERE id = v_b.id;
  PERFORM public.freight_add_event(v_b.id, 'POD_REJECTED', 'SHIPPER', v_b.status, 'DISPUTED', p_note, NULL, NULL);
  PERFORM public.freight_add_event(v_b.id, 'ISSUE_OPENED', 'SHIPPER', 'DISPUTED', 'DISPUTED', p_note, NULL, NULL);
  RETURN v_row;
END;
$$;

-- ----- 9.6 Hoàn thành chuyến (cổng duy nhất vào COMPLETED) -----

/**
 * freight_acct_advance_booking uỷ thác mọi lần gọi to='COMPLETED' về
 * đây. Guard T3 (toàn vẹn dữ liệu, không phải phê duyệt):
 *   - chuyến ĐÃ có POD: POD gần nhất phải CONFIRMED
 *     (mã pod_not_confirmed);
 *   - ghi nhận cước đang DISPUTED_BY_SIDE: chặn (mã record_disputed)
 *     cho tới khi hai phía chốt lại qua mark_paid/confirm_payment.
 * Chuyến chưa có POD và chưa mở ghi nhận cước: đi đúng đường T1.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_complete_booking(p_booking_id uuid, p_note text)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_row public.freight_bookings;
  v_side text;
  v_pod_status text;
  v_rec_status text;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF NOT public.freight_booking_transition_allowed(v_b.status, 'COMPLETED', v_side) THEN
    IF v_b.shipper_account_id = v_uid AND v_b.carrier_account_id = v_uid
       AND public.freight_booking_transition_allowed(v_b.status, 'COMPLETED', 'CARRIER') THEN
      v_side := 'CARRIER';
    ELSE
      RAISE EXCEPTION 'invalid_transition';
    END IF;
  END IF;
  SELECT p.status INTO v_pod_status FROM public.pod_records p
  WHERE p.booking_id = v_b.id ORDER BY p.submitted_at DESC LIMIT 1;
  IF FOUND AND v_pod_status <> 'CONFIRMED' THEN
    RAISE EXCEPTION 'pod_not_confirmed';
  END IF;
  SELECT r.payment_status INTO v_rec_status FROM public.freight_records r
  WHERE r.booking_id = v_b.id;
  IF FOUND AND v_rec_status = 'DISPUTED_BY_SIDE' THEN
    RAISE EXCEPTION 'record_disputed';
  END IF;
  UPDATE public.freight_bookings SET status = 'COMPLETED' WHERE id = v_b.id
  RETURNING * INTO v_row;
  IF v_b.shipper_account_id IS NOT NULL AND v_b.carrier_account_id IS NOT NULL
     AND v_b.shipper_account_id <> v_b.carrier_account_id THEN
    -- Hai phía hoàn thành một chuyến cùng nhau -> tự kết nối PAST_DEAL
    -- (giống advance_booking; lỗi ở đây không chặn hoàn thành).
    BEGIN
      INSERT INTO public.freight_account_links
        (requester_account_id, addressee_account_id, source, status, created_by)
      VALUES
        (v_b.shipper_account_id, v_b.carrier_account_id, 'PAST_DEAL', 'ACCEPTED', NULL)
      ON CONFLICT (LEAST(requester_account_id, addressee_account_id),
                   GREATEST(requester_account_id, addressee_account_id))
      DO UPDATE SET status = 'ACCEPTED';
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'Khong tu tao duoc ket noi PAST_DEAL cho chuyen %: %', v_b.code, SQLERRM;
    END;
  END IF;
  PERFORM public.freight_add_event(v_b.id, 'COMPLETED', v_side, v_b.status, 'COMPLETED', p_note, NULL, NULL);
  PERFORM public.freight_sync_order(v_b.order_id, v_b.code, 'COMPLETED');
  RETURN v_row;
END;
$$;

-- ----- 9.7 Link tracking công khai cho khách nhận -----

/** Tạo (hoặc tái tạo — link cũ chết ngay) link tracking; hạn 30 ngày. */
CREATE OR REPLACE FUNCTION public.freight_acct_create_tracking_link(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_b public.freight_bookings;
  v_token text;
  v_expires timestamptz;
BEGIN
  PERFORM public.freight_require_uid();
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  IF public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id) IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_expires := now() + interval '30 days';
  UPDATE public.freight_bookings
  SET tracking_token = v_token, tracking_expires_at = v_expires
  WHERE id = v_b.id;
  RETURN jsonb_build_object('token', v_token, 'expires_at', v_expires);
END;
$$;

/** Thu hồi link tracking (xoá token). */
CREATE OR REPLACE FUNCTION public.freight_acct_revoke_tracking_link(p_booking_id uuid)
RETURNS public.freight_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_b public.freight_bookings;
  v_row public.freight_bookings;
BEGIN
  PERFORM public.freight_require_uid();
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  IF public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id) IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  UPDATE public.freight_bookings
  SET tracking_token = NULL, tracking_expires_at = NULL
  WHERE id = v_b.id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

/**
 * Tra cứu CÔNG KHAI bằng token (không cần đăng nhập — GRANT cho anon).
 * CHỈ trả: mã chuyến, trạng thái, tỉnh lấy/giao, cửa sổ giờ dự kiến,
 * mốc thời gian lấy/giao thực tế và danh sách mốc sự kiện (loại +
 * thời gian). TUYỆT ĐỐI không trả giá, SĐT, địa chỉ chi tiết, tên
 * người nhận/liên hệ, ghi chú sự kiện hay ghi chú nội bộ.
 * Token sai/hết hạn/thu hồi -> 'tracking_not_found'.
 */
CREATE OR REPLACE FUNCTION public.freight_public_tracking(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_b public.freight_bookings;
  v_l public.freight_loads;
  v_events jsonb;
BEGIN
  IF p_token IS NULL OR btrim(p_token) = '' THEN
    RAISE EXCEPTION 'tracking_not_found';
  END IF;
  SELECT * INTO v_b FROM public.freight_bookings
  WHERE tracking_token = btrim(p_token) AND tracking_expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'tracking_not_found';
  END IF;
  SELECT * INTO v_l FROM public.freight_loads WHERE id = v_b.load_id;
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('event_type', e.event_type, 'created_at', e.created_at)
      ORDER BY e.id
    ),
    '[]'::jsonb
  ) INTO v_events
  FROM public.freight_booking_events e
  WHERE e.booking_id = v_b.id;
  RETURN jsonb_build_object(
    'code', v_b.code,
    'status', v_b.status,
    'pickup_province', v_l.pickup_province,
    'delivery_province', v_l.delivery_province,
    'pickup_window_from', v_l.pickup_window_from,
    'pickup_window_to', v_l.pickup_window_to,
    'delivery_window_to', v_l.delivery_window_to,
    'pickup_at_actual', v_b.pickup_at_actual,
    'delivered_at_actual', v_b.delivered_at_actual,
    'events', v_events
  );
END;
$$;

-- ----- 9.8 RPC ghi nhận cước -----

/** Mở (hoặc lấy) ghi nhận cước của chuyến — một phía bất kỳ mở được. */
CREATE OR REPLACE FUNCTION public.freight_acct_get_or_create_freight_record(p_booking_id uuid)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.freight_acct_ensure_record(p_booking_id);
END;
$$;

/** Một phía đề xuất khoản phụ phí (chưa tính vào tổng cho tới khi phía còn lại xác nhận). */
CREATE OR REPLACE FUNCTION public.freight_acct_propose_extra_fee(
  p_booking_id uuid, p_label text, p_amount numeric
)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_r public.freight_records;
  v_fee jsonb;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF COALESCE(btrim(p_label), '') = '' THEN
    RAISE EXCEPTION 'note_required';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'invalid_amount';
  END IF;
  v_r := public.freight_acct_ensure_record(p_booking_id);
  v_fee := jsonb_build_object(
    'label', btrim(p_label),
    'amount', p_amount,
    'proposed_by', v_uid,
    'proposed_side', v_side,
    'confirmed_by', null,
    'confirmed_at', null,
    'created_at', now()
  );
  UPDATE public.freight_records
  SET extra_fees = extra_fees || jsonb_build_array(v_fee),
      final_amount = public.freight_record_final_amount(price_agreed, extra_fees || jsonb_build_array(v_fee))
  WHERE id = v_r.id
  RETURNING * INTO v_r;
  PERFORM public.freight_add_event(p_booking_id, 'EXTRA_FEE_PROPOSED', v_side, v_b.status, v_b.status,
    btrim(p_label) || ': ' || p_amount::text, NULL, NULL);
  RETURN v_r;
END;
$$;

/** Phía CÒN LẠI xác nhận một khoản phụ phí (theo vị trí 0-based trong mảng). */
CREATE OR REPLACE FUNCTION public.freight_acct_confirm_extra_fee(p_booking_id uuid, p_fee_index int)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_r public.freight_records;
  v_fee jsonb;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  v_r := public.freight_acct_ensure_record(p_booking_id);
  SELECT * INTO v_r FROM public.freight_records WHERE id = v_r.id FOR UPDATE;
  IF p_fee_index IS NULL OR p_fee_index < 0 OR p_fee_index >= jsonb_array_length(v_r.extra_fees) THEN
    RAISE EXCEPTION 'fee_not_found';
  END IF;
  v_fee := v_r.extra_fees -> p_fee_index;
  IF (v_fee ->> 'proposed_by')::uuid = v_uid THEN
    RAISE EXCEPTION 'cannot_confirm_own_fee';
  END IF;
  IF v_fee ->> 'confirmed_by' IS NOT NULL THEN
    RAISE EXCEPTION 'fee_already_confirmed';
  END IF;
  v_fee := jsonb_set(jsonb_set(v_fee, '{confirmed_by}', to_jsonb(v_uid::text)), '{confirmed_at}', to_jsonb(now()::text));
  UPDATE public.freight_records
  SET extra_fees = jsonb_set(extra_fees, ARRAY[p_fee_index::text], v_fee),
      final_amount = public.freight_record_final_amount(price_agreed, jsonb_set(extra_fees, ARRAY[p_fee_index::text], v_fee))
  WHERE id = v_r.id
  RETURNING * INTO v_r;
  PERFORM public.freight_add_event(p_booking_id, 'EXTRA_FEE_CONFIRMED', v_side, v_b.status, v_b.status,
    (v_fee ->> 'label') || ': ' || (v_fee ->> 'amount'), NULL, NULL);
  RETURN v_r;
END;
$$;

/** Phía đề xuất rút khoản phụ phí của mình (chỉ khi chưa được xác nhận). */
CREATE OR REPLACE FUNCTION public.freight_acct_remove_extra_fee(p_booking_id uuid, p_fee_index int)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_r public.freight_records;
  v_fee jsonb;
  v_fees jsonb;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  v_r := public.freight_acct_ensure_record(p_booking_id);
  SELECT * INTO v_r FROM public.freight_records WHERE id = v_r.id FOR UPDATE;
  IF p_fee_index IS NULL OR p_fee_index < 0 OR p_fee_index >= jsonb_array_length(v_r.extra_fees) THEN
    RAISE EXCEPTION 'fee_not_found';
  END IF;
  v_fee := v_r.extra_fees -> p_fee_index;
  IF (v_fee ->> 'proposed_by')::uuid <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_fee ->> 'confirmed_by' IS NOT NULL THEN
    RAISE EXCEPTION 'fee_already_confirmed';
  END IF;
  SELECT COALESCE(jsonb_agg(e.value ORDER BY e.ord), '[]'::jsonb) INTO v_fees
  FROM jsonb_array_elements(v_r.extra_fees) WITH ORDINALITY AS e(value, ord)
  WHERE e.ord <> p_fee_index + 1;
  UPDATE public.freight_records
  SET extra_fees = v_fees,
      final_amount = public.freight_record_final_amount(price_agreed, v_fees)
  WHERE id = v_r.id
  RETURNING * INTO v_r;
  PERFORM public.freight_add_event(p_booking_id, 'EXTRA_FEE_REMOVED', v_side, v_b.status, v_b.status,
    (v_fee ->> 'label') || ': ' || (v_fee ->> 'amount'), NULL, NULL);
  RETURN v_r;
END;
$$;

/**
 * Một phía đánh dấu "đã thanh toán ngoài app". Đánh dấu lại sau tranh
 * chấp sẽ xoá xác nhận cũ — phía còn lại phải xác nhận lại từ đầu.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_mark_paid(p_booking_id uuid)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_r public.freight_records;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  v_r := public.freight_acct_ensure_record(p_booking_id);
  SELECT * INTO v_r FROM public.freight_records WHERE id = v_r.id FOR UPDATE;
  IF v_r.payment_status = 'PAID_OUTSIDE' AND v_r.confirmed_by IS NOT NULL THEN
    RAISE EXCEPTION 'payment_already_confirmed';
  END IF;
  UPDATE public.freight_records
  SET payment_status = 'PAID_OUTSIDE', marked_paid_by = v_uid, marked_paid_at = now(),
      confirmed_by = NULL, confirmed_at = NULL
  WHERE id = v_r.id
  RETURNING * INTO v_r;
  PERFORM public.freight_add_event(p_booking_id, 'PAID_MARKED', v_side, v_b.status, v_b.status, NULL, NULL, NULL);
  RETURN v_r;
END;
$$;

/** Phía còn lại xác nhận đã nhận/đã trả tiền ngoài app. */
CREATE OR REPLACE FUNCTION public.freight_acct_confirm_payment(p_booking_id uuid)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_r public.freight_records;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  v_r := public.freight_acct_ensure_record(p_booking_id);
  SELECT * INTO v_r FROM public.freight_records WHERE id = v_r.id FOR UPDATE;
  IF v_r.marked_paid_by IS NULL THEN
    RAISE EXCEPTION 'payment_not_marked';
  END IF;
  IF v_r.marked_paid_by = v_uid THEN
    RAISE EXCEPTION 'cannot_confirm_own_payment';
  END IF;
  IF v_r.confirmed_by IS NOT NULL THEN
    RAISE EXCEPTION 'payment_already_confirmed';
  END IF;
  UPDATE public.freight_records
  SET confirmed_by = v_uid, confirmed_at = now()
  WHERE id = v_r.id
  RETURNING * INTO v_r;
  PERFORM public.freight_add_event(p_booking_id, 'PAYMENT_CONFIRMED', v_side, v_b.status, v_b.status, NULL, NULL, NULL);
  RETURN v_r;
END;
$$;

/**
 * Một phía gắn cờ tranh chấp CƯỚC (không đổi trạng thái chuyến): phần
 * ghi nhận cước sang DISPUTED_BY_SIDE và chặn hoàn thành chuyến cho
 * tới khi hai phía chốt lại (mark_paid -> confirm_payment). Hệ thống
 * chỉ ghi nhận cờ + lý do, không phân xử.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_dispute_record(p_booking_id uuid, p_note text)
RETURNS public.freight_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_r public.freight_records;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF COALESCE(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  v_r := public.freight_acct_ensure_record(p_booking_id);
  UPDATE public.freight_records
  SET payment_status = 'DISPUTED_BY_SIDE', note = btrim(p_note)
  WHERE id = v_r.id
  RETURNING * INTO v_r;
  PERFORM public.freight_add_event(p_booking_id, 'RECORD_DISPUTED', v_side, v_b.status, v_b.status, p_note, NULL, NULL);
  RETURN v_r;
END;
$$;

GRANT EXECUTE ON FUNCTION public.freight_acct_submit_pod(uuid, text, jsonb, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_confirm_pod(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_reject_pod(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_complete_booking(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_create_tracking_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_revoke_tracking_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_public_tracking(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_get_or_create_freight_record(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_propose_extra_fee(uuid, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_confirm_extra_fee(uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_remove_extra_fee(uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_mark_paid(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_confirm_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_dispute_record(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_pod_path_visible(text) TO authenticated;

-- ---------------------------------------------------------------------
-- 10. T4 — ĐÁNH GIÁ THAM KHẢO HAI PHÍA + GPS MỨC 2 (VỊ TRÍ TÀI XẾ)
-- Thiết kế: thiet-ke-lop-trung-gian-giao-tiep-v1.md mục T4 + đối
-- tượng 12 (đánh giá) + bảng driver_locations. Triết lý Bản A:
--   * Đánh giá THUẦN THAM KHẢO: chỉ hiển thị trên hồ sơ phía được
--     đánh giá; KHÔNG có cột/bảng tổng hợp điểm, KHÔNG dùng để chặn,
--     lọc hay sắp xếp — điểm trung bình tính lúc hiển thị phía client
--     từ các dòng freight_reviews. Mỗi phía 1 đánh giá/chuyến, chỉ
--     sau COMPLETED, không sửa/xoá ở bản này.
--   * GPS mức 2: tài xế/nhà xe CHỦ ĐỘNG bật chia sẻ; vị trí chỉ chảy
--     khi chuyến đang chạy (PICKED_UP / IN_TRANSIT) và chỉ hai phía
--     của chuyến (+ tài xế liên kết) xem được. Trang tracking công
--     khai KHÔNG có vị trí. Dữ liệu vị trí là nhạy cảm — cổng PL-04
--     (Bản B): bản này mới thử nghiệm nội bộ.
-- Thứ tự: phần này đứng SAU freight_bookings (Phần 3) và helper
-- freight_acct_booking_visible / freight_acct_actor_side (Phần 2/5).
-- ---------------------------------------------------------------------

-- ----- 10.1 Bảng đánh giá + vị trí -----

CREATE TABLE IF NOT EXISTS public.freight_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.freight_bookings (id) ON DELETE CASCADE,
  reviewer_account_id uuid NOT NULL,
  reviewee_account_id uuid NOT NULL,
  reviewer_side text NOT NULL CHECK (reviewer_side IN ('SHIPPER', 'CARRIER')),
  stars int NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, reviewer_account_id)
);
CREATE INDEX IF NOT EXISTS idx_freight_reviews_reviewee ON public.freight_reviews (reviewee_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_freight_reviews_booking ON public.freight_reviews (booking_id);

CREATE TABLE IF NOT EXISTS public.freight_driver_locations (
  id bigserial PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES public.freight_bookings (id) ON DELETE CASCADE,
  -- Tài khoản nhà xe sở hữu chuyến (carrier của booking tại thời điểm gửi).
  driver_account_id uuid NOT NULL,
  -- auth.uid() của người gửi: tài khoản nhà xe hoặc user tài xế liên kết.
  reporter_user_id uuid NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m double precision,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_driver_locations_booking ON public.freight_driver_locations (booking_id, created_at DESC);

-- ----- 10.2 RLS -----
-- Đánh giá là thông tin tham khảo CÔNG KHAI giữa các tài khoản đã
-- đăng nhập (như thư mục hồ sơ): mọi tài khoản đã đăng nhập đọc được;
-- ghi CHỈ qua RPC freight_acct_create_review.
-- Vị trí là append-only và NHẠY CẢM: chỉ các phía thấy được booking
-- mới đọc được (helper definer freight_acct_booking_visible — đã gồm
-- hai phía + tài xế liên kết); không policy UPDATE/DELETE; ghi CHỈ
-- qua RPC freight_acct_ping_location.

ALTER TABLE public.freight_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_driver_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freight_reviews_select ON public.freight_reviews;
CREATE POLICY freight_reviews_select ON public.freight_reviews
  FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS freight_driver_locations_select ON public.freight_driver_locations;
CREATE POLICY freight_driver_locations_select ON public.freight_driver_locations
  FOR SELECT TO authenticated USING (public.freight_acct_booking_visible(booking_id));

GRANT SELECT ON public.freight_reviews, public.freight_driver_locations TO authenticated;

-- ----- 10.3 RPC đánh giá -----

/**
 * Một phía đánh giá phía còn lại sau khi chuyến COMPLETED.
 * Mã lỗi: booking_not_found, not_party (không phải hai phía tài
 * khoản — tài xế liên kết không đánh giá thay nhà xe), cannot_review_self
 * (tự vận chuyển), booking_not_completed, invalid_stars, review_exists.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_create_review(
  p_booking_id uuid, p_stars int, p_comment text
)
RETURNS public.freight_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_reviewee uuid;
  v_row public.freight_reviews;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF v_side IS NULL OR v_side = 'DRIVER' THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  v_reviewee := CASE WHEN v_side = 'SHIPPER' THEN v_b.carrier_account_id ELSE v_b.shipper_account_id END;
  IF v_reviewee IS NULL THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  IF v_reviewee = v_uid THEN
    RAISE EXCEPTION 'cannot_review_self';
  END IF;
  IF v_b.status <> 'COMPLETED' THEN
    RAISE EXCEPTION 'booking_not_completed';
  END IF;
  IF p_stars IS NULL OR p_stars < 1 OR p_stars > 5 THEN
    RAISE EXCEPTION 'invalid_stars';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.freight_reviews r
    WHERE r.booking_id = v_b.id AND r.reviewer_account_id = v_uid
  ) THEN
    RAISE EXCEPTION 'review_exists';
  END IF;
  INSERT INTO public.freight_reviews
    (booking_id, reviewer_account_id, reviewee_account_id, reviewer_side, stars, comment)
  VALUES
    (v_b.id, v_uid, v_reviewee, v_side, p_stars, NULLIF(btrim(COALESCE(p_comment, '')), ''))
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- ----- 10.4 RPC ping vị trí (GPS mức 2) -----

/**
 * Gửi một điểm vị trí cho chuyến đang chạy. Người gửi phải thuộc phía
 * nhà xe: chính tài khoản carrier của booking, hoặc tài xế liên kết
 * đang active của carrier đó (actor_side = 'DRIVER'). Tự vận chuyển
 * (shipper = carrier): chủ tài khoản carrier được gửi.
 * Mã lỗi: booking_not_found, not_carrier_side, trip_not_running
 * (chỉ PICKED_UP / IN_TRANSIT), invalid_coords.
 * Tần suất không chặn cứng phía server — client tự throttle
 * (xem domain/freight/location.ts: shouldSendPing).
 */
CREATE OR REPLACE FUNCTION public.freight_acct_ping_location(
  p_booking_id uuid, p_lat double precision, p_lng double precision, p_accuracy_m double precision
)
RETURNS public.freight_driver_locations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_b public.freight_bookings;
  v_side text;
  v_row public.freight_driver_locations;
BEGIN
  SELECT * INTO v_b FROM public.freight_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;
  v_side := public.freight_acct_actor_side(v_b.shipper_account_id, v_b.carrier_account_id);
  IF NOT (v_uid = v_b.carrier_account_id OR v_side = 'DRIVER') THEN
    RAISE EXCEPTION 'not_carrier_side';
  END IF;
  IF v_b.status NOT IN ('PICKED_UP', 'IN_TRANSIT') THEN
    RAISE EXCEPTION 'trip_not_running';
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'invalid_coords';
  END IF;
  INSERT INTO public.freight_driver_locations
    (booking_id, driver_account_id, reporter_user_id, lat, lng, accuracy_m)
  VALUES
    (v_b.id, v_b.carrier_account_id, v_uid, p_lat, p_lng, p_accuracy_m)
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.freight_acct_create_review(uuid, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_ping_location(uuid, double precision, double precision, double precision) TO authenticated;

-- Realtime cho các bảng giao dịch (guarded: đã có trong publication thì bỏ qua).
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE
    public.freight_loads, public.freight_bookings, public.freight_booking_events, public.freight_bids,
    public.pod_records, public.freight_records, public.freight_reviews, public.freight_driver_locations;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Khong them duoc bang freight vao publication supabase_realtime (%). Kiem tra thu cong neu can Realtime.', SQLERRM;
END;
$$;

-- ---------------------------------------------------------------------
-- 11. UI-3 — BÀI ĐĂNG XE TRỐNG (nửa còn thiếu của sàn hai chiều)
-- Thiết kế: thiet-ke-ui-ux-san-van-tai-v2.md mục 3.6 + 4 + 7. Trước
-- đợt này sàn chỉ có MỘT chiều: chủ hàng đăng tải (freight_loads),
-- nhà xe thụ động chờ chào giá/chỉ định. Đợt này nhà xe CHỦ ĐỘNG đăng
-- "xe trống tuyến X, trống từ giờ A đến giờ B" lên bảng tin Tìm hàng;
-- chủ hàng thấy xe phù hợp thì bấm "Mời chở" = tạo tải DIRECT chỉ
-- định đúng nhà xe đó (RPC freight_acct_create_load sẵn có — KHÔNG
-- thêm đường chốt chuyến mới).
--   * Feed rút gọn như freight_loads_discover: chỉ tên nhà xe, tuyến,
--     xe (biển số/loại/tải trọng nếu gắn xe), cửa sổ trống, ghi chú —
--     KHÔNG số điện thoại liên hệ.
--   * Bài hết hạn (available_to < now()) tự vắng khỏi feed và khỏi
--     policy đọc của người khác — hết hạn LƯỜI, không cron, không
--     trạng thái EXPIRED (status chỉ OPEN/CLOSED; "còn hiệu lực" là
--     điều kiện suy ra từ available_to như bid hết hạn ở T2).
--   * Ghi CHỈ qua RPC (không policy INSERT/UPDATE/DELETE).
-- Thứ tự: phần này đứng SAU freight_my_vehicles (Phần 2),
-- freight_account_profiles (Phần 2) và freight_reviews (Phần 10 —
-- client tính sao từ đó khi hiển thị feed, SQL không tổng hợp điểm).
-- ---------------------------------------------------------------------

-- ----- 11.1 Bảng bài đăng xe trống -----

CREATE TABLE IF NOT EXISTS public.freight_vehicle_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Tài khoản nhà xe sở hữu bài đăng (= auth.users id).
  carrier_account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- Xe cụ thể của nhà xe (không bắt buộc — đăng trống theo tuyến/giờ
  -- trước, chốt xe sau cũng được); xe bị xoá thì bài giữ nguyên, mất
  -- gắn xe (ON DELETE SET NULL).
  my_vehicle_id uuid REFERENCES public.freight_my_vehicles (id) ON DELETE SET NULL,
  from_province text NOT NULL,
  to_province text NOT NULL,
  available_from timestamptz NOT NULL,
  available_to timestamptz NOT NULL,
  note text,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (available_to > available_from)
);
CREATE INDEX IF NOT EXISTS idx_freight_vehicle_posts_feed ON public.freight_vehicle_posts (status, available_to);
CREATE INDEX IF NOT EXISTS idx_freight_vehicle_posts_carrier ON public.freight_vehicle_posts (carrier_account_id, status);
CREATE INDEX IF NOT EXISTS idx_freight_vehicle_posts_route ON public.freight_vehicle_posts (from_province, to_province);

DROP TRIGGER IF EXISTS trg_freight_vehicle_posts_touch ON public.freight_vehicle_posts;
CREATE TRIGGER trg_freight_vehicle_posts_touch BEFORE UPDATE ON public.freight_vehicle_posts
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();

-- ----- 11.2 RLS -----
-- Đọc: bài của chính mình (mọi trạng thái, kể cả đã hết hạn — để chủ
-- sở hữu quản lý/đóng) HOẶC bài OPEN còn hạn của nhà xe khác. Biểu
-- thức policy CHỈ so sánh cột của chính bảng này với auth.uid() —
-- KHÔNG subquery trần sang bảng freight khác (quy tắc chống đệ quy
-- RLS ở Phần 5). Ghi chỉ qua RPC ở 11.4.

ALTER TABLE public.freight_vehicle_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freight_vehicle_posts_select ON public.freight_vehicle_posts;
CREATE POLICY freight_vehicle_posts_select ON public.freight_vehicle_posts
  FOR SELECT TO authenticated USING (
    carrier_account_id = auth.uid()
    OR (status = 'OPEN' AND available_to >= now())
  );

GRANT SELECT ON public.freight_vehicle_posts TO authenticated;

-- ----- 11.3 View feed xe trống (bản rút gọn, mẫu freight_loads_discover) -----
-- Chỉ bài OPEN còn hạn của MỌI nhà xe (kể cả của người gọi — client
-- tự gắn nhãn "Của tôi"). Kèm tên hiển thị của nhà xe và thông tin xe
-- đã gắn (biển số/loại/tải trọng). CỐ Ý KHÔNG có contact_phone hay
-- bất kỳ SĐT nào: feed là bản rút gọn trước khi chốt, liên lạc qua
-- hành động "Mời chở" trong sàn. Sao đánh giá KHÔNG tính ở đây —
-- client tính từ freight_reviews khi hiển thị (nguyên tắc T4).
-- View chạy với quyền owner (bỏ qua RLS bảng gốc) như discover —
-- điều kiện lọc nằm trong WHERE.

CREATE OR REPLACE VIEW public.freight_vehicle_posts_feed AS
SELECT
  vp.id,
  vp.carrier_account_id,
  ap.display_name AS carrier_display_name,
  vp.my_vehicle_id,
  v.plate AS vehicle_plate,
  v.vehicle_type AS vehicle_type,
  v.payload_kg AS vehicle_payload_kg,
  vp.from_province,
  vp.to_province,
  vp.available_from,
  vp.available_to,
  vp.note,
  vp.status,
  vp.created_at,
  vp.updated_at
FROM public.freight_vehicle_posts vp
LEFT JOIN public.freight_account_profiles ap ON ap.account_id = vp.carrier_account_id
LEFT JOIN public.freight_my_vehicles v ON v.id = vp.my_vehicle_id
WHERE vp.status = 'OPEN'
  AND vp.available_to >= now();
GRANT SELECT ON public.freight_vehicle_posts_feed TO authenticated;

-- ----- 11.4 RPC ghi bài đăng xe trống -----

/**
 * Nhà xe đăng một bài xe trống. Caller phải có vai trò CARRIER trong
 * hồ sơ tài khoản. Xe gắn kèm (nếu có) phải thuộc caller. Giới hạn
 * mềm: tối đa 10 bài OPEN còn hiệu lực mỗi nhà xe (bài đã hết hạn
 * không tính — chủ sở hữu vẫn nên đóng tay cho gọn).
 * Mã lỗi: not_carrier, invalid_route, invalid_window,
 * vehicle_not_owned, too_many_open_posts.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_create_vehicle_post(
  p_vehicle_id uuid, p_from text, p_to text,
  p_from_ts timestamptz, p_to_ts timestamptz, p_note text
)
RETURNS public.freight_vehicle_posts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_row public.freight_vehicle_posts;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.freight_account_profiles ap
    WHERE ap.account_id = v_uid AND ap.is_carrier
  ) THEN
    RAISE EXCEPTION 'not_carrier';
  END IF;
  IF COALESCE(btrim(p_from), '') = '' OR COALESCE(btrim(p_to), '') = '' THEN
    RAISE EXCEPTION 'invalid_route';
  END IF;
  IF p_from_ts IS NULL OR p_to_ts IS NULL OR p_to_ts <= p_from_ts OR p_to_ts < now() THEN
    RAISE EXCEPTION 'invalid_window';
  END IF;
  IF p_vehicle_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.freight_my_vehicles v
    WHERE v.id = p_vehicle_id AND v.account_id = v_uid
  ) THEN
    RAISE EXCEPTION 'vehicle_not_owned';
  END IF;
  IF (
    SELECT count(*) FROM public.freight_vehicle_posts vp
    WHERE vp.carrier_account_id = v_uid AND vp.status = 'OPEN' AND vp.available_to >= now()
  ) >= 10 THEN
    RAISE EXCEPTION 'too_many_open_posts';
  END IF;
  INSERT INTO public.freight_vehicle_posts
    (carrier_account_id, my_vehicle_id, from_province, to_province, available_from, available_to, note, status)
  VALUES
    (v_uid, p_vehicle_id, btrim(p_from), btrim(p_to), p_from_ts, p_to_ts,
     NULLIF(btrim(COALESCE(p_note, '')), ''), 'OPEN')
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

/**
 * Chủ sở hữu đóng bài xe trống của mình (không còn nhận mời chở).
 * Mã lỗi: post_not_found, not_owner, post_not_open.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_close_vehicle_post(p_post_id uuid)
RETURNS public.freight_vehicle_posts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_post public.freight_vehicle_posts;
  v_row public.freight_vehicle_posts;
BEGIN
  SELECT * INTO v_post FROM public.freight_vehicle_posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'post_not_found';
  END IF;
  IF v_post.carrier_account_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_owner';
  END IF;
  IF v_post.status <> 'OPEN' THEN
    RAISE EXCEPTION 'post_not_open';
  END IF;
  UPDATE public.freight_vehicle_posts SET status = 'CLOSED' WHERE id = v_post.id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.freight_acct_create_vehicle_post(uuid, text, text, timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_close_vehicle_post(uuid) TO authenticated;

-- Realtime cho bảng xe trống (guarded như Phần 10).
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.freight_vehicle_posts;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Khong them duoc bang freight_vehicle_posts vao publication supabase_realtime (%). Kiem tra thu cong neu can Realtime.', SQLERRM;
END;
$$;

-- ---------------------------------------------------------------------
-- 12. CHAT TIN ĐĂNG TRÊN SÀN (nút "Nhắn tin" trên thẻ tin)
-- Thiết kế: thiet-ke-chat-tin-dang-san.md. Trước đợt này hai bên
-- KHÔNG liên lạc được với nhau trước khi chốt chuyến (chủ hàng chỉ
-- chào giá/chỉ định, nhà xe chỉ "Mời chở" -> tạo chuyến ngay); chat
-- đơn legacy theo group (bảng messages của app cũ) KHÔNG dùng lại
-- vì group không chứa dữ liệu tài khoản theo mô hình hiện tại.
--   * Một hội thoại = một (bài đăng, người quan tâm): đúng một trong
--     load_id / vehicle_post_id; poster_account_id = chủ bài đăng,
--     initiator_account_id = người bấm "Nhắn tin". UNIQUE theo (bài
--     đăng, initiator) — bấm lại chỉ mở lại hội thoại cũ.
--   * Mở hội thoại có guard theo quyền THẤY bài: tải dùng lại helper
--     freight_acct_load_visible_to (Phần 8) + còn POSTED; xe trống
--     còn OPEN và chưa hết cửa sổ trống. Gửi tin vào hội thoại ĐÃ mở
--     chỉ cần là một phía — bài đóng/hết hạn sau đó không cắt đứt
--     trao đổi đang dở.
--   * Tin nhắn append-only, ghi CHỈ qua RPC; đọc qua RLS + view tóm
--     tắt freight_post_conversations_mine (ngữ cảnh bài đăng + tin
--     cuối + số chưa đọc tính phía server, vì RLS freight_loads
--     không cho người nhắn đọc dòng tải gốc).
--   * Chưa đọc: hai cột *_last_read_at trên hội thoại (không bảng
--     read-receipt riêng — chat 1-1 hai phía cố định).
-- Mã lỗi mục 12: cannot_chat_own_post, conversation_not_found,
-- message_required, message_too_long (+ dùng chung load_not_found,
-- load_not_open, not_visible, post_not_found, post_not_open,
-- not_party).
-- Thứ tự: phần này đứng SAU freight_loads (Phần 3),
-- freight_vehicle_posts (Phần 11), freight_acct_load_visible_to
-- (Phần 8) và freight_account_profiles (Phần 2).
-- ---------------------------------------------------------------------

-- ----- 12.1 Bảng hội thoại + tin nhắn -----

CREATE TABLE IF NOT EXISTS public.freight_post_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid REFERENCES public.freight_loads (id) ON DELETE CASCADE,
  vehicle_post_id uuid REFERENCES public.freight_vehicle_posts (id) ON DELETE CASCADE,
  -- Chủ bài đăng (chủ tải với load, nhà xe với bài xe trống).
  poster_account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- Người bấm "Nhắn tin" mở hội thoại.
  initiator_account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  poster_last_read_at timestamptz,
  initiator_last_read_at timestamptz,
  last_message_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Đúng MỘT ngữ cảnh bài đăng cho mỗi hội thoại.
  CHECK ((load_id IS NOT NULL) <> (vehicle_post_id IS NOT NULL)),
  CHECK (poster_account_id <> initiator_account_id)
);
-- Một người quan tâm chỉ có MỘT hội thoại cho một bài đăng.
CREATE UNIQUE INDEX IF NOT EXISTS uq_freight_post_conv_load
  ON public.freight_post_conversations (load_id, initiator_account_id)
  WHERE load_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_freight_post_conv_vpost
  ON public.freight_post_conversations (vehicle_post_id, initiator_account_id)
  WHERE vehicle_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_freight_post_conv_poster ON public.freight_post_conversations (poster_account_id);
CREATE INDEX IF NOT EXISTS idx_freight_post_conv_initiator ON public.freight_post_conversations (initiator_account_id);

CREATE TABLE IF NOT EXISTS public.freight_post_messages (
  id bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES public.freight_post_conversations (id) ON DELETE CASCADE,
  sender_account_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_freight_post_messages_conv ON public.freight_post_messages (conversation_id, id);

DROP TRIGGER IF EXISTS trg_freight_post_conversations_touch ON public.freight_post_conversations;
CREATE TRIGGER trg_freight_post_conversations_touch BEFORE UPDATE ON public.freight_post_conversations
  FOR EACH ROW EXECUTE FUNCTION public.freight_touch_updated_at();

-- ----- 12.2 Helper cho RLS (SECURITY DEFINER — cắt đệ quy) -----

/** auth.uid() có là một phía của hội thoại này không. */
CREATE OR REPLACE FUNCTION public.freight_acct_post_chat_party(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.freight_post_conversations c
    WHERE c.id = p_conversation_id
      AND (c.poster_account_id = auth.uid() OR c.initiator_account_id = auth.uid())
  );
$$;

-- ----- 12.3 RLS: hai phía đọc; ghi chỉ qua RPC -----

ALTER TABLE public.freight_post_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.freight_post_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS freight_post_conversations_select ON public.freight_post_conversations;
CREATE POLICY freight_post_conversations_select ON public.freight_post_conversations
  FOR SELECT TO authenticated USING (
    poster_account_id = auth.uid() OR initiator_account_id = auth.uid()
  );

DROP POLICY IF EXISTS freight_post_messages_select ON public.freight_post_messages;
CREATE POLICY freight_post_messages_select ON public.freight_post_messages
  FOR SELECT TO authenticated USING (
    public.freight_acct_post_chat_party(freight_post_messages.conversation_id)
  );

GRANT SELECT ON public.freight_post_conversations, public.freight_post_messages TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_post_chat_party(uuid) TO authenticated;

-- ----- 12.4 View danh sách hội thoại của tôi -----
-- Chạy quyền owner như discover: lọc theo auth.uid() trong WHERE.
-- Trả sẵn tên đối tác, ngữ cảnh bài đăng rút gọn, tin cuối và số
-- chưa đọc để client không phải join nhiều bảng (RLS của
-- freight_loads không cho người nhắn đọc dòng tải gốc; bài xe trống
-- hết hạn cũng biến mất khỏi view feed nhưng hội thoại vẫn còn).

CREATE OR REPLACE VIEW public.freight_post_conversations_mine AS
SELECT
  c.id,
  c.load_id,
  c.vehicle_post_id,
  c.poster_account_id,
  c.initiator_account_id,
  CASE WHEN c.poster_account_id = auth.uid() THEN 'POSTER' ELSE 'INITIATOR' END AS my_role,
  CASE WHEN c.poster_account_id = auth.uid() THEN c.initiator_account_id ELSE c.poster_account_id END AS other_account_id,
  oap.display_name AS other_display_name,
  l.code AS load_code,
  l.goods_desc AS load_goods_desc,
  l.pickup_province AS load_pickup_province,
  l.delivery_province AS load_delivery_province,
  vp.from_province AS post_from_province,
  vp.to_province AS post_to_province,
  lm.body AS last_message_body,
  lm.sender_account_id AS last_message_sender_account_id,
  c.last_message_at,
  (
    SELECT count(*) FROM public.freight_post_messages m
    WHERE m.conversation_id = c.id
      AND m.sender_account_id <> auth.uid()
      AND m.created_at > COALESCE(
        CASE WHEN c.poster_account_id = auth.uid() THEN c.poster_last_read_at
             ELSE c.initiator_last_read_at END,
        'epoch'::timestamptz)
  ) AS unread_count,
  c.created_at,
  c.updated_at
FROM public.freight_post_conversations c
LEFT JOIN public.freight_loads l ON l.id = c.load_id
LEFT JOIN public.freight_vehicle_posts vp ON vp.id = c.vehicle_post_id
LEFT JOIN public.freight_account_profiles oap
  ON oap.account_id = CASE WHEN c.poster_account_id = auth.uid()
                           THEN c.initiator_account_id ELSE c.poster_account_id END
LEFT JOIN LATERAL (
  SELECT m.body, m.sender_account_id FROM public.freight_post_messages m
  WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1
) lm ON true
WHERE c.poster_account_id = auth.uid() OR c.initiator_account_id = auth.uid();
GRANT SELECT ON public.freight_post_conversations_mine TO authenticated;

-- ----- 12.5 RPC chat tin đăng -----

/**
 * Mở (hoặc lấy lại) hội thoại với chủ của MỘT bài đăng — đúng một
 * trong p_load_id / p_vehicle_post_id. Guard: không tự nhắn bài của
 * mình; tải phải còn POSTED và người gọi THẤY ĐƯỢC tải (cùng quy tắc
 * discover); bài xe trống phải còn OPEN và chưa hết cửa sổ trống.
 * Mã lỗi: post_not_found, load_not_found, cannot_chat_own_post,
 * load_not_open, not_visible, post_not_open.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_open_post_conversation(
  p_load_id uuid, p_vehicle_post_id uuid
)
RETURNS public.freight_post_conversations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_poster uuid;
  v_status text;
  v_available_to timestamptz;
  v_row public.freight_post_conversations;
BEGIN
  IF (p_load_id IS NULL) = (p_vehicle_post_id IS NULL) THEN
    RAISE EXCEPTION 'post_not_found';
  END IF;
  IF p_load_id IS NOT NULL THEN
    SELECT l.poster_account_id, l.status INTO v_poster, v_status
    FROM public.freight_loads l WHERE l.id = p_load_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'load_not_found';
    END IF;
    IF v_poster = v_uid THEN
      RAISE EXCEPTION 'cannot_chat_own_post';
    END IF;
    IF v_status <> 'POSTED' THEN
      RAISE EXCEPTION 'load_not_open';
    END IF;
    IF NOT public.freight_acct_load_visible_to(p_load_id, v_uid) THEN
      RAISE EXCEPTION 'not_visible';
    END IF;
  ELSE
    SELECT vp.carrier_account_id, vp.status, vp.available_to
      INTO v_poster, v_status, v_available_to
    FROM public.freight_vehicle_posts vp WHERE vp.id = p_vehicle_post_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'post_not_found';
    END IF;
    IF v_poster = v_uid THEN
      RAISE EXCEPTION 'cannot_chat_own_post';
    END IF;
    IF v_status <> 'OPEN' OR v_available_to < now() THEN
      RAISE EXCEPTION 'post_not_open';
    END IF;
  END IF;
  INSERT INTO public.freight_post_conversations
    (load_id, vehicle_post_id, poster_account_id, initiator_account_id)
  VALUES (p_load_id, p_vehicle_post_id, v_poster, v_uid)
  ON CONFLICT DO NOTHING
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN
    SELECT * INTO v_row FROM public.freight_post_conversations c
    WHERE c.initiator_account_id = v_uid
      AND ((p_load_id IS NOT NULL AND c.load_id = p_load_id)
        OR (p_vehicle_post_id IS NOT NULL AND c.vehicle_post_id = p_vehicle_post_id));
  END IF;
  RETURN v_row;
END;
$$;

/**
 * Gửi một tin nhắn vào hội thoại (chỉ hai phía). Bài đăng đóng/hết
 * hạn sau khi hội thoại đã mở KHÔNG chặn gửi — trao đổi đang dở vẫn
 * đi tiếp tới chốt chuyến; chỉ việc MỞ hội thoại mới có guard bài.
 * Mã lỗi: conversation_not_found, not_party, message_required,
 * message_too_long.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_send_post_message(
  p_conversation_id uuid, p_body text
)
RETURNS public.freight_post_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_body text := btrim(COALESCE(p_body, ''));
  v_conv public.freight_post_conversations;
  v_row public.freight_post_messages;
BEGIN
  IF v_body = '' THEN
    RAISE EXCEPTION 'message_required';
  END IF;
  IF char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'message_too_long';
  END IF;
  SELECT * INTO v_conv FROM public.freight_post_conversations
  WHERE id = p_conversation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation_not_found';
  END IF;
  IF v_conv.poster_account_id <> v_uid AND v_conv.initiator_account_id <> v_uid THEN
    RAISE EXCEPTION 'not_party';
  END IF;
  INSERT INTO public.freight_post_messages (conversation_id, sender_account_id, body)
  VALUES (p_conversation_id, v_uid, v_body)
  RETURNING * INTO v_row;
  UPDATE public.freight_post_conversations
  SET last_message_at = v_row.created_at
  WHERE id = p_conversation_id;
  RETURN v_row;
END;
$$;

/**
 * Đánh dấu hội thoại đã đọc tới hiện tại (phía người gọi).
 * Mã lỗi: conversation_not_found, not_party.
 */
CREATE OR REPLACE FUNCTION public.freight_acct_mark_post_conversation_read(
  p_conversation_id uuid
)
RETURNS public.freight_post_conversations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public.freight_require_uid();
  v_row public.freight_post_conversations;
BEGIN
  UPDATE public.freight_post_conversations c
  SET poster_last_read_at = CASE WHEN c.poster_account_id = v_uid THEN now() ELSE c.poster_last_read_at END,
      initiator_last_read_at = CASE WHEN c.initiator_account_id = v_uid THEN now() ELSE c.initiator_last_read_at END
  WHERE c.id = p_conversation_id
    AND (c.poster_account_id = v_uid OR c.initiator_account_id = v_uid)
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.freight_post_conversations c2 WHERE c2.id = p_conversation_id) THEN
      RAISE EXCEPTION 'not_party';
    END IF;
    RAISE EXCEPTION 'conversation_not_found';
  END IF;
  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.freight_acct_open_post_conversation(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_send_post_message(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.freight_acct_mark_post_conversation_read(uuid) TO authenticated;

-- Realtime cho tin nhắn chat tin đăng (guarded như Phần 10/11).
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.freight_post_messages;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Khong them duoc bang freight_post_messages vao publication supabase_realtime (%). Kiem tra thu cong neu can Realtime.', SQLERRM;
END;
$$;

-- =====================================================================
-- KIỂM CHỨNG SAU KHI ÁP (chạy tay trong SQL Editor):
--
-- 1) Các bảng/view freight_* đã tồn tại (kỳ vọng 19 bảng + 3 view,
--    gồm freight_bids + freight_bid_history của T2, pod_records +
--    freight_records của T3, freight_reviews +
--    freight_driver_locations của T4, freight_vehicle_posts +
--    view freight_vehicle_posts_feed của UI-3, freight_post_
--    conversations + freight_post_messages + view
--    freight_post_conversations_mine của mục 12):
--    SELECT table_name, table_type FROM information_schema.tables
--    WHERE table_schema = 'public' AND table_name LIKE 'freight%'
--    ORDER BY table_name;
--
-- 2) RLS đã bật cho mọi bảng freight_:
--    SELECT relname, relrowsecurity FROM pg_class
--    WHERE relname LIKE 'freight%' AND relkind = 'r' ORDER BY relname;
--
-- 3) RPC freight_acct_* đã có (12 RPC nghiệp vụ R1 + 6 RPC/helper T2:
--    place_bid, update_bid, withdraw_bid, reject_bid, accept_bid,
--    expire_stale — chưa kể các helper freight_acct_is_linked,
--    freight_acct_my_linked_ids, freight_acct_shares_group,
--    freight_acct_actor_side, freight_acct_load_visible_to,
--    freight_acct_can_see_bid, freight_acct_expire_bids):
--    SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public' AND proname LIKE 'freight_acct%' ORDER BY proname;
--
-- 3b) Cột T2 đã có: freight_loads.open_for_bids + freight_bookings.bid_id:
--    SELECT table_name, column_name FROM information_schema.columns
--    WHERE table_schema = 'public'
--      AND (table_name, column_name) IN (('freight_loads','open_for_bids'),
--                                        ('freight_bookings','bid_id'));
--
-- 3c) T3: cột tracking trên freight_bookings + bucket pod-documents:
--    SELECT column_name FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'freight_bookings'
--      AND column_name LIKE 'tracking%';
--    SELECT id, public FROM storage.buckets WHERE id = 'pod-documents';
--
-- 3d) T4: hai bảng mới + RPC đánh giá/vị trí:
--    SELECT table_name FROM information_schema.tables
--    WHERE table_schema = 'public'
--      AND table_name IN ('freight_reviews', 'freight_driver_locations');
--    SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND proname IN ('freight_acct_create_review', 'freight_acct_ping_location');
--
-- 3e) UI-3: bảng + view feed xe trống + 2 RPC ghi:
--    SELECT table_name, table_type FROM information_schema.tables
--    WHERE table_schema = 'public'
--      AND table_name IN ('freight_vehicle_posts', 'freight_vehicle_posts_feed');
--    SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND proname IN ('freight_acct_create_vehicle_post',
--                      'freight_acct_close_vehicle_post');
--    Feed rút gọn KHÔNG được chứa SĐT — kiểm cột của view:
--    SELECT column_name FROM information_schema.columns
--    WHERE table_schema = 'public'
--      AND table_name = 'freight_vehicle_posts_feed' ORDER BY ordinal_position;
--
-- 3f) Mục 12: bảng chat tin đăng + view danh sách hội thoại + 3 RPC:
--    SELECT table_name, table_type FROM information_schema.tables
--    WHERE table_schema = 'public'
--      AND table_name IN ('freight_post_conversations',
--                         'freight_post_messages',
--                         'freight_post_conversations_mine');
--    SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND proname IN ('freight_acct_open_post_conversation',
--                      'freight_acct_send_post_message',
--                      'freight_acct_mark_post_conversation_read',
--                      'freight_acct_post_chat_party');
--
-- 4) Thử luồng bằng 2 tài khoản test thật (khớp kịch bản nghiệm thu
--    trong huong-dan-reset-va-cai-lai-freight.md):
--    - Tài khoản A: mở app -> Tìm xe & chuyến -> đăng ký hồ sơ (chủ kho
--      + vận tải), thêm kho, thêm xe/tài xế.
--    - Tài khoản B: đăng ký hồ sơ vận tải; A và B kết nối (mời -> chấp
--      nhận) ở tab Kết nối.
--    - A đăng tải (PUBLIC hoặc NETWORK) -> B thấy ở "Tìm xe / Tải";
--      A chỉ định B -> B xác nhận -> BOOKED; B bấm các mốc tới DELIVERED;
--      A xác nhận hoàn thành -> COMPLETED. Nếu tải gắn order_id, kiểm
--      tra orders.status đã tiến tương ứng và order_events có dòng
--      type 'freight_status'.
--
-- ---------------------------------------------------------------------
-- ĐỐI CHIẾU CLIENT <-> MIGRATION (grep src/ tại thời điểm viết file):
--   Bảng/view client đọc-ghi qua PostgREST (freightAccount.ts,
--   freight.ts, features/freight/*):
--     freight_account_profiles  -> mục 2 + RLS mục 5          [CO]
--     freight_my_warehouses     -> mục 2 + RLS mục 5          [CO]
--     freight_my_vehicles       -> mục 2 + RLS mục 5          [CO]
--     freight_my_drivers        -> mục 2 + RLS mục 5          [CO]
--     freight_my_routes         -> mục 2 + RLS mục 5          [CO]
--     freight_account_links     -> mục 2 + RLS mục 5          [CO]
--     freight_loads             -> mục 3 + RLS mục 5          [CO]
--     freight_bookings          -> mục 3 + RLS mục 5          [CO]
--     freight_booking_events    -> mục 3 + RLS mục 5          [CO]
--     freight_load_groups       -> mục 3 + RLS mục 5          [CO]
--     freight_loads_discover    -> view mục 6 (có open_for_bids) [CO]
--     freight_bids              -> mục 8 + RLS mục 8 (T2)     [CO]
--     freight_bid_history       -> mục 8 + RLS mục 8 (T2)     [CO]
--     pod_records               -> mục 9 + RLS mục 9 (T3)     [CO]
--     freight_records           -> mục 9 + RLS mục 9 (T3)     [CO]
--     bucket 'pod-documents'    -> storage mục 9 (T3)         [CO]
--     freight_reviews           -> mục 10 + RLS mục 10 (T4)   [CO]
--     freight_driver_locations  -> mục 10 + RLS mục 10 (T4)   [CO]
--     freight_vehicle_posts     -> mục 11 + RLS mục 11 (UI-3) [CO]
--     freight_vehicle_posts_feed -> view mục 11 (UI-3)       [CO]
--     freight_post_conversations -> mục 12 + RLS mục 12       [CO]
--     freight_post_messages     -> mục 12 + RLS mục 12        [CO]
--     freight_post_conversations_mine -> view mục 12          [CO]
--   RPC client gọi (freightAccount.ts):
--     freight_acct_upsert_profile, freight_acct_invite_link,
--     freight_acct_respond_link, freight_acct_create_load,
--     freight_acct_cancel_load, freight_acct_share_load_to_group,
--     freight_acct_unshare_load, freight_acct_assign_booking,
--     freight_acct_respond_booking, freight_acct_assign_vehicle_driver,
--     freight_acct_advance_booking, freight_acct_cancel_booking
--       -> tất cả có ở mục 7 kèm GRANT EXECUTE.            [DU 12/12]
--     freight_acct_place_bid, freight_acct_update_bid,
--     freight_acct_withdraw_bid, freight_acct_reject_bid,
--     freight_acct_accept_bid, freight_acct_expire_stale
--       -> tất cả có ở mục 8 kèm GRANT EXECUTE.             [DU 6/6]
--     freight_acct_submit_pod, freight_acct_confirm_pod,
--     freight_acct_reject_pod, freight_acct_complete_booking,
--     freight_acct_create_tracking_link,
--     freight_acct_revoke_tracking_link,
--     freight_acct_get_or_create_freight_record,
--     freight_acct_propose_extra_fee, freight_acct_confirm_extra_fee,
--     freight_acct_remove_extra_fee, freight_acct_mark_paid,
--     freight_acct_confirm_payment, freight_acct_dispute_record
--       -> tất cả có ở mục 9 kèm GRANT EXECUTE.            [DU 13/13]
--     freight_public_tracking (trang #/track/<token>, gọi bằng
--     anon key khi chưa đăng nhập)
--       -> mục 9, GRANT EXECUTE cho anon + authenticated.   [CO]
--     freight_acct_create_review, freight_acct_ping_location
--       -> mục 10 kèm GRANT EXECUTE.                        [DU 2/2]
--     freight_acct_create_vehicle_post,
--     freight_acct_close_vehicle_post
--       -> mục 11 kèm GRANT EXECUTE.                        [DU 2/2]
--     freight_acct_open_post_conversation,
--     freight_acct_send_post_message,
--     freight_acct_mark_post_conversation_read
--       -> mục 12 kèm GRANT EXECUTE.                        [DU 3/3]
--   Client KHÔNG còn tham chiếu: freight_org_profiles,
--   freight_carrier_profiles, freight_warehouse_profiles,
--   freight_vehicles, freight_drivers, freight_service_routes,
--   freight_org_links, freight_loads_public và mọi RPC group
--   freight_* của T1 (freight_create_load, freight_assign_booking...)
--   -> các đối tượng đó KHÔNG được tạo trong bản sạch này.
--
-- ROLLBACK: chạy supabase/reset_freight.sql (xoá sạch freight_*, không
-- đụng dữ liệu app) — freight quay về trạng thái chưa cài.
-- =====================================================================
