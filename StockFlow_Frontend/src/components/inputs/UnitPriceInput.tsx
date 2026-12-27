'use client';

import { forwardRef, useState, type ComponentPropsWithoutRef } from 'react';
import { MAX_UNIT_PRICE } from '@/lib/utils/money';
import { formatUnitPrice, parseUnitPrice } from '@/lib/utils/unitPrice';

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'onChange' | 'max'> & {
  value: number | '' | null;
  onChange: (value: number) => void;
  onClear?: () => void;
  max?: number;
};

export const UnitPriceInput = forwardRef<HTMLInputElement, Props>(function UnitPriceInput(
  { value, onChange, onClear, max = MAX_UNIT_PRICE, onFocus, onBlur, className, ...props }, ref
) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const shown = value === '' ? '' : formatUnitPrice(value);
  return (
    <span className="relative block min-w-0 flex-1">
      <input {...props} ref={ref} type="text" inputMode="decimal"
        value={draft ?? shown} className={className ?? 'h-8 w-full rounded-lg border border-slate-300 px-2 text-right text-xs'}
        aria-invalid={error ? true : props['aria-invalid']}
        onFocus={event => {
          setDraft(shown.replace(/\./g, ''));
          event.currentTarget.select();
          onFocus?.(event);
        }}
        onChange={event => {
          const raw = event.currentTarget.value;
          if (!raw) {
            setDraft('');
            setError('');
            if (onClear) onClear();
            else onChange(0);
            return;
          }
          const text = raw.startsWith(',') ? '0' + raw : raw;
          const next = parseUnitPrice(text.endsWith(',') ? text + '0' : text, max);
          if (next === null) {
            setError('Nhập từ 0 đến ' + formatUnitPrice(max) + ', ví dụ 1.234,56.');
            return;
          }
          setError('');
          setDraft(text.replace(/\./g, ''));
          onChange(next);
        }}
        onBlur={event => {
          setDraft(null);
          setError('');
          onBlur?.(event);
        }}
      />
      {error && <span role="alert" className="absolute right-0 top-full z-50 w-52 rounded bg-white p-1 text-left text-xs text-rose-600 shadow">{error}</span>}
    </span>
  );
});
