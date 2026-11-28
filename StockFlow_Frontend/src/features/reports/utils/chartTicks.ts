// src/features/reports/utils/chartTicks.ts
// Mốc trục biểu đồ: chia đúng `intervals` khoảng bằng nhau, bước là số "đẹp" (1; 2; 2,5; 5 × 10^n),
// trục luôn chứa 0 và đủ chứa giá trị nhỏ nhất / lớn nhất. Giá trị lớn hơn thì bước tự tăng.

const NICE = [1, 2, 2.5, 5, 10];

/** Số "đẹp" nhỏ nhất ≥ value */
function niceCeil(value: number): number {
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  return (NICE.find((m) => m * magnitude >= value - 1e-9) ?? 10) * magnitude;
}

/** Trả về intervals + 1 mốc, từ mốc đầu (≤ 0) đến mốc cuối (≥ max) */
export function fixedTicks(min: number, max: number, intervals: number): number[] {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (lo === hi) return Array.from({ length: intervals + 1 }, (_, i) => i);
  let step = niceCeil((hi - lo) / intervals);
  // Làm tròn mốc đầu xuống bội của bước có thể làm mốc cuối thiếu → tăng bước tới khi đủ chứa
  for (let guard = 0; guard < 20; guard++) {
    const start = Math.floor(lo / step) * step;
    if (start + step * intervals >= hi - 1e-9) {
      return Array.from({ length: intervals + 1 }, (_, i) => Math.round((start + step * i) * 100) / 100);
    }
    step = niceCeil(step * 1.0001);
  }
  return Array.from({ length: intervals + 1 }, (_, i) => lo + ((hi - lo) * i) / intervals);
}
