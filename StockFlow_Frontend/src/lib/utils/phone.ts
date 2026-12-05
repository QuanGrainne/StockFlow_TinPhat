// src/lib/utils/phone.ts
// Định dạng số điện thoại Việt Nam dùng chung — trùng backend PhoneRules (Application/Common/PhoneRules.cs)
// và quy tắc VR-05 của khách hàng: 10–11 số, bắt đầu 0 hoặc +84; cho phép dấu cách / chấm / gạch ngang khi nhập.

export const PHONE_INVALID_MESSAGE =
  'Số điện thoại không đúng định dạng (từ 10-11 số, ví dụ: 0912 345 678 hoặc +84912345678).';

export function isValidVnPhone(phone: string): boolean {
  return /^(?:\+84|0)[1-9]\d{8,9}$/.test(phone.replace(/[\s.-]+/g, ''));
}
