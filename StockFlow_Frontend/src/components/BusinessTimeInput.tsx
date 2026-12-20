'use client';

import { useEffect, useId, useState, type ComponentProps } from 'react';
import { actualError, deliveryError, vnMinute } from '@/utils/businessTime';

type Props = Omit<ComponentProps<'input'>, 'value' | 'min' | 'max' | 'type'> & {
  value: string;
  label: string;
  earliest?: string | null;
  mode?: 'actual' | 'delivery' | 'date';
  original?: string | null;
};

export default function BusinessTimeInput({ value, label, earliest, mode = 'actual', original, ...props }: Props) {
  const id = useId();
  const [now, setNow] = useState(() => vnMinute());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(vnMinute()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  const isDate = mode === 'date';
  const minimum = earliest ? vnMinute(earliest).slice(0, isDate ? 10 : 16) : undefined;
  const today = now.slice(0, 10);
  const error = props.disabled ? null : mode === 'delivery'
    ? deliveryError(value, minimum, original)
    : isDate
      ? value && (value > today || (minimum && value < minimum))
        ? `${label} ${minimum ? 'phải từ ' + minimum + ' đến hôm nay' : 'không được sau hôm nay'}.` : null
      : actualError(value, label, minimum);
  const deliveryMin = minimum && minimum > now ? minimum : now;
  return (
    <div className="min-w-0">
      <input
        {...props}
        type={isDate ? 'date' : 'datetime-local'}
        value={value}
        aria-label={label}
        aria-invalid={!!error}
        aria-describedby={error ? id : undefined}
        min={mode === 'delivery' ? (value && value === original && value < deliveryMin ? value : deliveryMin) : minimum}
        max={mode === 'delivery' ? undefined : isDate ? today : now}
        className={`${props.className ?? ''} max-w-full ${error ? '!border-red-500' : ''}`}
      />
      {error && <p id={id} role="alert" className="mt-1 max-w-56 whitespace-normal text-xs text-red-600">{error}</p>}
    </div>
  );
}
