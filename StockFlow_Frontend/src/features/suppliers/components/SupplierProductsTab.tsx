'use client';

// Tab "Mặt hàng cung cấp" của form nhà cung cấp (BUG-03): NCC có bán mặt hàng nào, giá chào, SL tối thiểu,
// số ngày giao, NCC ưu tiên. Dữ liệu này dùng để gợi ý NCC khi lập phiếu đặt hàng nhập.

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Search, Star, Trash2 } from 'lucide-react';
import { productService, type BackendProduct } from '@/features/products/services/productService';
import { NumberInput } from '@/components/inputs/NumberInput';
import { acceptDigits, MAX_QUANTITY_DIGITS, MAX_UNIT_PRICE, MAX_UNIT_PRICE_DIGITS } from '@/lib/utils/money';

/** Một dòng đang sửa trên form */
export interface SupplierProductRow {
  productId: number;
  productCode: string;
  productName: string;
  unitName: string;
  supplierSku: string;
  quotedPrice: number;
  minOrderQty: number | null;
  leadTimeDays: number | null;
  isPreferred: boolean;
}

interface SupplierProductsTabProps {
  rows: SupplierProductRow[];
  onChange: (rows: SupplierProductRow[]) => void;
}

const cellInputCls =
  'w-full h-8 px-2 rounded-[8px] border border-slate-300 bg-white text-[13px] text-[#15171a] focus:outline-none focus:border-[#0070f4]';

