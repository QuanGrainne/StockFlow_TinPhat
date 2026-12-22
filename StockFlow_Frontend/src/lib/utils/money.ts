// src/lib/utils/money.ts
// Tiện ích dùng chung cho giới hạn tiền/số lượng (chống nhập tràn số, tránh lưu sai dữ liệu tiền).
// Hai mốc dùng xuyên hệ thống:
//  - Đơn giá (unit-price-like: giá nhập, giá bán, giá vốn, đơn giá dòng hàng...): tối đa 10^12.
//  - Tổng tiền/aggregate (thành tiền dòng, tổng đơn/phiếu, tổng thanh toán, tổng công nợ...): tối đa 10^24.
//    10^24 vượt quá Number.MAX_SAFE_INTEGER (2^53 ≈ 9×10^15) nên PHẢI so sánh bằng chuỗi chữ số thô,
//    không được chuyển qua Number vì sẽ mất độ chính xác.

/** Đơn giá tối đa: 10^12 = 1.000.000.000.000 — nằm trong vùng an toàn của Number (< 2^53) */
export const MAX_UNIT_PRICE = 1_000_000_000_000;

/**
 * Số lượng tối đa dùng chung toàn hệ thống — 10^12, cùng mốc với đơn giá
 * (đồng bộ với MoneyValidationConstants.MaxQuantity ở Backend).
 * SL tối đa × đơn giá tối đa = 10^12 × 10^12 = 10^24, đúng bằng mốc tổng tiền.
 */
export const MAX_QUANTITY = 1_000_000_000_000;

/** Chuỗi chữ số thô của mốc số lượng 10^12, dùng cho chặn ký tự ngay lúc gõ */
export const MAX_QUANTITY_DIGITS = '1000000000000';

/**
 * Số chữ số thập phân tối đa của số lượng tồn kho/bán hàng (đồng bộ StockQuantity.Decimals ở Backend).
 * Áp dụng cho mọi đơn vị tính (vd 4,5 kg; 1,25 m). Thành phẩm sản xuất vẫn là số nguyên.
 */
export const QUANTITY_DECIMALS = 2;

/** Câu báo lỗi chung khi số lượng có quá QUANTITY_DECIMALS chữ số thập phân */
export const QUANTITY_SCALE_MESSAGE = 'tối đa 2 chữ số thập phân';

