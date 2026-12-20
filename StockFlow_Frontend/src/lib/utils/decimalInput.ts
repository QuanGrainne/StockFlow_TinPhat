// src/lib/utils/decimalInput.ts
// Chặn ký tự ngay lúc gõ / dán cho ô số CÓ phần thập phân (số lượng, định mức, hệ số quy đổi, kích thước...).
// Ô ở đây nhập số trơn (không có dấu phân cách nghìn), dấu ',' hoặc '.' là phần thập phân.
// Ô chỉ nhận số nguyên có dấu chấm nghìn thì dùng `guardNumericKeystroke` / `acceptDigits` của `money.ts`.

import { MAX_QUANTITY_DIGITS, digitStringExceeds } from './money';

/** Chuỗi hợp lệ khi đang gõ: chỉ chữ số, tối đa một dấu thập phân ',' hoặc '.' (cho phép rỗng, "5," dở dang) */
const DECIMAL_TYPING_RE = /^\d*([.,]\d*)?$/;

/**
 * Chuỗi đang gõ đã vượt ngưỡng hay chưa (mặc định mốc số lượng chung 10^12).
 * So sánh bằng chuỗi chữ số, không qua Number, để không mất độ chính xác với số lớn.
 * Đúng bằng mốc thì cho qua; thêm phần thập phân khác 0 là vượt.
 */
export function decimalTextExceeds(text: string, maxDigits: string = MAX_QUANTITY_DIGITS): boolean {
  const s = text.trim().replace(/\s/g, '').replace(',', '.');
  const dot = s.indexOf('.');
  const integerDigits = (dot >= 0 ? s.slice(0, dot) : s).replace(/\D/g, '');
  const decimals = dot >= 0 ? s.slice(dot + 1) : '';
  if (digitStringExceeds(integerDigits, maxDigits)) return true;
  return integerDigits.replace(/^0+(?=\d)/, '') === maxDigits && /[1-9]/.test(decimals);
}

/**
 * Có ký tự không phải số (chữ cái, dấu trừ, ký hiệu, dấu thập phân thứ hai), quá số chữ số thập phân cho phép
 * hoặc vượt ngưỡng thì khôi phục chuỗi cũ vào input và đặt lại con trỏ ngay trước ký tự vừa gõ, không gọi `apply`.
 * Cùng cơ chế với `guardNumericKeystroke` của `money.ts`, nhưng giữ nguyên CHUỖI người dùng đang gõ
 * (có thể đang dở dang như "5,") thay vì định dạng lại theo số.
 */
export function guardDecimalInput(
  input: HTMLInputElement,
  previous: string,
  apply: (value: string) => void,
  { maxDigits = MAX_QUANTITY_DIGITS, decimals }: { maxDigits?: string; decimals?: number } = {}
): void {
  const next = input.value;
  const compact = next.replace(/\s/g, '');
  const scale = compact.split(/[.,]/)[1]?.length ?? 0;
  if (
    DECIMAL_TYPING_RE.test(compact) &&
    (decimals === undefined || scale <= decimals) &&
    !decimalTextExceeds(next, maxDigits)
  ) {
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
