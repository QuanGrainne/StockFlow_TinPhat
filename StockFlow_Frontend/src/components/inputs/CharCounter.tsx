// src/components/inputs/CharCounter.tsx
// Bộ đếm ký tự đặt dưới ô ghi chú / mô tả. Ô nhập vẫn phải đặt maxLength cùng giới hạn:
// maxLength cắt âm thầm khi dán nội dung dài, nên cần báo cho người dùng biết đã chạm giới hạn.

export function CharCounter({
  value,
  max,
  compact = false,
}: {
  value: string;
  max: number;
  /** Chỉ hiện số đếm (ô nằm trên thanh hẹp, không có chỗ cho dòng thông báo) */
  compact?: boolean;
}) {
  const full = value.length >= max;
  const count = (
    <span
      className={`tabular-nums shrink-0 ${full ? 'text-amber-600 font-medium' : 'text-[#677484]'}`}
      title={full ? `Đã đạt giới hạn tối đa ${max} ký tự` : undefined}
    >
      {value.length}/{max}
    </span>
  );
  if (compact) return <span className="text-[11px] shrink-0">{count}</span>;
  return (
    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px]">
      <span className="text-amber-600 font-medium">
        {full ? `Đã đạt giới hạn tối đa ${max} ký tự, phần vượt quá không được nhập.` : ''}
      </span>
      {count}
    </div>
  );
}