/** true nếu số lượng có không quá QUANTITY_DECIMALS chữ số thập phân (chịu sai số dấu phẩy động) */
export function hasValidQuantityScale(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * 10 ** QUANTITY_DECIMALS;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/** Làm tròn số lượng về QUANTITY_DECIMALS chữ số thập phân (tránh 0,1 + 0,2 = 0,30000000000000004) */
export function roundQuantity(value: number): number {
  const f = 10 ** QUANTITY_DECIMALS;
  return Math.round(value * f) / f;
}

/** Đọc số lượng từ ô Excel: nhận "4", "4.5", "4,5" (tối đa 2 chữ số thập phân); sai định dạng → NaN */
export function parseSheetQuantity(raw: unknown): number {
  const text = String(raw ?? '').trim().replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : NaN;
}

/** Trị tuyệt đối tối đa cho ô lọc tiền và số lượng. */
export const MAX_FILTER_DIGITS = '1000000000000';

/** Chuỗi chữ số thô của mốc đơn giá 10^12, dùng khi cần so sánh dạng chuỗi cho nhất quán */
export const MAX_UNIT_PRICE_DIGITS = '1000000000000';

/** Giảm giá (VND) tối đa — 10^12, cùng mốc với đơn giá và số lượng (đồng bộ MoneyValidationConstants.MaxDiscountAmount) */
export const MAX_DISCOUNT_AMOUNT = MAX_UNIT_PRICE;
export const MAX_DISCOUNT_AMOUNT_DIGITS = MAX_UNIT_PRICE_DIGITS;

/** Tiền thanh toán nhập tay (khách trả, trả NCC) tối đa — 10^12, cùng mốc với đơn giá/số lượng/giảm giá */
export const MAX_PAYMENT_AMOUNT = MAX_UNIT_PRICE;
export const MAX_PAYMENT_AMOUNT_DIGITS = MAX_UNIT_PRICE_DIGITS;

/** Chuỗi chữ số thô của mốc tổng tiền/aggregate 10^24 (1 theo sau 24 số 0) */
export const MAX_AGGREGATE_AMOUNT_DIGITS = '1' + '0'.repeat(24);

/** Số 10^24 hiển thị cho người dùng (chỉ dùng để format thông báo, KHÔNG dùng để so sánh) */
export const MAX_AGGREGATE_AMOUNT_LABEL = '1.000.000.000.000.000.000.000.000';

/**
 * So sánh một chuỗi chữ số không âm (không có dấu phân cách, không dấu thập phân) với một ngưỡng
 * dạng chuỗi chữ số, không chuyển qua Number để tránh mất độ chính xác với số rất lớn (> 2^53).
 * Trả về true nếu rawDigits > limitDigits.
 */
export function digitStringExceeds(rawDigits: string, limitDigits: string): boolean {
  const cleaned = rawDigits.replace(/^0+(?=\d)/, ''); // bỏ số 0 ở đầu, giữ lại "0" nếu toàn số 0
  if (cleaned.length !== limitDigits.length) return cleaned.length > limitDigits.length;
  return cleaned > limitDigits; // cùng độ dài nên so sánh từ điển tương đương so sánh số
}

/**
 * So sánh một giá trị số nguyên không âm (đã làm tròn, dạng number hoặc chuỗi) với mốc tổng tiền 10^24.
 * Nhận cả number lẫn string để gọi được từ chỗ đã có sẵn number (vd `Math.round(total)`).
 */
export function exceedsMaxAggregateAmount(value: number | string): boolean {
  // Từ 10^21, Number.toString() dùng dạng mũ nên không thể so độ dài chuỗi.
  if (typeof value === 'number') return !Number.isFinite(value) || Math.abs(value) > Number(MAX_AGGREGATE_AMOUNT_DIGITS);
  const rawDigits = value.replace(/\D/g, '');
  if (!rawDigits) return false;
  return digitStringExceeds(rawDigits, MAX_AGGREGATE_AMOUNT_DIGITS);
}

/** Thông báo lỗi tiếng Việt mặc định khi vượt mốc đơn giá hoặc tổng tiền */
export function formatMoneyLimitMessage(kind: 'unitPrice' | 'aggregate', label?: string): string {
  if (kind === 'unitPrice') {
    const subject = label ?? 'Đơn giá';
    return `${subject} không được vượt quá ${MAX_UNIT_PRICE.toLocaleString('vi-VN')} VNĐ.`;
  }
  const subject = label ?? 'Tổng tiền';
  return `${subject} không được vượt quá 10^24 VNĐ.`;
}

/** Đếm số chữ số (0-9) xuất hiện trước vị trí index trong chuỗi (bỏ qua dấu phân cách) */
export function digitsBeforeIndex(formatted: string, index: number): number {
  let count = 0;
  for (let i = 0; i < index && i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) count++;
  }
  return count;
}

/** Tìm vị trí ngay sau chữ số thứ n trong chuỗi đã định dạng (dùng để đặt lại con trỏ sau khi re-render) */
export function indexAfterNDigits(formatted: string, n: number): number {
  if (n <= 0) return 0;
  let count = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) {
      count++;
      if (count === n) return i + 1;
    }
  }
  return formatted.length;
}

/** Định dạng mặc định khi khôi phục giá trị cũ: có dấu chấm phân cách hàng nghìn (vi-VN) */
const defaultFormatValue = (v: number): string => (v ? v.toLocaleString('vi-VN') : '0');

