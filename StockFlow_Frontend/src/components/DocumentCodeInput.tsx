import { useId, useState, type Ref } from 'react';
import { documentCodeError, documentCodeInputError, type DocumentPrefix } from '@/utils/documentCode';

type Props = {
  prefix: DocumentPrefix;
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  inputRef?: Ref<HTMLInputElement>;
};

export default function DocumentCodeInput({ prefix, value, onChange, readOnly, inputRef }: Props) {
  const hintId = useId();
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const validationError = readOnly ? null : documentCodeError(value, prefix);
  const error = readOnly ? null : blockedReason ?? validationError;

  function acceptInput(next: string) {
    const reason = documentCodeInputError(next);
    setBlockedReason(reason);
    return !reason;
  }

  function canInsert(input: HTMLInputElement, text: string) {
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? start;
    return acceptInput(value.slice(0, start) + text + value.slice(end));
  }

  return (
    <div className="w-44 shrink-0">
      <input
        ref={inputRef}
        type="text"
        aria-label="Mã phiếu"
        aria-describedby={readOnly ? undefined : hintId}
        aria-invalid={!!validationError}
        value={value}
        readOnly={readOnly}
        onBeforeInput={(e) => {
          if (!readOnly && e.data && !canInsert(e.currentTarget, e.data)) e.preventDefault();
        }}
        onPaste={(e) => {
          if (!readOnly && !canInsert(e.currentTarget, e.clipboardData.getData('text/plain'))) {
            e.preventDefault();
          }
        }}
        onChange={(e) => {
          if (acceptInput(e.target.value)) onChange(e.target.value);
        }}
        onBlur={() => {
          setBlockedReason(null);
          if (!readOnly && !validationError) onChange(value.trim().toUpperCase());
        }}
        placeholder="Mã phiếu tự động"
        className={`w-full h-8 px-2.5 rounded-lg border text-[13px] placeholder-[#677484] focus:outline-none read-only:bg-slate-100 ${
          error ? 'border-red-500' : 'border-slate-300 focus:border-[#0070f4]'
        }`}
      />
      {!readOnly && (
        <p id={hintId} aria-live="polite" className={`mt-1 text-xs ${error ? 'text-red-600' : 'text-slate-500'}`}>
          {error ?? 'Để trống để tự động tạo mã.'}
        </p>
      )}
    </div>
  );
}
