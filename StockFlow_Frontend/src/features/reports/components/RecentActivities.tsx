'use client';

// "Hoạt động gần đây" (màn Báo cáo tổng quan): chứng từ vừa hoàn thành hoặc vừa bị hủy tại kho đang lọc (hoặc mọi kho được
// phân quyền – BR-04), mới nhất trước. Bấm mã chứng từ mở màn danh sách tương ứng và mở sẵn phiếu đó.

import React, { useEffect, useLayoutEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownToLine,
  ClipboardCheck,
  Factory,
  FileText,
  PackageCheck,
  PackageMinus,
  ShoppingBag,
  Trash2,
  Truck,
  Undo2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { documentLinkHref, toLinkDate } from '@/lib/navigation/documentLink';
import type { RecentActivity, RecentActivityType } from '../types';
import { reportService } from '../services/reportService';
import { formatMoney } from '../utils/reportFormat';

const ACTIVITY: Record<RecentActivityType, { verb: string; path: string; icon: LucideIcon }> = {
  INVOICE: { verb: 'bán hóa đơn', path: '/orders', icon: ShoppingBag },
  BOOKING: { verb: 'nhận đặt hàng', path: '/sales-booking', icon: FileText },
  SALES_RETURN: { verb: 'nhận trả hàng', path: '/sales-returns', icon: Undo2 },
  PURCHASE: { verb: 'nhập hàng', path: '/purchases', icon: ArrowDownToLine },
  PURCHASE_RETURN: { verb: 'trả hàng nhập', path: '/purchase-returns', icon: PackageMinus },
  TRANSFER_OUT: { verb: 'chuyển hàng', path: '/transfers', icon: Truck },
  TRANSFER_IN: { verb: 'nhận hàng chuyển', path: '/transfers', icon: Truck },
  STOCKTAKE: { verb: 'cân bằng kiểm kho', path: '/stocktakes', icon: ClipboardCheck },
  DISPOSAL: { verb: 'xuất hủy', path: '/disposals', icon: Trash2 },
  MATERIAL_ISSUE: { verb: 'xuất NVL sản xuất', path: '/production/material-issues', icon: Factory },
  FINISHED_GOODS: { verb: 'nhập kho thành phẩm', path: '/production/finished-goods', icon: PackageCheck },
};

/** Câu chữ khi hủy chứng từ (cancelled = true), theo loại chứng từ */
const CANCEL_VERB: Partial<Record<RecentActivityType, string>> = {
  INVOICE: 'hủy hóa đơn',
  BOOKING: 'hủy đặt hàng',
  SALES_RETURN: 'hủy phiếu trả hàng',
  PURCHASE: 'hủy phiếu nhập hàng',
  PURCHASE_RETURN: 'hủy phiếu trả hàng nhập',
  TRANSFER_OUT: 'hủy phiếu chuyển hàng',
  STOCKTAKE: 'hủy phiếu kiểm kho',
  DISPOSAL: 'hủy phiếu xuất hủy',
};

/** "vừa xong", "5 phút trước", "3 giờ trước", "2 ngày trước"; quá 30 ngày thì ghi ngày */
function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const minutes = Math.floor((Date.now() - t) / 60_000);
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days <= 30) return `${days} ngày trước`;
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function ActivityItem({ a, showWarehouse }: { a: RecentActivity; showWarehouse: boolean }) {
  const meta = ACTIVITY[a.type];
  const Icon = a.cancelled ? XCircle : meta.icon;
  const verb = a.cancelled ? CANCEL_VERB[a.type] ?? `hủy ${meta.verb}` : meta.verb;
  const href = documentLinkHref(meta.path, {
    code: a.documentCode,
    id: a.documentId,
    date: toLinkDate(a.occurredAt),
    warehouseId: a.warehouseId,
  });
  return (
    <li className="group relative flex gap-3 pb-4 last:pb-0">
      {/* Đường nối các mốc thời gian */}
      <span className="absolute left-[15px] top-8 bottom-0 w-px bg-slate-200 group-last:hidden" aria-hidden />
      <span
        className={`relative z-[1] flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-white ${
          a.cancelled ? 'border-rose-200 text-rose-500' : 'border-slate-200 text-[#677484]'
        }`}
      >
        <Icon size={15} />
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-5 text-[#15171a]">
        <span className="font-semibold">{a.userName ?? a.warehouseName}</span> vừa{' '}
        <Link href={href} className={`hover:underline ${a.cancelled ? 'text-rose-600' : 'text-[#0070f4]'}`}>
          {verb} {a.documentCode}
        </Link>
        {a.value !== null && (
          <>
            {' '}
            với giá trị <span className="font-semibold">{formatMoney(a.value)}</span>
          </>
        )}
        <div className="text-[12px] text-[#677484]">
          {timeAgo(a.occurredAt)}
          {showWarehouse && a.userName && ` · ${a.warehouseName}`}
        </div>
      </div>
    </li>
  );
}

/** Số dòng mỗi lần tải; cuộn tới cuối khung thì tải tiếp */
const PAGE_SIZE = 15;
const keyOf = (a: RecentActivity) => `${a.type}-${a.documentId}${a.cancelled ? '-huy' : ''}`;

type LoadState = 'loading' | 'idle' | 'error' | 'end';

/** Đổi chi nhánh thì màn cha đặt key mới để tải lại từ đầu */
export function RecentActivities({ warehouseId }: { warehouseId: number | null }) {
  const [items, setItems] = useState<RecentActivity[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState<string | null>(null);
  // Mốc tải: before = thời điểm dòng cuối đang có (API trả các dòng từ mốc này trở về trước, gồm cả mốc)
  const [request, setRequest] = useState<{ before?: string; attempt: number }>({ attempt: 0 });

  // Rời màn (Activity ẩn) khi đã cuộn tải thêm: quay về trang đầu để lúc hiện lại tải danh sách mới nhất
  useLayoutEffect(
    () => () => setRequest((r) => (r.before === undefined ? r : { attempt: r.attempt + 1 })),
    []
  );

  useEffect(() => {
    let stale = false;
    reportService
      .getRecentActivities({ warehouseId, limit: PAGE_SIZE, before: request.before })
      .then((list) => {
        if (stale) return;
        // Trang đầu (chưa có mốc): thay cả danh sách để hoạt động mới nhất luôn ở trên cùng;
        // trang sau: nối vào cuối, bỏ dòng trùng ở mốc nối
        setItems((prev) => {
          if (!request.before) return list;
          const seen = new Set(prev.map(keyOf));
          return [...prev, ...list.filter((a) => !seen.has(keyOf(a)))];
        });
        // Hết dữ liệu khi trả ít hơn một trang, hoặc mốc không lùi được nữa (nhiều phiếu trùng đúng thời điểm)
        const last = list[list.length - 1];
        setState(list.length < PAGE_SIZE || !last || last.occurredAt === request.before ? 'end' : 'idle');
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(err instanceof Error && err.message ? err.message : 'Không tải được hoạt động gần đây.');
        setState('error');
      });
    return () => {
      stale = true;
    };
  }, [warehouseId, request]);

  const loadMore = () => {
    if (state !== 'idle' || items.length === 0) return;
    setState('loading');
    setRequest((r) => ({ before: items[items.length - 1].occurredAt, attempt: r.attempt + 1 }));
  };

  const retry = () => {
    setState('loading');
    setError(null);
    setRequest((r) => ({ ...r, attempt: r.attempt + 1 }));
  };

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 80) loadMore();
  };

  return (
    <section className="overflow-hidden rounded-[8px] border border-slate-200 bg-white shadow-xs">
      <header className="flex min-h-10 items-center border-b border-slate-200 px-4 py-2">
        <h3 className="text-[13px] font-bold text-[#15171a]">Hoạt động gần đây</h3>
      </header>
      {/* Khung cuộn cao khoảng 15 dòng; cuộn gần cuối thì tải thêm 15 dòng */}
      <div className="max-h-[1080px] overflow-y-auto p-4" onScroll={onScroll}>
        {items.length === 0 && state === 'end' ? (
          <div className="py-6 text-center text-[12px] text-[#677484]">Chưa có hoạt động nào.</div>
        ) : (
          <ul>
            {items.map((a) => (
              <ActivityItem key={keyOf(a)} a={a} showWarehouse={warehouseId === null} />
            ))}
          </ul>
        )}
        {state === 'loading' && <div className="py-3 text-center text-[12px] text-[#677484]">Đang tải...</div>}
        {state === 'error' && (
          <div className="py-3 text-center text-[12px] text-[#677484]">
            {error}{' '}
            <button type="button" onClick={retry} className="text-[#0070f4] hover:underline cursor-pointer">
              Thử lại
            </button>
          </div>
        )}
        {state === 'idle' && (
          <button type="button" onClick={loadMore} className="mt-2 w-full py-1.5 text-center text-[12px] text-[#0070f4] hover:underline cursor-pointer">
            Xem thêm
          </button>
        )}
      </div>
    </section>
  );
}
