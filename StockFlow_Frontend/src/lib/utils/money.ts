// src/lib/utils/money.ts
// Giới hạn số tiền một chứng từ — trùng MoneyLimits.MaxAmount ở backend (Application/Common/MoneyLimits.cs).
// Kiểm ngay trên màn hình để báo trước khi gửi; backend vẫn kiểm lại.

export const MAX_DOCUMENT_AMOUNT = 999_999_999_999;
export const MAX_DOCUMENT_AMOUNT_TEXT = '999.999.999.999 đ';

/** Thông báo khi tổng tiền chứng từ vượt giới hạn (null = hợp lệ) */
export function documentAmountError(total: number, documentName: string): string | null {
  return total > MAX_DOCUMENT_AMOUNT
    ? `Tổng tiền ${documentName} vượt quá giới hạn ${MAX_DOCUMENT_AMOUNT_TEXT}. Vui lòng kiểm tra lại số lượng / đơn giá hoặc tách thành nhiều chứng từ.`
    : null;
}
