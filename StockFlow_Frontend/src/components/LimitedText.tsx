'use client';

import { useId, useState, type ClipboardEvent, type ComponentPropsWithRef, type InputEvent } from 'react';

type Field = HTMLInputElement | HTMLTextAreaElement;
type Props = {
  wrapperClassName?: string;
} & (
  | ({ as: 'input' } & ComponentPropsWithRef<'input'>)
  | ({ as: 'textarea' } & ComponentPropsWithRef<'textarea'>)
);

export default function LimitedText({ wrapperClassName, ...props }: Props) {
  const hintId = useId();
  const [blocked, setBlocked] = useState(false);
  const limit = props.maxLength ?? 500;
  const length = String(props.value ?? '').length;
  const editable = !props.disabled && !props.readOnly;

  function exceeds(field: Field, inserted: string) {
    const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
    return field.value.length - selected + inserted.length > limit;
  }

  const guard = {
    maxLength: limit,
    'aria-describedby': editable ? hintId : undefined,
    onBeforeInput(e: InputEvent<Field>) {
      if (e.data && exceeds(e.currentTarget, e.data)) {
        e.preventDefault();
        setBlocked(true);
      }
    },
    onPaste(e: ClipboardEvent<Field>) {
      const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      if (exceeds(e.currentTarget, text)) {
        e.preventDefault();
        setBlocked(true);
      }
    },
    onInput: () => setBlocked(false),
    onBlur: () => setBlocked(false),
  };

  function renderField() {
    if (props.as === 'textarea') {
      const { as: TextArea, ...field } = props;
      return <TextArea {...field} {...guard} />;
    }
    const { as: Input, ...field } = props;
    return <Input {...field} {...guard} />;
  }

  const warning = blocked || length >= limit;
  return (
    <span className={`block min-w-0 ${wrapperClassName ?? ''}`}>
      {renderField()}
      {editable && (
        <span id={hintId} className={`mt-0.5 flex flex-wrap items-center gap-x-1 text-[11px] leading-4 not-italic ${warning ? 'text-red-600' : 'text-slate-500'}`}>
          <span aria-live="polite">
            {limit === 0
              ? 'Không còn chỗ để nhập thêm.'
              : blocked ? `Không thể nhập quá ${limit} ký tự.` : length >= limit ? `Tối đa ${limit} ký tự.` : ''}
          </span>
          <span className="ml-auto tabular-nums">{length}/{limit}</span>
        </span>
      )}
    </span>
  );
}
