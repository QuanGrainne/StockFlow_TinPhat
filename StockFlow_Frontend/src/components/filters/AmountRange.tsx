'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { digitStringExceeds, MAX_FILTER_DIGITS } from '@/lib/utils/money';

function format(raw: string) {
  const [integer, fraction] = raw.split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return fraction === undefined ? grouped : grouped + ',' + fraction;
}

// Giữ số thập phân dưới dạng chuỗi trong khi gõ để không mất dấu phẩy hoặc số 0 ở cuối.
export default function AmountRange({ label, min, max, signed = false, quantity = false, onCommit }: {
  label: string;
  min: string;
  max: string;
  signed?: boolean;
  quantity?: boolean;
  onCommit: (min: string, max: string) => void;
}) {
  const [draft, setDraft] = useState([min, max]);
  const [warning, setWarning] = useState('');
  const caret = useRef<{ input: HTMLInputElement; position: number } | null>(null);
  const reversed = draft[0] !== '' && draft[1] !== '' && Number(draft[0]) > Number(draft[1]);
  const error = warning || (reversed ? label + ' từ không được lớn hơn giá trị tới.' : '');

  useLayoutEffect(() => {
    if (!caret.current) return;
    const { input, position } = caret.current;
    input.setSelectionRange(position, position);
    caret.current = null;
  }, [draft]);

  function commit(values: string[]) {
    if (values.includes('-') || (values[0] && values[1] && Number(values[0]) > Number(values[1]))) return;
    const [low, high] = values.map((s) => s ? String(Number(s)) : '');
    if (low !== min || high !== max) onCommit(low, high);
  }

  function update(input: HTMLInputElement, index: number, typedDot: boolean) {
    const pos = input.selectionStart ?? input.value.length;
    // Bàn phím số có thể gửi dấu chấm thập phân. Chỉ đổi ký tự vừa gõ,
    // giữ nguyên các dấu chấm hàng nghìn đã định dạng.
    const text = quantity && typedDot
      ? input.value.slice(0, pos - 1) + ',' + input.value.slice(pos)
      : input.value;
    const plain = text.replace(/\./g, '');
    if (!signed && plain.startsWith('-')) return setWarning(label + ' không được âm.');
    if (!(quantity ? /^\d*(,\d{0,2})?$/ : /^-?\d*$/).test(plain)) {
      return setWarning(quantity ? 'Nhập tối đa 2 chữ số sau dấu phẩy.' : 'Vui lòng nhập số tiền nguyên.');
    }

    const [whole, fraction] = plain.split(',');
    const digits = whole.replace(/^-/, '').replace(/^0+(?=\d)/, '');
    if (digitStringExceeds(digits, MAX_FILTER_DIGITS) || (digits === MAX_FILTER_DIGITS && /[1-9]/.test(fraction ?? ''))) {
      return setWarning('Giá trị tuyệt đối không được vượt quá 1.000.000.000.000.');
    }

    const integer = (whole.startsWith('-') ? '-' : '') + digits;
    const raw = fraction === undefined ? integer : (integer || '0') + '.' + fraction;
    const formatted = format(raw);
    // Đếm ký tự có nghĩa bên phải con trỏ để giữ vị trí khi thêm/bớt dấu chấm.
    let position = formatted.length;
    let remaining = text.slice(pos).replace(/\./g, '').length;
    while (position > 0 && remaining > 0) {
      if (formatted[--position] !== '.') remaining--;
    }
    if (formatted[position - 1] === '.' && text[pos - 1] !== '.') position--;
    caret.current = { input, position };
    const next = draft.map((value, i) => i === index ? raw : value);
    setWarning('');
    setDraft(next);
    if (quantity) commit(next);
  }

  function finish() {
    if (draft.includes('-')) {
      setWarning('Nhập số tiền sau dấu âm.');
      return;
    }
    setWarning('');
    if (reversed) return;
    setDraft(draft.map((s) => s ? String(Number(s)) : ''));
    if (!quantity) commit(draft);
  }

  return (
    <div className="space-y-1.5">
      {['Từ', quantity ? 'Đến' : 'Tới'].map((prefix, index) => (
        <label key={prefix} className={`flex items-center h-8 rounded-lg border bg-white overflow-hidden ${error ? 'border-red-500' : 'border-slate-300 focus-within:border-blue-500'}`}>
          <span className="px-2 text-xs text-slate-500 w-11">{prefix}</span>
          <input
            aria-label={label + ' ' + prefix}
            aria-invalid={!!error}
            inputMode={signed ? 'text' : quantity ? 'decimal' : 'numeric'}
            value={format(draft[index])}
            onChange={(e) => {
              const event = e.nativeEvent as InputEvent;
              update(e.currentTarget, index, event.inputType === 'insertText' && event.data === '.');
            }}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text');
              const valid = quantity ? /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/ : /^-?(?:\d+|\d{1,3}(?:\.\d{3})+)$/;
              if (!valid.test(text)) {
                e.preventDefault();
                setWarning('Dùng dấu chấm để phân cách hàng nghìn' + (quantity ? ' và dấu phẩy cho phần lẻ.' : '.'));
              }
            }}
            onBlur={finish}
            onKeyDown={(e) => { if (e.key === 'Enter') finish(); }}
            placeholder="Nhập giá trị"
            className="min-w-0 flex-1 px-2 text-xs outline-none"
          />
        </label>
      ))}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