export default function SupplierProductsTab({ rows, onChange }: SupplierProductsTabProps) {
  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState<BackendProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // Tìm hàng hóa đang kinh doanh, chờ 300 ms sau lần gõ cuối
  useEffect(() => {
    const kw = keyword.trim();
    if (!kw) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      setSearching(true);
      productService
        .getProducts({ search: kw, status: 'ACTIVE' })
        .then((list) => setResults(list.slice(0, 20)))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setShowResults(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const addProduct = (p: BackendProduct) => {
    if (rows.some((r) => r.productId === p.productId)) return;
    onChange([
      ...rows,
      {
        productId: p.productId,
        productCode: p.code,
        productName: p.name,
        unitName: p.uom || '',
        supplierSku: '',
        // Gợi ý giá chào ban đầu = giá vốn hiện tại (nếu có); người dùng sửa theo báo giá của NCC
        quotedPrice: Math.round(p.costPrice || 0),
        minOrderQty: null,
        leadTimeDays: null,
        isPreferred: false,
      },
    ]);
    setKeyword('');
    setShowResults(false);
  };

  const update = (productId: number, patch: Partial<SupplierProductRow>) =>
    onChange(rows.map((r) => (r.productId === productId ? { ...r, ...patch } : r)));

  const remove = (productId: number) => onChange(rows.filter((r) => r.productId !== productId));

  /** Chỉ nhận chữ số, ô trống = chưa khai báo; vượt ngưỡng thì giữ giá trị cũ */
  const toNullableInt = (value: string, current: number | null, maxDigits: string): number | null =>
    /\d/.test(value) ? (acceptDigits(value, current ?? 0, maxDigits) ?? current) : null;

  return (
    <div className="space-y-3">
      <p className="text-[12px] text-[#677484]">
        Khai báo các mặt hàng nhà cung cấp này có bán. Khi lập phiếu đặt hàng nhập, hệ thống liệt kê mọi nhà cung cấp có
        mặt hàng và xếp theo giá nhập, số lần đã mua. Nhập hàng hoàn thành từ nhà cung cấp cũng tự thêm mặt hàng vào đây.
      </p>

      {/* Ô tìm hàng để thêm dòng */}
      <div ref={boxRef} className="relative">
        <div className="h-8 px-2.5 rounded-[8px] border border-slate-300 focus-within:border-[#0070f4] flex items-center gap-2 bg-white">
          <Search size={14} className="text-[#677484] shrink-0" />
          <input
            id="supplier-product-search"
            type="text"
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setShowResults(true);
            }}
            onFocus={() => setShowResults(true)}
            placeholder="Tìm mã hoặc tên hàng hóa để thêm"
            className="flex-1 min-w-0 bg-transparent outline-none text-[13px] placeholder-[#677484]"
          />
          {searching && <Loader2 size={14} className="animate-spin text-[#677484]" />}
        </div>
        {showResults && keyword.trim() && (
          <div className="absolute top-full left-0 right-0 mt-1 bg-white rounded-[8px] border border-slate-200 shadow-lg py-1 z-20 max-h-56 overflow-y-auto">
            {results.length === 0 && !searching ? (
              <div className="p-3 text-center text-xs text-[#677484]">Không tìm thấy hàng hóa</div>
            ) : (
              results.map((p) => {
                const added = rows.some((r) => r.productId === p.productId);
                return (
                  <button
                    key={p.productId}
                    type="button"
                    disabled={added}
                    onClick={() => addProduct(p)}
                    className="w-full text-left px-3 py-1.5 hover:bg-[#eff6ff] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <div className="text-[13px] text-[#15171a]">{p.name}</div>
                    <div className="text-[11px] text-[#677484]">
                      {p.code} • {p.uom || '—'}
                      {added ? ' • đã có trong danh sách' : ''}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-[8px] border border-dashed border-slate-300 py-8 text-center text-[13px] text-[#677484]">
          Chưa có mặt hàng nào. Tìm hàng hóa ở ô phía trên để thêm.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[8px] border border-slate-200">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="bg-[#e8f2ff] text-[#334155] text-[12px]">
              <tr>
                <th className="px-2 py-2 text-left font-semibold">Hàng hóa</th>
                <th className="px-2 py-2 text-left font-semibold w-[110px]">Mã hàng NCC</th>
                <th className="px-2 py-2 text-right font-semibold w-[120px]">
                  Giá chào <span className="text-[#fb2c36]">*</span>
                </th>
                <th className="px-2 py-2 text-right font-semibold w-[95px]">SL tối thiểu</th>
                <th className="px-2 py-2 text-right font-semibold w-[80px]">Giao (ngày)</th>
                <th className="px-2 py-2 text-center font-semibold w-[60px]">Ưu tiên</th>
                <th className="w-[36px]" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.productId} className="border-t border-slate-100">
                  <td className="px-2 py-1.5">
                    <div className="text-[#15171a] leading-tight">{r.productName}</div>
                    <div className="text-[11px] text-[#677484]">
                      {r.productCode}
                      {r.unitName ? ` • ${r.unitName}` : ''}
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      maxLength={50}
                      value={r.supplierSku}
                      onChange={(e) => update(r.productId, { supplierSku: e.target.value })}
                      className={cellInputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <NumberInput
                      value={r.quotedPrice}
                      max={MAX_UNIT_PRICE}
                      blockOnExceed
                      maxDigits={MAX_UNIT_PRICE_DIGITS}
                      onChange={(v) => update(r.productId, { quotedPrice: v })}
                      className={`w-full ${r.quotedPrice <= 0 ? '!border-[#fb2c36]' : ''}`}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={r.minOrderQty ?? ''}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (next !== '' && !/^[1-9]\d*$/.test(next)) return;
                        update(r.productId, { minOrderQty: toNullableInt(next, r.minOrderQty, MAX_QUANTITY_DIGITS) });
                      }}
                      className={`${cellInputCls} text-right`}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={r.leadTimeDays ?? ''}
                      onChange={(e) => update(r.productId, { leadTimeDays: toNullableInt(e.target.value, r.leadTimeDays, '999') })}
                      className={`${cellInputCls} text-right`}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => update(r.productId, { isPreferred: !r.isPreferred })}
                      title={r.isPreferred ? 'Bỏ đánh dấu ưu tiên' : 'Đánh dấu nhà cung cấp ưu tiên cho mặt hàng này'}
                      className="p-1 rounded hover:bg-amber-50 cursor-pointer"
                    >
                      <Star size={16} className={r.isPreferred ? 'fill-amber-400 text-amber-500' : 'text-slate-300'} />
                    </button>
                  </td>
                  <td className="px-1 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => remove(r.productId)}
                      title="Bỏ mặt hàng khỏi danh sách"
                      className="p-1 rounded text-[#677484] hover:text-[#fb2c36] hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
