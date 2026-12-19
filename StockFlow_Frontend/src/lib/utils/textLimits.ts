// src/lib/utils/textLimits.ts
// Giới hạn độ dài ô chữ cho những chỗ KHÁC mặc định 500 ký tự của <LimitedText> (components/LimitedText.tsx).

/** Ghi chú / lý do của chứng từ, ghi chú đối tác, mô tả hàng hóa: varchar(500) */
export const NOTE_MAX_LENGTH = 500;

/** Địa chỉ, mô tả vai trò / kho / nhóm hàng: varchar(255) */
export const SHORT_TEXT_MAX_LENGTH = 255;

/** Lý do hủy phiếu nhập: backend lưu kèm nhãn "[Lý do hủy]: " vào cột ghi chú 500 ký tự */
export const CANCEL_REASON_MAX_LENGTH = NOTE_MAX_LENGTH - '[Lý do hủy]: '.length;
