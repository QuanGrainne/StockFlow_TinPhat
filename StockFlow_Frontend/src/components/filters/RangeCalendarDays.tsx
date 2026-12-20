import { formatDateOnlyVN, toISODate } from '@/lib/utils/date';

/** So sánh ngày địa phương để vẫn chọn được cùng ngày dù hai mốc khác giờ. */
export default function RangeCalendarDays({ month, from, to, start, onSelect }: {
  month: Date;
  from: Date;
  to: Date;
  start: boolean;
  onSelect: (date: Date) => void;
}) {
  const year = month.getFullYear();
  const index = month.getMonth();
  const offset = (new Date(year, index, 1).getDay() + 6) % 7;
  const count = new Date(year, index + 1, 0).getDate();
  const cells = Math.max(35, Math.ceil((offset + count) / 7) * 7);
  const selected = toISODate(start ? from : to);
  const limit = toISODate(start ? to : from);
  const hint = start ? 'Từ ngày không được sau ngày kết thúc.' : 'Đến ngày không được trước ngày bắt đầu.';

  return (
    <div className="grid grid-cols-7 gap-y-1 text-center text-xs">
      {Array.from({ length: cells }, (_, i) => {
        const date = new Date(year, index, i - offset + 1);
        const key = toISODate(date);
        const disabled = start ? key > limit : key < limit;
        return (
          <button
            key={key}
            type="button"
            disabled={disabled}
            title={disabled ? hint : undefined}
            aria-label={(start ? 'Từ ngày ' : 'Đến ngày ') + formatDateOnlyVN(date)}
            aria-pressed={selected === key}
            onClick={() => onSelect(date)}
            className="h-8 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
          >
            <span className={`w-7 h-7 flex items-center justify-center rounded-full transition ${
              disabled ? 'text-slate-300 opacity-60 line-through'
                : selected === key ? 'bg-[#0070f4] text-white font-bold shadow-xs'
                : date.getMonth() === index ? 'text-[#15171a] hover:bg-[#f7f8f9] font-medium'
                : 'text-slate-300 hover:bg-[#f7f8f9]'
            }`}>
              {date.getDate()}
            </span>
          </button>
        );
      })}
    </div>
  );
}
