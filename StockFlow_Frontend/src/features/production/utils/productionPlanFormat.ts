// src/features/production/utils/productionPlanFormat.ts
// Nhãn trạng thái, thông báo lỗi và kiểm tra form của Kế hoạch sản xuất.
// Luật kiểm tra khớp SaveProductionPlanRequestValidator (backend) để báo lỗi ngay trên form;
// backend vẫn kiểm lại và là nơi quyết định.

import { MAX_QUANTITY, MAX_QUANTITY_DIGITS, digitStringExceeds } from '@/lib/utils/money';
import type { WarehouseItem } from '@/lib/warehouse/useActiveWarehouse';
import type { ProductionPlanStatus } from '../types';

/**
 * Kho dùng để so tồn nguyên vật liệu của kế hoạch: kho xuất NVL của kế hoạch, để người lập và người duyệt thấy cùng một kết quả.
 * Kế hoạch cũ (chưa có kho xuất NVL) hoặc người xem không có quyền kho đó → dùng kho làm việc.
 */
export function planStockWarehouseId(
  planWarehouseId: number | null | undefined,
  warehouses: WarehouseItem[],
  workingWarehouseId: number | null
): number | null {
  if (planWarehouseId && warehouses.some((w) => w.warehouseId === planWarehouseId)) return planWarehouseId;
  return workingWarehouseId;
}

export const PLAN_STATUS_LABEL: Record<ProductionPlanStatus, string> = {
  DRAFT: 'Nháp',
  PENDING_APPROVAL: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Bị từ chối',
  CLOSED: 'Đã đóng',
  CANCELLED: 'Đã hủy',
};

export const PLAN_STATUS_CLS: Record<ProductionPlanStatus, string> = {
  DRAFT: 'bg-slate-50 text-slate-600 border-slate-200',
  PENDING_APPROVAL: 'bg-[#fffbeb] text-[#d97706] border-[#fde68a]',
  APPROVED: 'bg-[#e6f1fe] text-[#0070f4] border-[#0070f4]/25',
  REJECTED: 'bg-[#fef2f2] text-[#fb2c36] border-[#fecaca]',
  CLOSED: 'bg-[#e6f8ec] text-[#16a34a] border-[#bbf7d0]',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-300',
};

export const PLAN_STATUS_OPTIONS: { value: ProductionPlanStatus; label: string }[] = (
  Object.keys(PLAN_STATUS_LABEL) as ProductionPlanStatus[]
).map((value) => ({ value, label: PLAN_STATUS_LABEL[value] }));

export const PLAN_NAME_MAX = 150;
/** Bắt đầu hiện số ký tự còn lại, để người dùng biết trước khi chạm trần thay vì bị cắt âm thầm */
export const PLAN_NAME_COUNTER_FROM = PLAN_NAME_MAX - 20;
export const PLAN_NOTES_MAX = 500;
export const PLAN_REASON_MAX = 200;
/** Q-V7: số lượng kế hoạch tối đa mỗi dòng — dùng thẳng mốc SL chung 10^12 (khớp ProductionPlanRules.MaxPlannedQuantity) */
export const PLAN_MAX_QTY = MAX_QUANTITY;
/** Q-V8: khoảng ngày hợp lệ (năm 2000 – 2100) */
export const PLAN_MIN_DATE = '2000-01-01';
export const PLAN_MAX_DATE = '2100-12-31';
/** Khoảng cách tối đa giữa ngày đầu và ngày cuối kỳ (khớp ProductionPlanRules.MaxPeriodDays = cửa sổ MRP) */
export const PLAN_MAX_PERIOD_DAYS = 366;
/** Số dòng thành phẩm tối đa một kế hoạch (khớp ProductionPlanRules.MaxItemCount) */
export const PLAN_MAX_ITEMS = 200;
/** Q-V2: loại hàng được đưa vào kế hoạch */
export const PLAN_PRODUCT_TYPES = ['FINISHED', 'SEMI_FINISHED'];
export const PAST_PERIOD_NOTE_REQUIRED = 'Kỳ kế hoạch đã kết thúc trước hôm nay. Vui lòng ghi lý do vào ô Ghi chú.';

