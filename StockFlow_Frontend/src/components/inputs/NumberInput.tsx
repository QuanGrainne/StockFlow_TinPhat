'use client';

import React, { useLayoutEffect, useRef } from 'react';
import { digitStringExceeds, guardUnitPriceKeystroke, indexAfterNDigits, MAX_UNIT_PRICE_DIGITS } from '@/lib/utils/money';

/**
 * Ô nhập số nguyên hiển thị dấu phân cách hàng nghìn (50.000), chỉ nhận chữ số.
 * Dùng chung cho màn Nhập hàng và Chuyển hàng.
 *
 * Không tự cắt giá trị khi vượt `max`/`maxDigits` — giữ nguyên giá trị thật người dùng đã gõ
 * (để màn cha có thể tự chặn submit dựa trên giá trị đó) và hiển thị thông báo lỗi nhỏ dưới ô.
 *
 * `blockOnExceed=true` (dùng cho ô Đơn giá) chặn NGAY ký tự khiến giá trị vượt ngưỡng, không đợi
 * blur/submit — xem `guardUnitPriceKeystroke`. Mặc định `false`, không đổi hành vi các ô khác (Số lượng...).
 */
export function NumberInput({
  value,
  onChange,
  max = Number.MAX_SAFE_INTEGER,
  maxDigits,
  className = '',
  title,
  inputRef,
  errorMessage,
  blockOnExceed = false,
}: {
  value: number;
  onChange: (value: number) => void;
  max?: number;
  /**
   * Chuỗi chữ số thô của ngưỡng tối đa, dùng thay cho `max` khi ngưỡng vượt quá độ an toàn của
   * Number (> 2^53, ví dụ 10^24) — tránh so sánh sai do mất độ chính xác.
   */
  maxDigits?: string;
  className?: string;
  title?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  /** Thông báo lỗi tuỳ biến khi vượt ngưỡng; không truyền thì dùng thông báo mặc định */
  errorMessage?: string;
  /** Chặn ký tự ngay lúc gõ nếu khiến giá trị vượt ngưỡng (dùng cho ô Đơn giá). Mặc định false. */
  blockOnExceed?: boolean;
}) {
  const rawDigits = Number.isFinite(value) ? Math.trunc(Math.abs(value)).toString() : '0';
  const isOverMax = maxDigits
    ? digitStringExceeds(rawDigits, maxDigits)
    : Number.isFinite(value) && value > max;

  const localInputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaretDigits = useRef<number | null>(null);
  const effectiveMaxDigits = maxDigits ?? (Number.isFinite(max) && max !== Number.MAX_SAFE_INTEGER ? Math.trunc(max).toString() : MAX_UNIT_PRICE_DIGITS);

  useLayoutEffect(() => {
    if (blockOnExceed && pendingCaretDigits.current !== null && localInputRef.current) {
      const formatted = value ? value.toLocaleString('vi-VN') : '0';
      const pos = indexAfterNDigits(formatted, pendingCaretDigits.current);
      localInputRef.current.setSelectionRange(pos, pos);
      pendingCaretDigits.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className="relative">
      <input
        ref={(node) => {
          localInputRef.current = node;
          if (typeof inputRef === 'function') inputRef(node);
          else if (inputRef) inputRef.current = node;
        }}
        type="text"
        inputMode="numeric"
        title={title}
        value={value ? value.toLocaleString('vi-VN') : '0'}
        onChange={(e) => {
          if (blockOnExceed) {
            const result = guardUnitPriceKeystroke(e.target, value, effectiveMaxDigits);
            if (!result) return; // bị chặn, DOM đã tự khôi phục, không gọi onChange
            pendingCaretDigits.current = result.digitsBeforeCaret;
            onChange(result.numericValue);
            return;
          }
          const parsed = Number(e.target.value.replace(/\D/g, '')) || 0;
          onChange(parsed);
        }}
        onFocus={(e) => e.target.select()}
        className={`h-8 px-2.5 text-right rounded-[8px] border ${isOverMax ? 'border-rose-500' : 'border-slate-300 focus:border-[#0070f4]'} focus:outline-none text-[13px] bg-white ${className}`}
      />
      {isOverMax && (
        <div className="absolute right-0 top-full mt-0.5 z-10 text-[11px] font-medium text-rose-600 whitespace-nowrap">
          {errorMessage ?? `Giá trị không được vượt quá ${max.toLocaleString('vi-VN')}`}
        </div>
      )}
    </div>
  );
}
