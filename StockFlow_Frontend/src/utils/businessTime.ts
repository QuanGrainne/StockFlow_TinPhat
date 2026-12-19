// API timestamps without an offset are already in Vietnam wall time.
export function vnMinute(input: string | Date = new Date()): string {
  if (typeof input === 'string' && !/(Z|[+-]\d\d:\d\d)$/i.test(input))
    return input.replace(' ', 'T').slice(0, 16);
  return new Date(new Date(input).getTime() + 7 * 3600000).toISOString().slice(0, 16);
}

export const vnToday = () => vnMinute().slice(0, 10);
export const vnIso = (minute: string) => new Date(minute + '+07:00').toISOString();

export function actualError(value: string, label: string, earliest?: string | null) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !Number.isFinite(Date.parse(value + '+07:00')))
    return `${label} không hợp lệ.`;
  if (value > vnMinute()) return `${label} không được ở tương lai.`;
  if (earliest && value < vnMinute(earliest))
    return `${label} không được trước ${vnMinute(earliest).replace('T', ' ')}.`;
  return null;
}

export function deliveryError(value?: string | null, ordered?: string | null, original?: string | null) {
  if (!value || value === original) return null;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !Number.isFinite(Date.parse(value + '+07:00')))
    return 'Thời gian giao hàng không hợp lệ.';
  if (ordered && value < ordered) return 'Thời gian giao hàng không được trước thời gian đặt hàng.';
  if (value < vnMinute()) return 'Thời gian giao hàng dự kiến không được ở quá khứ.';
  return null;
}
