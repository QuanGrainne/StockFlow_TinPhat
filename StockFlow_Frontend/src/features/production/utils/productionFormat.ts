// src/features/production/utils/productionFormat.ts
// Định dạng số lượng / ngày và nhãn trạng thái dùng chung trong module Sản xuất.

import { decimalTextExceeds, guardDecimalInput } from '@/lib/utils/decimalInput';
import type { ProductionOrderStatus } from '../types';

/** Số lượng: tối đa 2 chữ số thập phân (khớp numeric(18,2) của tồn kho) */
export const fmtQty = (n: number | null | undefined): string =>
  (n ?? 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

/** Định mức: tối đa 4 chữ số thập phân (numeric(18,4)) */
export const fmtNorm = (n: number | null | undefined): string =>
  (n ?? 0).toLocaleString('vi-VN', { maximumFractionDigits: 4 });

export const fmtPercent = (n: number | null | undefined): string =>
  `${(n ?? 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`;

export function fmtDateTime(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtDate(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** yyyy-MM-dd theo giờ máy người dùng (dùng cho ô ngày) */
export function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Chuyển chuỗi người dùng nhập (dấu phẩy hoặc chấm thập phân) thành số; rỗng / sai → NaN */
export function parseQty(value: string): number {
  const s = value.trim().replace(/\s/g, '').replace(',', '.');
  if (!s) return NaN;
  return Number(s);
}

/**
 * Chặn ký tự ngay lúc gõ / dán ở ô số lượng, định mức, tỷ lệ của các màn sản xuất (chỉ nhận số, tối đa 10^12).
 * 'quantity' (SL thành phẩm) chỉ số nguyên; định mức 4 chữ số thập phân; tỷ lệ, 'computed' và
 * 'material' (SL nguyên vật liệu xuất kho, VD 0,2 Kg) tối đa 2 chữ số thập phân.
 */
type QtyKind = 'quantity' | 'norm' | 'rate' | 'computed' | 'material';

export function validQtyText(value: string, kind: QtyKind = 'quantity'): boolean {
  if (kind === 'quantity') return /^\d+$/.test(value) && !decimalTextExceeds(value);
  return /^\d*(?:[.,]\d*)?$/.test(value) && /\d/.test(value) && !/\s/.test(value)
    && (value.split(/[.,]/)[1]?.length ?? 0) <= (kind === 'norm' ? 4 : 2)
    && !decimalTextExceeds(value, kind === 'rate' ? '100' : undefined);
}

export function guardQtyInput(
  input: HTMLInputElement, previous: string, apply: (value: string) => void, kind: QtyKind = 'quantity'
): void {
  if (kind === 'quantity' && input.value !== '' && !validQtyText(input.value)) {
    input.value = previous;
    return;
  }
  if (/\s/.test(input.value)) {
    input.value = previous;
    return;
  }
  guardDecimalInput(input, previous, apply, {
    decimals: kind === 'norm' ? 4 : 2,
    maxDigits: kind === 'rate' ? '100' : undefined,
  });
}

// BR-31. Dùng số nguyên theo đơn vị 0,0001 để giữ đủ chữ số ở sát 10^12.
export function normUnits(text: string) {
  const [whole, fraction = ''] = text.split(/[.,]/);
  return BigInt(whole + fraction.padEnd(4, '0'));
}

function roundRatio(n: bigint, d: bigint) {
  return (n + d / BigInt(2)) / d;
}

function factor(planned: number, rate: number) {
  return BigInt(Math.round(planned * 100)) * BigInt(10000 + Math.round(rate * 100));
}

export function calcRequired(planned: number, norm: string, rate: number) {
  return Number(roundRatio(factor(planned, rate) * normUnits(norm), BigInt(100000000))) / 100;
}

export function calcNormFromRequired(planned: number, required: number, rate: number) {
  const denom = factor(planned, rate);
  if (denom <= BigInt(0)) return '0';
  const units = roundRatio(BigInt(Math.round(required * 100)) * BigInt(100000000), denom);
  return normText(units);
}

export function normText(units: bigint) {
  const digits = units.toString().padStart(5, '0');
  return digits.slice(0, -4) + '.' + digits.slice(-4);
}

export const ORDER_STATUS_LABEL: Record<ProductionOrderStatus, string> = {
  NOT_STARTED: 'Chưa bắt đầu',
  IN_PROGRESS: 'Đang sản xuất',
  COMPLETED: 'Hoàn thành',
  CANCELLED: 'Đã hủy',
};

export const ORDER_STATUS_CLS: Record<ProductionOrderStatus, string> = {
  NOT_STARTED: 'bg-[#e6f1fe] text-[#0070f4] border-[#0070f4]/25',
  IN_PROGRESS: 'bg-[#fffbeb] text-[#d97706] border-[#fde68a]',
  COMPLETED: 'bg-[#e6f8ec] text-[#16a34a] border-[#bbf7d0]',
  CANCELLED: 'bg-[#fef2f2] text-[#fb2c36] border-[#fecaca]',
};

export const ALL_ORDER_STATUSES: ProductionOrderStatus[] = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];

/** Lỗi API → thông báo hiển thị */
export const errorText = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

// ─── Số thành phẩm làm được từ NVL đã xuất (khớp ProductionPolicy.ProducibleFromIssued + FinishedGoodsRules.ProducibleAsync) ───

/** Dòng NVL tối thiểu để tính (ProductionMaterial có đủ các trường này) */
export interface ProducibleMaterial {
  requirementId: number;
  productionOrderItemId?: number | null;
  requiredQty: number;
  issuedQty: number;
}

/**
 * Số thành phẩm tối đa sản xuất được từ NVL đã xuất: nhỏ nhất của (SL kế hoạch × đã xuất ÷ nhu cầu) trên các NVL
 * của thành phẩm (NVL dùng chung của lệnh cũng tính), làm tròn XUỐNG 2 số lẻ. Null = thiếu định mức hoặc nhu cầu không hợp lệ.
 * - itemId: dòng thành phẩm của lệnh nhiều thành phẩm; null / 0 = lệnh 1 thành phẩm (lấy mọi NVL).
 * - extraIssued: lượng sắp xuất thêm theo requirementId (xem trước trong hộp Xuất NVL).
 */
export function producibleFromIssued(
  materials: ProducibleMaterial[],
  plannedQty: number,
  itemId: number | null,
  extraIssued?: Record<number, number>,
  multiItem = false
): number | null {
  const relevant = materials.filter(
    (m) => !itemId || m.productionOrderItemId === itemId || m.productionOrderItemId == null
  );
  if (!relevant.length || relevant.some((m) => !(m.requiredQty > 0)) ||
      (multiItem && !relevant.some((m) => m.productionOrderItemId === itemId))) return null;
  if (plannedQty <= 0) return 0;
  return Math.min(
    ...relevant.map((m) => {
      const issued = m.issuedQty + (extraIssued?.[m.requirementId] ?? 0);
      return issued <= 0 ? 0 : Math.floor(((plannedQty * issued) / m.requiredQty) * 100 + 1e-9) / 100;
    })
  );
}

/** Đã sản xuất (đạt + lỗi) của 1 thành phẩm theo các phiếu nhập thành phẩm của lệnh */
export function producedSoFar(
  receipts: { productId: number; acceptedQuantity: number; defectQuantity: number }[],
  productId: number
): number {
  return receipts.filter((r) => r.productId === productId).reduce((s, r) => s + r.acceptedQuantity + r.defectQuantity, 0);
}
