'use client';

import React, { useState } from 'react';
import { guardDecimalInput } from '@/lib/utils/decimalInput';
import { MAX_QUANTITY_DIGITS } from '@/lib/utils/money';

const toText = (value: number | null): string =>
  value === null || !Number.isFinite(value) ? '' : String(value).replace('.', ',');

/** "1,5" / "1.5" → 1.5; rỗng hoặc chỉ có dấu thập phân → null */
const toNumber = (text: string): number | null => {
  const s = text.replace(/\s/g, '').replace(',', '.');
  return s === '' || s === '.' ? null : Number(s);
};

/**
 * Ô nhập số lượng, mặc định chỉ nhận số nguyên (truyền `decimals={QUANTITY_DECIMALS}` cho số lượng hàng hóa được lẻ 2 số): không gõ / dán được chữ cái, dấu trừ, ký hiệu; chặn ngay ký tự khiến số vượt
 * `maxDigits` (mặc định mốc số lượng chung 10^12) hoặc quá `decimals` chữ số thập phân.
 *
 * Dùng thay `<input type="number">` (nhận cả "e", "-", "+" và không chặn số lớn). Trong lúc gõ, ô giữ chuỗi
 * người dùng đang nhập ("5," chưa xong phần lẻ); rời ô thì hiển thị lại theo giá trị số của màn gọi.
 */
export function DecimalInput({
  value,
  onChange,
  positive = false,
  id,
  decimals = 0,
  maxDigits = MAX_QUANTITY_DIGITS,
  className = '',
  placeholder,
  title,
  onBlur,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  positive?: boolean;
  id?: string;
  decimals?: number;
  maxDigits?: string;
  className?: string;
  placeholder?: string;
  title?: string;
  /** Gọi sau khi rời ô (vd ô để trống thì màn gọi điền lại 0) */
  onBlur?: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? toText(value);

  return (
    <input
      id={id}
      type="text"
      inputMode={decimals === 0 ? "numeric" : "decimal"}
      value={shown}
      placeholder={placeholder}
      title={title}
      onFocus={(e) => e.target.select()}
      onBlur={() => {
        setDraft(null);
        onBlur?.();
      }}
      onChange={(e) => {
        if (decimals === 0 && !/^\d*$/.test(e.currentTarget.value)) return;
        // positive: chặn số 0 ở đầu ("05"); ô có phần lẻ vẫn cho gõ "0," để nhập 0,5
        if (positive && (decimals === 0 ? /^0/ : /^0\d/).test(e.currentTarget.value)) return;
        guardDecimalInput(
          e.currentTarget,
          shown,
          (text) => {
            setDraft(text);
            onChange(toNumber(text));
          },
          { maxDigits, decimals }
        );
      }}
      className={className}
    />
  );
}