interface ApiErrorShape {
  response?: { errors?: Record<string, string[] | string> };
}

/**
 * Lỗi API → thông báo. Lỗi validation (400 VALIDATION_FAILED) ghép thông báo chi tiết.
 * Lỗi đọc JSON của ASP.NET (khóa "$.field" / "request", tiếng Anh) đổi thành thông báo tiếng Việt (V-11).
 */
export function planErrorText(err: unknown, fallback: string): string {
  const base = err instanceof Error && err.message ? err.message : fallback;
  const errors = (err as ApiErrorShape | null)?.response?.errors;
  if (!errors) return base;
  const details: string[] = [];
  for (const [key, value] of Object.entries(errors)) {
    if (key.startsWith('$') || key === 'request') {
      details.push('Dữ liệu ngày hoặc số không đúng định dạng.');
      continue;
    }
    details.push(...(Array.isArray(value) ? value : [value]));
  }
  const unique = Array.from(new Set(details.filter(Boolean)));
  return unique.length > 0 ? unique.join(' ') : base;
}

/** dd/MM/yyyy từ chuỗi yyyy-MM-dd (không đổi múi giờ) */
export function fmtDateOnly(value?: string | null): string {
  if (!value) return '';
  const [y, m, d] = value.slice(0, 10).split('-');
  return y && m && d ? `${d}/${m}/${y}` : value;
}

export const isDateInRange = (iso: string): boolean => iso >= PLAN_MIN_DATE && iso <= PLAN_MAX_DATE;

/** Cho phép gõ dở nhóm nghìn và phần thập phân. parsePlanQty kiểm tra lại khi lưu. */
export function allowPlanQtyInput(text: string): boolean {
  if (text === '') return true;
  const plain = /^\d+(?:[.,]\d{0,2})?$/;
  const grouping = /^\d{1,3}(?:\.\d{3})*\.\d{0,3}$/;
  const groupedDecimal = /^\d{1,3}(?:\.\d{3})+,\d{0,2}$/;
  return (plain.test(text) || grouping.test(text) || groupedDecimal.test(text)) && !planQtyExceedsMax(text);
}

export interface QtyParseResult {
  value: number;
  error: string | null;
  /** Giá trị đã hiểu, hiện dưới ô khi người dùng có gõ dấu chấm (dễ nhầm hàng nghìn / thập phân) */
  hint: string | null;
}

/**
 * Tách chuỗi số lượng đang gõ thành phần nguyên (đã bỏ dấu phân cách nghìn) và phần thập phân.
 * Phân biệt dấu thập phân đúng như parsePlanQty: dấu ',' ở bất kỳ đâu, hoặc dấu '.' đứng trước
 * 1–2 chữ số cuối chuỗi ('1000.5'). Dấu '.' trước đúng 3 chữ số là phân cách nghìn ('1.000').
 */
export function splitPlanQty(text: string): { integerDigits: string; decimals: string } {
  const s = text.replace(/\s/g, '');
  const commaAt = s.indexOf(',');
  const dotDecimal = commaAt < 0 ? /\.(\d{1,2})$/.exec(s) : null;
  if (commaAt >= 0) return { integerDigits: s.slice(0, commaAt).replace(/\D/g, ''), decimals: s.slice(commaAt + 1) };
  if (dotDecimal) {
    return { integerDigits: s.slice(0, s.length - dotDecimal[0].length).replace(/\D/g, ''), decimals: dotDecimal[1] };
  }
  return { integerDigits: s.replace(/\D/g, ''), decimals: '' };
}

/**
 * Chuỗi đang gõ đã vượt mốc số lượng 10^12 hay chưa — so sánh bằng chuỗi chữ số, không qua Number
 * để không mất độ chính xác với số lớn. Dùng để chặn ngay lúc gõ / dán, trước khi vào state.
 * Đúng bằng mốc thì cho qua, nhưng thêm phần thập phân khác 0 là vượt ('1.000.000.000.000,5').
 */
