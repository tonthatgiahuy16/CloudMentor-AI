const percent = new Intl.NumberFormat('vi-VN', {
  style: 'percent',
  maximumFractionDigits: 2,
  roundingMode: 'trunc',
})

export const DEMO_REFERENCE_THRESHOLD = 0.8

export function formatScore(score: number): string {
  return percent.format(score)
}

/**
 * Ngưỡng tham chiếu demo phía frontend (80%).
 * Chỉ dùng để gợi ý ôn tập, không phải kết luận tuân thủ pháp lý hay đánh giá nhân sự.
 */
export function hasPassed(score: number): boolean {
  return score >= DEMO_REFERENCE_THRESHOLD
}
