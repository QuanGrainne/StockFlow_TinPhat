// src/features/production/utils/productionFormat.ts
// Định dạng số lượng / ngày và nhãn trạng thái dùng chung trong module Sản xuất.

import { MAX_QUANTITY_DIGITS, digitStringExceeds } from '@/lib/utils/money';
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
 * Chuỗi số lượng đang gõ đã vượt mốc số lượng chung 10^12 hay chưa.
 * Ô ở các màn Xuất NVL / Nhập thành phẩm / Định mức nhập số trơn (không có dấu phân cách nghìn),
 * dấu ',' hoặc '.' là phần thập phân — khác ô của Kế hoạch vốn đọc kiểu Việt ("1.000,5").
 * So sánh bằng chuỗi chữ số, không qua Number, để không mất độ chính xác với số lớn.
 * Đúng bằng mốc thì cho qua; thêm phần thập phân khác 0 là vượt.
 */
export function qtyExceedsMax(text: string): boolean {
  const s = text.trim().replace(/\s/g, '').replace(',', '.');
  const dot = s.indexOf('.');
  const integerDigits = (dot >= 0 ? s.slice(0, dot) : s).replace(/\D/g, '');
  const decimals = dot >= 0 ? s.slice(dot + 1) : '';
  if (digitStringExceeds(integerDigits, MAX_QUANTITY_DIGITS)) return true;
  return integerDigits.replace(/^0+(?=\d)/, '') === MAX_QUANTITY_DIGITS && /[1-9]/.test(decimals);
}

/** Chuỗi số lượng hợp lệ khi đang gõ: chỉ chữ số, tối đa một dấu thập phân ',' hoặc '.' (cho phép rỗng, "5," dở dang) */
const QTY_TYPING_RE = /^\d*([.,]\d*)?$/;

/**
 * Chặn ký tự ngay lúc gõ / dán ở ô số lượng của các màn sản xuất: có ký tự không phải số
 * (chữ cái, dấu trừ, ký hiệu, dấu thập phân thứ hai) hoặc vượt mốc 10^12 thì khôi phục
 * chuỗi cũ vào input và đặt lại con trỏ ngay trước ký tự vừa gõ, không gọi `apply`.
 * Cùng cơ chế với `guardNumericKeystroke` của `lib/utils/money.ts`, nhưng giữ nguyên CHUỖI người
 * dùng đang gõ (ô ở đây là ô text có thể đang dở dang) thay vì định dạng lại theo số.
 */
export function guardQtyInput(input: HTMLInputElement, previous: string, apply: (value: string) => void): void {
  const next = input.value;
  if (QTY_TYPING_RE.test(next.replace(/\s/g, '')) && !qtyExceedsMax(next)) {
    apply(next);
    return;
  }
  const caret = Math.max(0, (input.selectionStart ?? next.length) - 1);
  input.value = previous;
  requestAnimationFrame(() => {
    try {
      input.setSelectionRange(caret, caret);
    } catch {
      /* input có thể đã unmount */
    }
  });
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
 * của thành phẩm (NVL dùng chung của lệnh cũng tính), làm tròn XUỐNG 2 số lẻ. Null = không có NVL nào (không giới hạn).
 * - itemId: dòng thành phẩm của lệnh nhiều thành phẩm; null / 0 = lệnh 1 thành phẩm (lấy mọi NVL).
 * - extraIssued: lượng sắp xuất thêm theo requirementId (xem trước trong hộp Xuất NVL).
 */
export function producibleFromIssued(
  materials: ProducibleMaterial[],
  plannedQty: number,
  itemId: number | null,
  extraIssued?: Record<number, number>
): number | null {
  const relevant = materials.filter(
    (m) => m.requiredQty > 0 && (!itemId || m.productionOrderItemId === itemId || m.productionOrderItemId == null)
  );
  if (relevant.length === 0 || plannedQty <= 0) return relevant.length === 0 ? null : 0;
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
