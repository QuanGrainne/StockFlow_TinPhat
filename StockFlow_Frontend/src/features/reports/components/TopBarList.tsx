'use client';

// Danh sách Top 10 dạng thanh ngang (màn Báo cáo tổng quan): tên trên thanh, giá trị rút gọn cuối thanh,
// trục dưới chia 6 khoảng (đường lưới dọc), giá trị rút gọn ở cuối thanh, rê chuột vào một dòng thì hiện bong bóng số liệu đầy đủ ở đầu thanh,
// bấm dòng mở trang chi tiết ở tab mới.

import React, { useState } from 'react';
import Link from 'next/link';
import { fixedTicks } from '../utils/chartTicks';

export interface TopBarItem {
  key: string | number;
  label: string;
  /** Dòng phụ nhỏ (VD mã hàng) */
  sub?: string;
  value: number;
  /** Giá trị rút gọn cuối thanh */
  display: string;
  /** Giá trị đầy đủ trong bong bóng khi rê chuột */
  fullDisplay: string;
  /** Bấm dòng mở trang chi tiết (hàng hóa / khách hàng) ở tab mới */
  href?: string;
}

/** Số khoảng chia trên trục */
const AXIS_INTERVALS = 6;
/** Khung luôn giữ chỗ cho đủ 10 dòng: ít hàng / khách hơn thì thêm dòng trống vô hình (khung không co lại) */
const SLOTS = 10;

/** Dòng trống giữ chỗ, cùng chiều cao với một dòng thật */
function PlaceholderRows({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: Math.max(0, count) }, (_, i) => (
        <li key={`slot-${i}`} aria-hidden className="invisible">
          <div className="py-0.5">
            <div className="mb-1 text-[12px]">&nbsp;</div>
            <div className="h-4" />
          </div>
        </li>
      ))}
    </>
  );
}
/** Khoảng lề của vùng thanh: trái = cột số thứ tự; phải chừa chỗ cho nửa nhãn mốc cuối (căn giữa) */
const TRACK_LEFT = 22;
const TRACK_RIGHT = 20;

/** Cả dòng bấm được: mở href ở tab mới; không có href thì chỉ hiển thị */
function RowLink({ href, label, children }: { href?: string; label: string; children: React.ReactNode }) {
  if (!href) return <div className="cursor-default">{children}</div>;
  return (
    <Link
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`Xem ${label}`}
      className="block rounded-[6px] -mx-1 px-1 py-0.5 hover:bg-[#f1f6ff]/70 cursor-pointer"
    >
      {children}
    </Link>
  );
}

export function TopBarList({
  items,
  emptyText,
  formatTick,
}: {
  items: TopBarItem[];
  emptyText: string;
  /** Định dạng nhãn mốc trục (VD 2 tr / 150) */
  formatTick: (value: number) => string;
}) {
  const [hover, setHover] = useState<string | number | null>(null);

  if (items.length === 0) {
    // Không có dữ liệu: vẫn giữ chiều cao 10 dòng, ghi chú ở giữa khung
    return (
      <div className="relative flex flex-1 flex-col">
        <ol className="flex-1 space-y-3">
          <PlaceholderRows count={SLOTS} />
        </ol>
        {/* Giữ chỗ hàng nhãn trục để khung trống cao bằng khung có dữ liệu */}
        <div className="mt-2 h-4" aria-hidden />
        <div className="absolute inset-0 flex items-center justify-center text-[13px] text-[#677484]">{emptyText}</div>
      </div>
    );
  }
  const ticks = fixedTicks(0, Math.max(...items.map((i) => Math.abs(i.value))), AXIS_INTERVALS);
  const axisMax = ticks[ticks.length - 1] || 1;
  const tickPct = (t: number) => (t / axisMax) * 100;

  // Trục mốc luôn nằm ở đáy khung (khung cha giãn hết chiều cao), đường lưới kéo dài tới trục dù ít dòng
  return (
    <div className="relative flex flex-1 flex-col">
      {/* Đường lưới dọc theo các mốc, nằm sau các thanh */}
      <div className="pointer-events-none absolute top-0 bottom-6" style={{ left: TRACK_LEFT, right: TRACK_RIGHT }} aria-hidden>
        {ticks.map((t) => (
          <span
            key={t}
            className={`absolute top-0 bottom-0 w-px ${t === 0 ? 'bg-slate-400' : 'bg-slate-200'}`}
            style={{ left: `${tickPct(t)}%` }}
          />
        ))}
      </div>

      <ol className="relative flex-1 space-y-3" onMouseLeave={() => setHover(null)}>
        {items.map((it, idx) => {
          const pct = Math.max(0.5, (Math.abs(it.value) / axisMax) * 100);
          const active = hover === it.key;
          return (
            <li key={it.key} onMouseEnter={() => setHover(it.key)}>
              <RowLink href={it.href} label={it.label}>
                <div className="mb-1 flex items-baseline gap-1.5 text-[12px]">
                  <span className="w-4 shrink-0 text-right text-[#677484]">{idx + 1}.</span>
                  <span className="min-w-0 truncate text-[#15171a]" title={it.label}>
                    {it.label}
                  </span>
                  {it.sub && <span className="shrink-0 font-mono text-[11px] text-[#677484]">{it.sub}</span>}
                </div>
                <div className="flex items-center" style={{ paddingLeft: TRACK_LEFT, paddingRight: TRACK_RIGHT }}>
                  <div className="relative h-4 min-w-0 flex-1">
                    <div
                      className={`h-full rounded-r-[3px] transition-opacity ${it.value < 0 ? 'bg-rose-500' : 'bg-[#0070f4]'} ${
                        hover === null || active ? 'opacity-100' : 'opacity-60'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                    {/* Giá trị rút gọn ngay cuối thanh (thanh dài thì ghi bên trong) – ẩn khi đang hiện bong bóng */}
                    {!active && (
                      <span
                        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] font-semibold ${
                          pct > 82 ? 'pr-1.5 text-white' : 'pl-1.5 text-[#15171a]'
                        }`}
                        style={pct > 82 ? { right: `${100 - pct}%` } : { left: `${pct}%` }}
                      >
                        {it.display}
                      </span>
                    )}
                    {active && (
                      // Bong bóng ở đầu thanh; thanh dài thì lật vào trong để không tràn khung
                      <div
                        className="pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 whitespace-nowrap rounded-[6px] border border-white bg-[#0070f4] px-2 py-1 text-[12px] font-semibold text-white shadow-[0_4px_12px_rgba(0,0,0,0.18)]"
                        style={pct > 55 ? { right: `${100 - pct}%`, marginRight: 6 } : { left: `${pct}%`, marginLeft: 6 }}
                      >
                        {it.fullDisplay} – {it.label}
                      </div>
                    )}
                  </div>
                </div>
              </RowLink>
            </li>
          );
        })}
        <PlaceholderRows count={SLOTS - items.length} />
      </ol>

      {/* Nhãn mốc trục */}
      <div className="relative mt-2 h-4 text-[11px] text-[#677484]" style={{ marginLeft: TRACK_LEFT, marginRight: TRACK_RIGHT }}>
        {ticks.map((t, i) => (
          <span
            key={t}
            className="absolute top-0 whitespace-nowrap"
            style={{
              left: `${tickPct(t)}%`,
              transform: i === 0 ? 'none' : 'translateX(-50%)',
            }}
          >
            {formatTick(t)}
          </span>
        ))}
      </div>
    </div>
  );
}
