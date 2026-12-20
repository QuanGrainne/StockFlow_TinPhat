'use client';

import { useId, useState, type ComponentProps } from 'react';
import { codeRules, inputError, masterCodeError, type CodeKind } from '@/utils/masterCode';

type Props = Omit<ComponentProps<'input'>, 'value' | 'onChange'> & {
  kind: CodeKind;
  original?: string | null;
  value: string;
  onChange: (value: string) => void;
};

export default function MasterCodeInput({ kind, original, value, onChange, ...props }: Props) {
  const id = useId();
  const [blocked, setBlocked] = useState<string | null>(null);
  const error = props.disabled ? null : masterCodeError(value, kind, original);
  const hint = blocked ?? error;

  function reject(next: string) {
    const reason = inputError(next, kind);
    setBlocked(reason);
    return !!reason;
  }

  function rejectInsert(field: HTMLInputElement, text: string) {
    return reject(value.slice(0, field.selectionStart ?? value.length) + text + value.slice(field.selectionEnd ?? value.length));
  }

  return (
    <div className="min-w-0">
      <input
        {...props}
        value={value}
        maxLength={codeRules[kind].limit}
        aria-label={codeRules[kind].label}
        aria-invalid={!!error}
        aria-describedby={hint ? id : undefined}
        className={`${props.className ?? ''} ${hint ? '!border-red-500' : ''}`}
        onBeforeInput={(e) => {
          if (e.data && rejectInsert(e.currentTarget, e.data)) e.preventDefault();
        }}
        onPaste={(e) => {
          if (rejectInsert(e.currentTarget, e.clipboardData.getData('text/plain'))) e.preventDefault();
        }}
        onChange={(e) => {
          const next = e.target.value;
          if (!reject(next)) onChange(next.toUpperCase());
        }}
        onBlur={() => setBlocked(null)}
      />
      {hint && <p id={id} role="alert" className="mt-1 text-xs font-normal text-red-600 whitespace-normal">{hint}</p>}
    </div>
  );
}
