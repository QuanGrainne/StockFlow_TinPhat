'use client';

import React, { useLayoutEffect, useRef } from 'react';
import { guardNumericKeystroke, indexAfterNDigits, MAX_QUANTITY, MAX_QUANTITY_DIGITS } from '@/lib/utils/money';

/**
 * Ô nhập số nguyên tự viết (không dùng antd) có CHẶN NGAY ký tự khi vượt ngưỡng:
 * dùng cho các trường tồn kho / định mức / trọng lượng trong form hàng hóa.
 *
 * Giữ nguyên cách hiển thị của màn gọi (truyền `format`, vd formatThousands) và giữ
 * vị trí con trỏ khi sửa giữa chuỗi. Giá trị rỗng ('') được phép để người dùng xoá rồi gõ lại.
 */
export function GuardedNumberField({
  value,
  onChange,
  format,
  max = MAX_QUANTITY,
  maxDigits = MAX_QUANTITY_DIGITS,
  errorMessage,
  onBlocked,
  invalid,
  className = '',
  placeholder = '0',
  onBlur,
}: {
  value: number | string;
  onChange: (value: number | string) => void;
  /** Cách hiển thị số của màn gọi (phải khớp để khi chặn ký tự khôi phục đúng định dạng) */
  format: (v: number | string) => string;
  max?: number;
  maxDigits?: string;
  errorMessage?: string;
  onBlocked?: (message: string) => void;
  invalid?: boolean;
  className?: string;
  placeholder?: string;
  onBlur?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const numeric = typeof value === 'number' ? value : Number(value) || 0;
  const isOverMax = numeric > max;

  useLayoutEffect(() => {
    if (pendingCaret.current !== null && inputRef.current) {
      const pos = indexAfterNDigits(format(value), pendingCaret.current);
      inputRef.current.setSelectionRange(pos, pos);
      pendingCaret.current = null;
    }
  }, [value, format]);

  return (
    <>
      <input
        ref={inputRef}
        aria-invalid={invalid}
        style={invalid ? { borderColor: '#e11d48' } : undefined}
        type="text"
        onBeforeInput={(e) => { if (/\D/.test(e.data)) e.preventDefault(); }}
        onPaste={(e) => { if (/\D/.test(e.clipboardData.getData('text'))) e.preventDefault(); }}
        inputMode="numeric"
        value={format(value)}
        onChange={(e) => {
          if (onBlocked && /[^0-9.]/.test(e.target.value)) return onBlocked('Chỉ nhập số nguyên không âm.');
          const result = guardNumericKeystroke(e.target, numeric, maxDigits, (v) => format(v));
          if (!result) return onBlocked?.(errorMessage ?? 'Giá trị vượt giới hạn.'); // vượt ngưỡng: DOM đã tự khôi phục, không đổi state
          pendingCaret.current = result.digitsBeforeCaret;
          onChange(e.target.value.replace(/\D/g, '') === '' ? '' : result.numericValue);
        }}
        onBlur={onBlur}
        placeholder={placeholder}
        className={className}
      />
      {isOverMax && (
        <p className="mt-1 text-[11px] font-medium text-rose-600">
          {errorMessage ?? `Giá trị không được vượt quá ${max.toLocaleString('vi-VN')}.`}
        </p>
      )}
    </>
  );
}