/**
 * Chặn ngay lúc gõ/dán vào ô Đơn giá (hoặc ô số khác dùng chung cơ chế này): input DOM đã bị
 * trình duyệt đổi giá trị (onChange đã fire sau khi DOM value đổi). Nếu giá trị mới (sau chuẩn
 * hoá bỏ số 0 đầu) vượt `maxDigits`, từ chối: tự khôi phục input.value về giá trị cũ (định dạng
 * bằng `formatValue`, mặc định có dấu chấm phân cách `toLocaleString('vi-VN')` — giữ hành vi cũ
 * cho các lời gọi hiện có) + đặt lại con trỏ ngay trước ký tự vừa gõ, trả về null (gọi viên không
 * được gọi onChange). Nếu hợp lệ, trả về { numericValue, digitsBeforeCaret } để gọi viên gọi
 * onChange(numericValue) rồi tự khôi phục con trỏ ở lần render kế tiếp.
 *
 * `formatValue` tuỳ chọn: dùng cho ô hiển thị số TRƠN không có dấu phân cách (vd số lượng trong
 * giỏ hàng POS) — truyền `(v) => String(v)` để khôi phục đúng định dạng hiện có của ô đó.
 */
export function guardUnitPriceKeystroke(
  input: HTMLInputElement,
  previousValue: number,
  maxDigits: string = MAX_UNIT_PRICE_DIGITS,
  formatValue: (v: number) => string = defaultFormatValue
): { numericValue: number; digitsBeforeCaret: number } | null {
  const caret = input.selectionStart ?? input.value.length;
  const digitsBeforeCaret = digitsBeforeIndex(input.value, caret);
  const allDigits = input.value.replace(/\D/g, '');
  const normalized = allDigits.replace(/^0+(?=\d)/, '') || '0';

  if (digitStringExceeds(normalized, maxDigits)) {
    input.value = formatValue(previousValue);
    const revertCaret = Math.max(0, caret - 1);
    requestAnimationFrame(() => {
      try {
        input.setSelectionRange(revertCaret, revertCaret);
      } catch {
        /* input có thể đã unmount */
      }
    });
    return null;
  }

  return { numericValue: Number(normalized), digitsBeforeCaret };
}

/**
 * Alias ngắn gọn của `guardUnitPriceKeystroke` — dùng khi áp dụng cho ô không hẳn là "đơn giá"
 * (vd Số lượng, Giảm giá) để tên gọi tại nơi dùng rõ nghĩa hơn. Hành vi và chữ ký giống hệt.
 */
export const guardNumericKeystroke = guardUnitPriceKeystroke;

/**
 * Bản gọn cho ô số nguyên có kiểm soát (controlled) không cần giữ con trỏ: bỏ mọi ký tự không phải chữ số rồi trả về
 * số mới, hoặc null nếu vượt `maxDigits` — nơi gọi bỏ qua thì React tự trả ô về giá trị cũ.
 * Giá trị đang có đã lớn hơn ngưỡng (dữ liệu cũ) thì vẫn cho giảm dần, không khoá cứng ô.
 */
export function acceptDigits(raw: string, previous: number, maxDigits: string = MAX_UNIT_PRICE_DIGITS): number | null {
  const digits = raw.replace(/\D/g, '');
  if (digitStringExceeds(digits, maxDigits) && digitStringExceeds(digits, moneyDigits(previous))) return null;
  return Number(digits) || 0;
}

// ─── Hiển thị số tiền lớn dạng khoa học (1E+18 … 1E+24) ──────────────────────
// Chỉ đổi CÁCH HIỂN THỊ, không đổi giá trị thật: giá trị gốc vẫn được giữ nguyên để tính toán
// và gửi lên Backend. Phần hiển thị rút gọn còn 3 chữ số có nghĩa (vd 9,88E+24 — dấu phẩy là dấu
// thập phân theo chuẩn VN) cho vừa ô; rê chuột / xem chi tiết vẫn thấy giá trị đầy đủ.

