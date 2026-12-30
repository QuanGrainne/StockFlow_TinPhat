// src/lib/utils/cost.ts
// Định dạng giá vốn dùng chung: giá vốn bình quân luôn hiện đủ 3 chữ số thập phân kiểu VN (VD 33.257,062),
// khác đơn giá / thành tiền (làm tròn về đồng). Backend làm tròn giá vốn 3 số lẻ (CostingPolicy.CostDecimals).

const COST_FORMAT = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

/** Giá vốn 3 chữ số thập phân: 33257.0617 → "33.257,062"; null/undefined/NaN → "0,000" */
export function formatCost(value: number | null | undefined): string {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return COST_FORMAT.format(n);
}

// ─── Ô nhập giá vốn có số lẻ (VD 4.055,56) ─────────────────────────────────
// Kiểu VN: dấu chấm phân cách nghìn (ô tự chèn), dấu phẩy là phần thập phân, tối đa 3 số lẻ như backend.

/** Số chữ số thập phân tối đa của giá vốn (khớp CostingPolicy.CostDecimals ở backend) */
export const COST_DECIMALS = 3;

const COST_INPUT_FORMAT = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: COST_DECIMALS });

/** Làm tròn giá vốn 3 số lẻ (dùng khi so sánh "đã sửa giá vốn chưa") */
export function roundCost(value: number): number {
  return Math.round(value * 10 ** COST_DECIMALS) / 10 ** COST_DECIMALS;
}

/** Giá trị ô giá vốn khi không gõ: 4055.56 → "4.055,56"; 12000 → "12.000"; rỗng → "" */
export function formatCostInputValue(value: number | string | null | undefined): string {
  if (value === '' || value === null || value === undefined) return '';
  const n = Number(value);
  return Number.isFinite(n) ? COST_INPUT_FORMAT.format(Math.max(0, n)) : '';
}

/** Chuỗi nháp "4055,5" (chữ số + tuỳ chọn dấu phẩy và phần lẻ) → chuỗi hiển thị "4.055,5" */
export function formatCostDraft(draft: string): string {
  const [intPart, decPart] = draft.split(',');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return decPart === undefined ? grouped : `${grouped},${decPart}`;
}

export type CostKeystroke = {
  /** Chuỗi nháp đã bỏ dấu chấm nghìn, VD "4055,56" */
  draft: string;
  /** Giá trị số, '' khi ô trống */
  value: number | '';
  /** Số chữ số đứng trước con trỏ (để đặt lại con trỏ sau khi chèn lại dấu chấm nghìn) */
  digitsBeforeCaret: number;
  /** Con trỏ đang nằm sau dấu phẩy thập phân */
  caretAfterComma: boolean;
};

/**
 * Đọc chuỗi trong ô giá vốn lúc gõ / dán. Trả null khi có ký tự lạ, hai dấu phẩy, quá 3 số lẻ
 * hoặc phần nguyên vượt `maxDigits`. Gõ dấu chấm ở cuối khi chưa có phần lẻ thì hiểu là dấu phẩy thập phân
 * (thói quen bàn phím số), vì dấu chấm nghìn ô tự chèn.
 */
export function readCostKeystroke(text: string, caret: number, maxDigits: string): CostKeystroke | null {
  let s = text.replace(/\s/g, '');
  if (!s.includes(',') && s.endsWith('.') && caret >= text.length) s = `${s.slice(0, -1)},`;
  if (!/^[\d.]*(,\d*)?$/.test(s)) return null;
  const [rawInt, dec] = s.split(',');
  if (dec !== undefined && dec.length > COST_DECIMALS) return null;
  const intDigits = rawInt.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (intDigits.length > maxDigits.length || (intDigits.length === maxDigits.length && intDigits > maxDigits)) return null;
  const draft = dec === undefined ? intDigits : `${intDigits || '0'},${dec}`;
  const before = s.slice(0, Math.min(caret, s.length));
  return {
    draft,
    value: draft === '' ? '' : Number(`${intDigits || '0'}.${dec || '0'}`),
    digitsBeforeCaret: before.replace(/\D/g, '').length,
    caretAfterComma: before.includes(','),
  };
}

/** Vị trí con trỏ trong chuỗi hiển thị sau khi định dạng lại (giữ đúng bên trái / phải dấu phẩy) */
export function costCaretIndex(display: string, digitsBeforeCaret: number, caretAfterComma: boolean): number {
  const comma = display.indexOf(',');
  if (caretAfterComma && comma >= 0) {
    const intDigits = display.slice(0, comma).replace(/\D/g, '').length;
    return Math.min(display.length, comma + 1 + Math.max(0, digitsBeforeCaret - intDigits));
  }
  if (digitsBeforeCaret <= 0) return 0;
  let count = 0;
  for (let i = 0; i < display.length; i++) {
    if (/\d/.test(display[i]) && ++count === digitsBeforeCaret) return i + 1;
  }
  return comma >= 0 ? comma : display.length;
}
