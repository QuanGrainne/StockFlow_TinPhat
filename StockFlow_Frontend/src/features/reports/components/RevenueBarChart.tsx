'use client';

// Biểu đồ cột doanh thu thuần (màn Báo cáo tổng quan) – SVG thuần, không thêm thư viện.
// Trục tung rút gọn (tr / tỷ), đường 0, tooltip khi rê chuột (doanh thu thuần + lợi nhuận gộp).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatMoney, formatMoneyShort } from '../utils/reportFormat';
import { fixedTicks } from '../utils/chartTicks';

export interface RevenueBar {
  /** Nhãn dưới cột (VD "01", "T2") */
  label: string;
  /** Nhãn đầy đủ trong tooltip (VD "01/11/2026", "Thứ hai") */
  title: string;
  netRevenue: number;
  grossProfit: number;
}

const HEIGHT = 280;
const MARGIN = { top: 12, right: 12, bottom: 28, left: 52 };
const BAR_COLOR = '#0070f4';

export function RevenueBarChart({ bars }: { bars: RevenueBar[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidth(Math.floor(w));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const plotW = Math.max(120, width - MARGIN.left - MARGIN.right);
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;

  const { ticks, yMin, yMax } = useMemo(() => {
    const values = bars.map((b) => b.netRevenue);
    // Trục tung chia đúng 10 khoảng; doanh thu lớn hơn thì bước tự tăng (VD 0 → 250 tr, 0 → 1,5 tỷ)
    const t = fixedTicks(Math.min(0, ...values), Math.max(0, ...values), 10);
    return { ticks: t, yMin: t[0], yMax: t[t.length - 1] };
  }, [bars]);

  const y = (v: number) => MARGIN.top + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;
  const slot = plotW / Math.max(1, bars.length);
  const barW = Math.max(4, Math.min(36, slot * 0.6));
  const x = (i: number) => MARGIN.left + slot * i + slot / 2;
  // Nhiều cột (VD 31 ngày) thì thưa nhãn bớt cho khỏi chồng nhau
  const labelEvery = Math.max(1, Math.ceil(28 / slot));
  const hovered = hover === null ? null : bars[hover];

  return (
    <div ref={containerRef} className="relative w-full select-none" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={HEIGHT} role="img" aria-label="Biểu đồ cột doanh thu thuần">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={MARGIN.left} x2={MARGIN.left + plotW} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#94a3b8' : '#eef2f6'} />
            <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="#677484">
              {formatMoneyShort(t)}
            </text>
          </g>
        ))}

        {bars.map((b, i) => {
          const top = y(Math.max(0, b.netRevenue));
          const h = Math.abs(y(b.netRevenue) - y(0));
          return (
            <g key={`${b.label}-${i}`}>
              {/* Vùng rê chuột rộng hết khe để dễ chọn cột thấp */}
              <rect x={x(i) - slot / 2} y={MARGIN.top} width={slot} height={plotH} fill={hover === i ? '#f1f6ff' : 'transparent'} onMouseEnter={() => setHover(i)} />
              {h > 0 && (
                <rect
                  x={x(i) - barW / 2}
                  y={top}
                  width={barW}
                  height={Math.max(1, h)}
                  rx={2}
                  fill={b.netRevenue < 0 ? '#e11d48' : BAR_COLOR}
                  opacity={hover === null || hover === i ? 1 : 0.55}
                  pointerEvents="none"
                />
              )}
              {i % labelEvery === 0 && (
                <text x={x(i)} y={HEIGHT - 8} textAnchor="middle" fontSize={11} fill="#677484" pointerEvents="none">
                  {b.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hovered && hover !== null && (
        <div
          className="pointer-events-none absolute z-10 w-[250px] whitespace-nowrap rounded-[8px] border border-slate-200 bg-white px-3 py-2 text-[12px] shadow-[0_6px_20px_rgba(0,0,0,0.12)]"
          style={{ left: Math.min(Math.max(0, x(hover) - 125), width - 252), top: 4 }}
        >
          <div className="mb-1 font-semibold text-[#15171a]">{hovered.title}</div>
          <div className="flex justify-between gap-4">
            <span className="text-[#677484]">Doanh thu thuần</span>
            <span className="font-semibold text-[#15171a]">{formatMoney(hovered.netRevenue)}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-[#677484]">Lợi nhuận gộp</span>
            <span className={`font-semibold ${hovered.grossProfit < 0 ? 'text-rose-600' : 'text-[#15171a]'}`}>{formatMoney(hovered.grossProfit)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