/** Từ mốc này trở lên thì hiển thị dạng khoa học; dưới mốc giữ nguyên định dạng VND hiện tại */
export const SCIENTIFIC_DISPLAY_THRESHOLD = 1e18;

/** Số chữ số có nghĩa khi hiển thị dạng khoa học (3 → "1,23E+21"); giá trị đầy đủ xem ở tooltip */
const SCIENTIFIC_SIGNIFICANT_DIGITS = 3;


/** Chuỗi chữ số phần nguyên (không dấu) của một số tiền, chính xác theo giá trị đang giữ */
function moneyDigits(value: number | string | bigint): string {
  if (typeof value === 'bigint') return (value < BigInt(0) ? -value : value).toString();
  if (typeof value === 'string') {
    const digits = value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    return digits || '0';
  }
  if (!Number.isFinite(value)) return '0';
  return BigInt(Math.trunc(Math.abs(value))).toString();
}

/**
 * Dạng khoa học KHÔNG làm tròn: hiển thị đủ các chữ số có nghĩa thật của giá trị.
 * - Lũy thừa chính xác của 10 → "1E+24" (không phải "1.00E+24").
 * - Còn lại → đủ đầu số, vd "9,876533923921E+24" (dấu phẩy là dấu thập phân theo chuẩn VN);
 *   không có số 0 thập phân thừa.
 * Với `number` dùng biểu diễn ngắn nhất khôi phục đúng giá trị đang giữ (không cắt bớt và cũng
 * không bịa thêm chữ số nhiễu nhị phân); với `string`/`bigint` lấy thẳng chuỗi chữ số chính xác.
 */
export function toScientificMoney(value: number | string | bigint): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '0';
    // toExponential(n) làm tròn về (n+1) chữ số có nghĩa; sau đó bỏ số 0 thập phân thừa
    // để lũy thừa chính xác của 10 ra gọn "1E+24" thay vì "1,00E+24".
    return trimScientific(value.toExponential(SCIENTIFIC_SIGNIFICANT_DIGITS - 1));
  }

  const digits = moneyDigits(value);
  const isNegative =
    (typeof value === 'bigint' && value < BigInt(0)) ||
    (typeof value === 'string' && value.trim().startsWith('-'));
  let exponent = digits.length - 1;
  let mantissa = digits.slice(0, SCIENTIFIC_SIGNIFICANT_DIGITS);

  // Làm tròn theo chữ số kế tiếp (nửa lên), xử lý nhớ tràn bậc: 999… → 100 và tăng số mũ
  const nextDigit = digits.charCodeAt(SCIENTIFIC_SIGNIFICANT_DIGITS) - 48;
  if (digits.length > SCIENTIFIC_SIGNIFICANT_DIGITS && nextDigit >= 5) {
    const carried = (BigInt(mantissa) + BigInt(1)).toString();
    if (carried.length > mantissa.length) {
      exponent += 1;
      mantissa = carried.slice(0, SCIENTIFIC_SIGNIFICANT_DIGITS);
    } else {
      mantissa = carried;
    }
  }

  const fraction = mantissa.slice(1).replace(/0+$/, '');
  const head = mantissa.slice(0, 1);
  return `${isNegative ? '-' : ''}${fraction ? `${head},${fraction}` : head}E+${exponent}`;
}

/** "9.88e+24" → "9,88E+24"; bỏ số 0 thập phân thừa ("1.00e+24" → "1E+24") */
function trimScientific(exponential: string): string {
  const [mantissa, exponentPart] = exponential.split('e');
  const trimmed = mantissa.includes('.') ? mantissa.replace(/0+$/, '').replace(/\.$/, '') : mantissa;
  const sign = exponentPart.startsWith('-') ? '' : '+';
  const exponentDigits = exponentPart.replace(/^[+-]/, '');
  return `${trimmed.replace('.', ',')}E${sign}${exponentDigits}`;
}

