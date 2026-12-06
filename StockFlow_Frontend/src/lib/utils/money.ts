// src/lib/utils/money.ts
// Giới hạn và kiểm tra số tiền (VNĐ) — trùng MoneyLimits ở backend (Application/Common/MoneyLimits.cs).
// Kiểm ngay trên màn hình để báo trước khi gửi; backend vẫn kiểm lại.
//
// Phương án A (nhóm duyệt 07/12/2026):
//  - Đơn giá (giá bán, giá nhập, giá vốn, giá bảng giá, đơn giá dòng): tối đa 10^12.
//  - Thành tiền / tổng tiền (tổng chứng từ, thanh toán, công nợ, phí, giảm giá): tối đa 10^15.
// Cả hai mức đều nhỏ hơn Number.MAX_SAFE_INTEGER (~9×10^15) nên mọi giá trị HỢP LỆ đều biểu diễn chính xác bằng Number.
// Chuỗi người dùng gõ quá dài thì so sánh bằng BigInt (sẵn trong JS, không cần thêm thư viện) để không mất chính xác.

export const MAX_UNIT_PRICE = 1_000_000_000_000;
export const MAX_UNIT_PRICE_TEXT = '1.000.000.000.000 VNĐ';

export const MAX_TOTAL_AMOUNT = 1_000_000_000_000_000;
export const MAX_TOTAL_AMOUNT_TEXT = '1.000.000.000.000.000 VNĐ';

/** Hạn mức nợ khách hàng giữ mức riêng — trùng CustomerCreditPolicy.MaxCreditLimit ở backend */
export const MAX_CREDIT_LIMIT = 999_999_999_999;
export const MAX_CREDIT_LIMIT_TEXT = '999.999.999.999 đ';

/** Giữ tên cũ cho chỗ đang dùng: giới hạn tổng tiền một chứng từ */
export const MAX_DOCUMENT_AMOUNT = MAX_TOTAL_AMOUNT;
export const MAX_DOCUMENT_AMOUNT_TEXT = MAX_TOTAL_AMOUNT_TEXT;

export const UNIT_PRICE_TOO_LARGE_MESSAGE = `Đơn giá không được vượt quá ${MAX_UNIT_PRICE_TEXT}.`;
export const LINE_TOTAL_TOO_LARGE_MESSAGE = 'Thành tiền vượt quá giới hạn cho phép.';
export const INVALID_AMOUNT_MESSAGE = 'Vui lòng nhập số tiền hợp lệ.';

/**
 * Chuẩn hoá chuỗi tiền người dùng gõ (VNĐ, không có phần thập phân): bỏ dấu chấm / dấu cách phân cách nghìn
 * và số 0 ở đầu ("0000123" → "123", "000000" → "0"). Trả null nếu có ký tự không phải chữ số
 * (chữ cái, dấu âm, "NaN", "Infinity"...). Chuỗi rỗng → "".
 */
export function normalizeMoneyText(raw: string): string | null {
  const compact = raw.replace(/[.\s]/g, '');
  if (compact === '') return '';
  if (!/^\d+$/.test(compact)) return null;
  return compact.replace(/^0+(?=\d)/, '');
}

/** So chuỗi chữ số với giới hạn bằng BigInt (chính xác cả khi chuỗi rất dài) */
function digitsExceed(digits: string, max: number): boolean {
  return BigInt(digits) > BigInt(max);
}

/** Kiểm giá trị số (đã parse) so với giới hạn; NaN / Infinity / số âm → không hợp lệ */
function amountProblem(value: number | null | undefined, max: number): 'invalid' | 'too-large' | null {
  if (value == null) return null;
  if (!Number.isFinite(value) || value < 0) return 'invalid';
  return value > max ? 'too-large' : null;
}

/** Lỗi đơn giá (null = hợp lệ; bỏ trống cũng hợp lệ, màn hình tự quyết bắt buộc hay không) */
export function unitPriceError(value: number | null | undefined): string | null {
  const p = amountProblem(value, MAX_UNIT_PRICE);
  return p === 'invalid' ? INVALID_AMOUNT_MESSAGE : p === 'too-large' ? UNIT_PRICE_TOO_LARGE_MESSAGE : null;
}

/** Lỗi khoản tiền tổng hợp (thanh toán, phí, công nợ, giảm giá...) */
export function amountError(value: number | null | undefined, label = 'Số tiền'): string | null {
  const p = amountProblem(value, MAX_TOTAL_AMOUNT);
  return p === 'invalid'
    ? INVALID_AMOUNT_MESSAGE
    : p === 'too-large'
      ? `${label} không được vượt quá ${MAX_TOTAL_AMOUNT_TEXT}.`
      : null;
}

/** Lỗi thành tiền một dòng = SL × đơn giá */
export function lineTotalError(quantity: number, unitPrice: number): string | null {
  const line = Math.max(0, quantity || 0) * Math.max(0, unitPrice || 0);
  return line > MAX_TOTAL_AMOUNT ? LINE_TOTAL_TOO_LARGE_MESSAGE : null;
}

/** Lỗi đơn giá ở dạng chuỗi người dùng gõ (giữ chính xác với chuỗi dài) */
export function unitPriceTextError(raw: string): string | null {
  const digits = normalizeMoneyText(raw);
  if (digits === null) return INVALID_AMOUNT_MESSAGE;
  if (digits === '') return null;
  return digitsExceed(digits, MAX_UNIT_PRICE) ? UNIT_PRICE_TOO_LARGE_MESSAGE : null;
}

/** Lỗi khoản tiền ở dạng chuỗi người dùng gõ */
export function amountTextError(raw: string, label = 'Số tiền'): string | null {
  const digits = normalizeMoneyText(raw);
  if (digits === null) return INVALID_AMOUNT_MESSAGE;
  if (digits === '') return null;
  return digitsExceed(digits, MAX_TOTAL_AMOUNT) ? `${label} không được vượt quá ${MAX_TOTAL_AMOUNT_TEXT}.` : null;
}

/** Thông báo khi tổng tiền chứng từ vượt giới hạn (null = hợp lệ) */
export function documentAmountError(total: number, documentName: string): string | null {
  if (!Number.isFinite(total)) return INVALID_AMOUNT_MESSAGE;
  return total > MAX_TOTAL_AMOUNT
    ? `Tổng tiền ${documentName} không được vượt quá ${MAX_TOTAL_AMOUNT_TEXT}. Vui lòng kiểm tra lại số lượng / đơn giá hoặc tách thành nhiều chứng từ.`
    : null;
}
