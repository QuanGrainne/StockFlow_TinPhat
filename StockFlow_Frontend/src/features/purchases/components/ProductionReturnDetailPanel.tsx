'use client';

// Chi tiết phiếu nhập lại NVL thừa của lệnh sản xuất (mã PN) ở màn Nhập hàng: không có nhà cung cấp / công nợ / thanh toán,
// chỉ xem (phiếu do lệnh sản xuất sinh ra, không sửa / hủy ở đây). Giá nhập lại = giá lúc xuất NVL cho lệnh.

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { RefreshCcw } from 'lucide-react';
import { documentLinkHref, toLinkDate } from '@/lib/navigation/documentLink';
import { formatDateTimeVN } from '@/lib/utils/date';
import { ProductCodeLink } from '@/components/links/EntityLinks';
import { purchaseService } from '../services/purchaseService';
import type { ProductionReturnDetail } from '../types';

const money = new Intl.NumberFormat('vi-VN');
const qtyFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

export function ProductionReturnDetailPanel({ stockIssueId }: { stockIssueId: number }) {
  const [state, setState] = useState<{ id: number; detail: ProductionReturnDetail | null; error: string | null }>({
    id: 0,
    detail: null,
    error: null,
  });
  const loading = state.id !== stockIssueId;

  useEffect(() => {
    let stale = false;
    purchaseService
      .getProductionReturn(stockIssueId)
      .then((detail) => {
        if (!stale) setState({ id: stockIssueId, detail, error: null });
      })
      .catch((err: unknown) => {
        if (!stale)
          setState({
            id: stockIssueId,
            detail: null,
            error: err instanceof Error ? err.message : 'Không tải được phiếu nhập lại nguyên vật liệu',
          });
      });
    return () => {
      stale = true;
    };
  }, [stockIssueId]);

  if (loading) {
    return (
      <div className="py-10 flex flex-col items-center justify-center text-slate-400 gap-2">
        <RefreshCcw size={18} className="animate-spin text-[#0070f4]" />
        <span className="text-xs">Đang tải phiếu nhập lại nguyên vật liệu...</span>
      </div>
    );
  }
  if (!state.detail) {
    return <div className="py-8 text-center text-xs text-[#fb2c36]">{state.error}</div>;
  }

  const d = state.detail;
  const writtenOff = d.items.some((i) => i.writtenOffQty > 0);
  return (
    <>
      <div className="mb-4">
        <div className="flex items-center gap-2.5 mb-2">
          <span className="text-base font-bold text-slate-900 font-mono">{d.code}</span>
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-[#e6f8ec] text-[#16a34a] border-[#bbf7d0]">
            Nhập lại NVL sản xuất
          </span>
        </div>
        <div className="grid grid-cols-3 gap-x-8 gap-y-1.5 text-xs text-slate-600">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Người nhập:</span>
            <span className="font-medium text-slate-800">{d.createdByName}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Thời gian nhập:</span>
            <span className="font-medium text-slate-800">{formatDateTimeVN(d.returnDate)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Kho nhập:</span>
            <span className="font-semibold text-slate-800">{d.warehouseName}</span>
          </div>
        </div>
        <div className="mt-2 text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
          <div>
            <span className="text-slate-400">Nguồn: </span>
            <span className="text-slate-700">NVL xuất thừa của lệnh sản xuất </span>
            <Link
              href={documentLinkHref('/production', {
                code: d.productionOrderCode,
                id: d.productionOrderId,
                date: toLinkDate(d.productionOrderDate),
              })}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="font-mono font-semibold text-[#0070f4] hover:underline"
              title={`Mở lệnh sản xuất ${d.productionOrderCode}`}
            >
              {d.productionOrderCode}
            </Link>
          </div>
          {d.finishedProductCode && (
            <div>
              <span className="text-slate-400">Thành phẩm: </span>
              <span className="text-slate-700">
                {d.finishedProductName} ({d.finishedProductCode})
              </span>
            </div>
          )}
          <div>
            <span className="text-slate-400">Nhà cung cấp: </span>
            <span className="text-slate-500">Không có (nhập lại nội bộ, không phát sinh công nợ)</span>
          </div>
        </div>
      </div>

      <div className="border border-slate-200 rounded-[8px] overflow-hidden mb-3">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-[#f7f8f9] border-b border-slate-200 font-semibold text-[#677484]">
            <tr>
              <th className="py-2 px-3 w-10 text-center">STT</th>
              <th className="py-2 px-3 w-32">Mã hàng</th>
              <th className="py-2 px-3">Tên hàng hóa</th>
              <th className="py-2 px-3 w-16 text-center">ĐVT</th>
              <th className="py-2 px-3 w-24 text-right" title="Phần NVL thừa được xử lý ở phiếu này">SL thừa</th>
              <th className="py-2 px-3 w-24 text-right">SL nhập lại</th>
              {writtenOff && (
                <th className="py-2 px-3 w-24 text-right" title="Phần thừa không nhập lại (hỏng / mất)">
                  Hao hụt
                </th>
              )}
              <th className="py-2 px-3 w-28 text-right" title="Giá lúc xuất NVL cho lệnh">
                Giá nhập
              </th>
              <th className="py-2 px-3 w-28 text-right">Thành tiền</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {d.items.map((it, idx) => (
              <tr key={`${it.materialId}-${idx}`}>
                <td className="py-2 px-3 text-center text-slate-400">{idx + 1}</td>
                <td className="py-2 px-3 font-mono font-semibold">
                  <ProductCodeLink code={it.materialCode} productId={it.materialId} />
                </td>
                <td className="py-2 px-3">{it.materialName}</td>
                <td className="py-2 px-3 text-center text-slate-500">{it.unitName}</td>
                <td className="py-2 px-3 text-right">{qtyFmt.format(it.settledQty)}</td>
                <td className="py-2 px-3 text-right font-semibold">{qtyFmt.format(it.returnedQty)}</td>
                {writtenOff && (
                  <td className={`py-2 px-3 text-right ${it.writtenOffQty > 0 ? 'text-[#b91c1c]' : ''}`}>
                    {qtyFmt.format(it.writtenOffQty)}
                  </td>
                )}
                <td className="py-2 px-3 text-right font-mono">{money.format(it.unitPrice)} đ</td>
                <td className="py-2 px-3 text-right font-mono font-semibold">{money.format(it.amount)} đ</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="text-xs text-slate-600 max-w-xl">
          <div className="text-slate-400 mb-1">Lý do / ghi chú</div>
          <div className="p-2.5 border border-slate-200 rounded-[8px] bg-slate-50/60 min-h-[40px]">
            {d.reason || 'Không có ghi chú.'}
          </div>
        </div>
        <dl className="text-xs min-w-[260px] space-y-1.5">
          <div className="flex justify-between">
            <dt className="text-slate-500">Số mặt hàng:</dt>
            <dd className="font-semibold">{d.items.length}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">Tổng SL nhập lại:</dt>
            <dd className="font-semibold">{qtyFmt.format(d.totalQuantity)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">Tổng giá trị nhập lại:</dt>
            <dd className="font-semibold font-mono">{money.format(d.totalAmount)} đ</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">Cần trả NCC:</dt>
            <dd className="font-mono">0 đ</dd>
          </div>
        </dl>
      </div>
    </>
  );
}