export function planQtyExceedsMax(text: string): boolean {
  const { integerDigits, decimals } = splitPlanQty(text);
  if (digitStringExceeds(integerDigits, MAX_QUANTITY_DIGITS)) return true;
  return integerDigits.replace(/^0+(?=\d)/, '') === MAX_QUANTITY_DIGITS && /[1-9]/.test(decimals);
}

/**
 * Đọc số lượng người dùng gõ theo kiểu Việt Nam (V-05):
 * - Dấu phẩy là phần thập phân: "10,5" → 10,5.
 * - Dấu chấm theo sau đúng 3 chữ số là phân cách hàng nghìn: "1.000" → 1000; "1.000,5" → 1000,5.
 * - Dấu chấm theo sau 1–2 chữ số là phần thập phân: "10.5" → 10,5.
 * - Không nhận khoảng trắng, số âm, ký hiệu khoa học (1e3), quá 2 chữ số thập phân,
 *   vượt mốc số lượng chung 1.000.000.000.000 (ô nhập đã chặn sẵn bằng planQtyExceedsMax).
 */
export function parsePlanQty(text: string): QtyParseResult {
  const s = text;
  if (!s) return { value: NaN, error: 'Vui lòng nhập số lượng.', hint: null };

  let normalized: string | null = null;
  if (/^\d+$/.test(s)) normalized = s;
  else if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) normalized = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+[.,]\d{1,2}$/.test(s)) normalized = s.replace(',', '.');

  if (normalized === null) {
    if (s.startsWith('-')) return { value: NaN, error: 'Số lượng phải lớn hơn 0.', hint: null };
    if (/^\d+([.,]\d+)?$/.test(s)) return { value: NaN, error: 'Số lượng có tối đa 2 chữ số thập phân.', hint: null };
    return {
      value: NaN,
      error: 'Số lượng không đúng định dạng. Dùng dấu phẩy cho phần thập phân, dấu chấm phân cách hàng nghìn (VD 1.000,5).',
      hint: null,
    };
  }

  const value = Number(normalized);
  const hint = s.includes('.') ? `Hiểu là: ${String(value).replace('.', ',')}` : null;
  if (!(value > 0)) return { value, error: 'Số lượng phải lớn hơn 0.', hint };
  if (value > PLAN_MAX_QTY) return { value, error: 'Số lượng tối đa 1.000.000.000.000.', hint };
  return { value, error: null, hint };
}

export interface PlanFormLine {
  productId: number;
  productCode: string;
  productName: string;
  unitName: string;
  hasActiveBom: boolean;
  quantityText: string;
  plannedStartDate: string;
  plannedEndDate: string;
  warehouseId: number | null;
  notes: string;
  /** Số đã lập lệnh (chỉ có khi sửa kế hoạch đã duyệt) */
  orderedQuantity: number;
  /** Dòng đã có trên kế hoạch đã lưu */
  existing: boolean;
}

export interface PlanFormState {
  planName: string;
  periodStart: string;
  periodEnd: string;
  notes: string;
  lines: PlanFormLine[];
}

/** Lỗi theo ô: khóa 'planName' | 'period' | 'notes' | 'lines' | `line:<productId>` */
export type PlanFormErrors = Record<string, string>;

/** Kỳ kế hoạch kết thúc trước hôm nay (Q-V1) */
export const isPastPeriod = (periodEnd: string, today: string): boolean => !!periodEnd && periodEnd < today;

/** Số ngày giữa hai mốc ISO (yyyy-mm-dd); cả hai đều là nửa đêm UTC nên phép trừ ra số nguyên */
const daysBetween = (fromIso: string, toIso: string): number =>
  Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);

