'use client';

// Bảng báo cáo dùng chung — cùng kiểu bảng / footer của màn danh sách (Hóa đơn, Xuất hủy):
// tiêu đề bảng dính trên cùng (nền #f7f8f9, chữ 12px), dòng Tổng cộng in đậm ở đầu bảng, dòng 13px,
// footer 40px "Hiển thị x - y trên N …" + chọn số dòng + nút trang trước / sau. Kèm khung báo lỗi.

import React from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, Inbox, RefreshCcw } from 'lucide-react';

export interface ReportColumn<T> {
  key: string;
  title: string;
  align?: 'right' | 'center';
  /** Ô dữ liệu */
  render: (row: T) => React.ReactNode;
  /** Ô dòng Tổng cộng (bỏ trống = ô rỗng) */
  total?: React.ReactNode;
}

const thCls = 'sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-3 border-b border-slate-200 whitespace-nowrap';
const alignCls = (a?: 'right' | 'center') => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : '');

interface ReportTableProps<T> {
  columns: ReportColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  loading: boolean;
  /** Có dòng Tổng cộng (khi có dữ liệu) */
  showTotals: boolean;
  /** Nhãn ô đầu của dòng Tổng cộng */
  totalLabel?: string;
  emptyText: string;
  minWidth: number;
}

export function ReportTable<T>({ columns, rows, rowKey, loading, showTotals, totalLabel = 'Tổng cộng', emptyText, minWidth }: ReportTableProps<T>) {
  const colSpan = columns.length;
  return (
    <div className="flex-1 min-h-0 overflow-auto">
      <table className="w-full text-left border-collapse" style={{ minWidth }}>
        <thead className="text-[12px] font-semibold text-[#677484]">
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`${thCls} ${alignCls(c.align)}`}>
                {c.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {showTotals && rows.length > 0 && (
            <tr className="bg-white/75 font-bold">
              {columns.map((c, i) => (
                <td key={c.key} className={`py-2.5 px-3 whitespace-nowrap ${alignCls(c.align)}`}>
                  {i === 0 ? totalLabel : c.total ?? ''}
                </td>
              ))}
            </tr>
          )}
          {loading && rows.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="py-20 text-center text-[#677484]">
                <RefreshCcw size={18} className="animate-spin mx-auto mb-2 text-[#0070f4]" />
                Đang tải báo cáo...
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="py-24 text-center text-[#677484]">
                <Inbox size={28} className="mx-auto mb-2 text-[#0070f4]" />
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={rowKey(r)} className={`hover:bg-[#f7f8f9] transition-opacity ${loading ? 'opacity-60' : ''}`}>
                {columns.map((c) => (
                  <td key={c.key} className={`py-2.5 px-3 ${alignCls(c.align)}`}>
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

const PAGE_SIZES = [20, 50, 100];

interface ReportFooterProps {
  /** Đơn vị đếm, VD "dòng", "khách hàng" */
  unit: string;
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number, pageSize: number) => void;
}

/** Footer phân trang giống màn Hóa đơn */
export function ReportFooter({ unit, page, pageSize, total, onChange }: ReportFooterProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, total);
  const navBtn =
    'flex h-7 w-7 items-center justify-center rounded-[6px] border border-slate-300 bg-white hover:bg-[#f7f8f9] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed';

  return (
    <footer className="h-10 bg-white/82 backdrop-blur-[2px] border-t border-slate-200 px-4 flex items-center justify-between text-[12px] text-[#677484] shrink-0">
      <div className="flex items-center gap-3">
        <span>
          Hiển thị{' '}
          <strong className="text-[#15171a]">
            {start} - {end}
          </strong>{' '}
          trên <strong className="text-[#15171a]">{total}</strong> {unit}
        </span>
        <select
          value={pageSize}
          onChange={(e) => onChange(1, Number(e.target.value))}
          className="h-7 rounded-[6px] border border-slate-300 bg-white px-1.5 text-[12px] text-[#15171a] focus:outline-none focus:border-[#0070f4] cursor-pointer"
          aria-label="Số dòng mỗi trang"
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n} dòng
            </option>
          ))}
        </select>
      </div>
      {pageCount > 1 && (
        <div className="flex items-center gap-1">
          <button type="button" disabled={safePage <= 1} onClick={() => onChange(safePage - 1, pageSize)} className={navBtn} aria-label="Trang trước">
            <ChevronLeft size={14} />
          </button>
          <span className="px-2 font-semibold text-[#15171a]">
            {safePage}/{pageCount}
          </span>
          <button
            type="button"
            disabled={safePage >= pageCount}
            onClick={() => onChange(safePage + 1, pageSize)}
            className={navBtn}
            aria-label="Trang sau"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </footer>
  );
}

/** Mã hàng / khách / NCC bấm được: mở màn danh sách tương ứng ở tab mới, mở sẵn đúng dòng */
export function ReportCodeLink({ href, code }: { href?: string; code: string }) {
  if (!href) return <span className="font-mono font-medium text-[#15171a]">{code}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-mono font-medium text-[#0070f4] hover:underline whitespace-nowrap"
      title={`Mở ${code} ở tab mới`}
    >
      {code}
    </a>
  );
}

export function ReportError({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-2 py-20 text-center text-[#677484]">
      <AlertCircle size={28} className="text-rose-500" />
      <div className="font-semibold text-[#15171a]">{title}</div>
      <div className="max-w-md text-xs">{description}</div>
      <button
        type="button"
        onClick={onRetry}
        className="mt-1 inline-flex items-center px-3 h-8 rounded-[8px] border border-slate-300 bg-white hover:bg-[#f7f8f9] font-medium text-[13px] text-[#15171a] cursor-pointer"
      >
        Thử lại
      </button>
    </div>
  );
}
