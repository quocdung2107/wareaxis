// Đánh giá tham khảo hai phía (freight_reviews) — logic thuần, không
// DB. T4 của Bản A (thiet-ke-lop-trung-gian-giao-tiep-v1.md mục T4 +
// đối tượng 12): sau chuyến COMPLETED, hai phía chấm sao + nhận xét
// lẫn nhau. THUẦN THAM KHẢO: không tổng hợp điểm vào hồ sơ, không
// dùng để chặn/lọc/sắp xếp — điểm trung bình chỉ tính lúc HIỂN THỊ từ
// các dòng reviews. Mỗi phía 1 đánh giá/chuyến, không sửa/xoá ở bản
// này. Guard khớp RPC freight_acct_create_review của migration.

export interface ReviewLike {
  stars: number
}

/** Điểm trung bình (null khi chưa có đánh giá nào). */
export function averageStars(reviews: readonly ReviewLike[]): number | null {
  if (reviews.length === 0) return null
  return reviews.reduce((sum, r) => sum + r.stars, 0) / reviews.length
}

/** Làm tròn 1 chữ số thập phân, hiển thị kiểu Việt (dấu phẩy). */
export function formatStars(avg: number): string {
  return (Math.round(avg * 10) / 10).toFixed(1).replace('.', ',')
}

/** Tóm tắt hiển thị trên hồ sơ/thư mục: "4,5★ (3 đánh giá)" hoặc "Chưa có đánh giá". */
export function formatRatingSummary(reviews: readonly ReviewLike[]): string {
  const avg = averageStars(reviews)
  if (avg === null) return 'Chưa có đánh giá'
  return `${formatStars(avg)}★ (${reviews.length} đánh giá)`
}

/** Chuỗi sao đầy/rỗng cho hiển thị gọn: ★★★★☆. */
export function starsText(stars: number): string {
  const full = Math.max(0, Math.min(5, Math.round(stars)))
  return '★'.repeat(full) + '☆'.repeat(5 - full)
}

/** Validate đầu vào đánh giá phía client (RPC kiểm lại cùng điều kiện). */
export function validateReviewInput(input: { stars: number }): string[] {
  const errs: string[] = []
  if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) errs.push('Số sao phải từ 1 đến 5.')
  return errs
}