/** Kỳ kế hoạch dài quá cửa sổ tính của MRP thì phần ngoài cửa sổ không được tính nhu cầu NVL */
export const isPeriodTooLong = (periodStart: string, periodEnd: string): boolean =>
  !!periodStart && !!periodEnd && daysBetween(periodStart, periodEnd) > PLAN_MAX_PERIOD_DAYS;

export function validatePlanForm(form: PlanFormState, limited: boolean, today: string): PlanFormErrors {
  const errors: PlanFormErrors = {};
  const name = form.planName.trim();
  if (!name) errors.planName = 'Vui lòng nhập tên kế hoạch.';
  else if (name.length > PLAN_NAME_MAX) errors.planName = 'Tên kế hoạch tối đa 150 ký tự.';

  if (!form.periodStart || !form.periodEnd) errors.period = 'Vui lòng chọn kỳ kế hoạch.';
  else if (!isDateInRange(form.periodStart) || !isDateInRange(form.periodEnd)) errors.period = 'Ngày phải nằm trong khoảng năm 2000 – 2100.';
  else if (form.periodStart > form.periodEnd) errors.period = 'Ngày kết thúc kỳ kế hoạch không được trước ngày bắt đầu.';
  else if (isPeriodTooLong(form.periodStart, form.periodEnd)) {
    errors.period =
      `Ngày đầu và ngày cuối kỳ cách nhau tối đa ${PLAN_MAX_PERIOD_DAYS} ngày, bằng cửa sổ tính MRP. `
      + 'Kỳ dài hơn thì phần ngoài cửa sổ không được MRP tính nhu cầu nguyên vật liệu.';
  }

  const notes = form.notes.trim();
  if (notes.length > PLAN_NOTES_MAX) errors.notes = 'Ghi chú tối đa 500 ký tự.';
  else if (isPastPeriod(form.periodEnd, today) && !notes) errors.notes = PAST_PERIOD_NOTE_REQUIRED;

  if (form.lines.length === 0) errors.lines = 'Kế hoạch phải có ít nhất một thành phẩm.';
  else if (form.lines.length > PLAN_MAX_ITEMS) {
    errors.lines = `Một kế hoạch tối đa ${PLAN_MAX_ITEMS} dòng thành phẩm. Vui lòng tách thành nhiều kế hoạch.`;
  }

  for (const l of form.lines) {
    const key = `line:${l.productId}`;
    const qty = parsePlanQty(l.quantityText);
    if (qty.error) {
      errors[key] = qty.error;
    } else if (limited && qty.value < l.orderedQuantity) {
      errors[key] = `Số lượng không được thấp hơn số đã lập lệnh (${l.orderedQuantity.toLocaleString('vi-VN')}).`;
    } else if (!l.plannedStartDate || !l.plannedEndDate) {
      errors[key] = 'Vui lòng chọn ngày bắt đầu và kết thúc.';
    } else if (!isDateInRange(l.plannedStartDate) || !isDateInRange(l.plannedEndDate)) {
      errors[key] = 'Ngày phải nằm trong khoảng năm 2000 – 2100.';
    } else if (l.plannedStartDate > l.plannedEndDate) {
      errors[key] = 'Ngày kết thúc của dòng không được trước ngày bắt đầu.';
    } else if (form.periodStart && form.periodEnd && (l.plannedStartDate < form.periodStart || l.plannedEndDate > form.periodEnd)) {
      errors[key] = 'Thời gian của dòng phải nằm trong kỳ kế hoạch.';
    } else if (l.warehouseId == null) {
      errors[key] = 'Vui lòng chọn kho nhận thành phẩm.';
    } else if (l.notes.trim().length > PLAN_NOTES_MAX) {
      errors[key] = 'Ghi chú dòng tối đa 500 ký tự.';
    } else if (limited && !l.existing && !l.hasActiveBom) {
      errors[key] = 'Thành phẩm chưa có BOM đang áp dụng, không thêm được vào kế hoạch đã duyệt.';
    }
  }
  return errors;
}

/** Mã yêu cầu chống tạo trùng (Q-V6) */
export function newClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