/** Bung chuỗi dạng mũ ("9.876533923921e+24") thành chuỗi chữ số đầy đủ, không qua số thực */
function expandExponentialDigits(exponential: string): string {
  const [mantissaPart, exponentPart] = exponential.split(/[eE]/);
  const exponent = parseInt(exponentPart, 10);
  const isNegative = mantissaPart.startsWith('-');
  const mantissa = mantissaPart.replace('-', '');
  const intLength = mantissa.split('.')[0].length;
  const allDigits = mantissa.replace('.', '');
  const pointPosition = intLength + exponent;
  const digits =
    pointPosition >= allDigits.length
      ? allDigits + '0'.repeat(pointPosition - allDigits.length)
      : allDigits.slice(0, Math.max(0, pointPosition)) || '0';
  return `${isNegative ? '-' : ''}${digits}`;
}

/** Số tiền đầy đủ theo định dạng VND (dùng cho tooltip / xem chi tiết), không rút gọn */
export function formatMoneyFull(value: number | string | bigint): string {
  let digits: string;
  let isNegative: boolean;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '0';
    isNegative = value < 0;
    // Bung từ biểu diễn ngắn nhất để không lộ nhiễu nhị phân của số thực (vd ...983222784)
    digits = expandExponentialDigits(Math.abs(value).toExponential());
  } else {
    digits = moneyDigits(value);
    isNegative =
      (typeof value === 'bigint' && value < BigInt(0)) ||
      (typeof value === 'string' && value.trim().startsWith('-'));
  }
  // Tự chèn dấu chấm phân cách để không phải đưa số rất lớn qua Number.toLocaleString
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${isNegative ? '-' : ''}${grouped}`;
}

/**
 * Định dạng hiển thị cho Thành tiền / Tổng tiền: dưới 10^18 giữ nguyên định dạng VND hiện tại,
 * từ 10^18 trở lên rút gọn sang dạng khoa học để không vỡ giao diện.
 * KHÔNG dùng cho ô nhập Đơn giá / Số lượng / Giảm giá.
 */
export function formatMoneyDisplay(value: number | string | bigint): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '0';
    if (Math.abs(value) < SCIENTIFIC_DISPLAY_THRESHOLD) {
      return Math.round(value).toLocaleString('vi-VN');
    }
    return toScientificMoney(value);
  }
  const digits = moneyDigits(value);
  // 10^18 có 19 chữ số: ít hơn thì vẫn hiển thị đầy đủ
  return digits.length <= 18 ? formatMoneyFull(value) : toScientificMoney(value);
}

// ─── Tương thích ngược với bản giới hạn chứng từ trước đó ────────────────────
// Bản cũ dùng một mốc chung 999.999.999.999 cho tổng tiền chứng từ. Nay mốc đã tách theo loại
// trường (đơn giá 10^12 / tổng tiền 10^24) và cột tổng tiền đã mở rộng sang numeric(27,2),
// nên hai tên dưới đây giữ lại chỉ để các chỗ gọi cũ không gãy; chúng trỏ về mốc dùng chung.

/** @deprecated Dùng MAX_AGGREGATE_AMOUNT_DIGITS / exceedsMaxAggregateAmount cho tổng tiền. */
export const MAX_DOCUMENT_AMOUNT = MAX_UNIT_PRICE;
/** @deprecated Xem MAX_DOCUMENT_AMOUNT. */
export const MAX_DOCUMENT_AMOUNT_TEXT = `${MAX_UNIT_PRICE.toLocaleString('vi-VN')} đ`;

/** @deprecated Thông báo khi tổng tiền chứng từ vượt giới hạn (null = hợp lệ). */
export function documentAmountError(total: number, documentName: string): string | null {
  return exceedsMaxAggregateAmount(Math.round(total))
    ? `Tổng tiền ${documentName} vượt quá giới hạn cho phép. Vui lòng kiểm tra lại số lượng / đơn giá hoặc tách thành nhiều chứng từ.`
    : null;
}

export const isVndInput = (text: string): boolean =>
  /^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)$/.test(text);
