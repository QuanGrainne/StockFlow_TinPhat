'use client';

// Danh sách chọn nhà cung cấp ở màn Nhập hàng / Đặt hàng nhập (BUG-03, Mock Defend 1).
// Khi phiếu đã có mặt hàng: liệt kê mọi NCC có mặt hàng (khai báo ở hồ sơ NCC hoặc đã từng giao), xếp theo
//   - Đề xuất: 60% điểm giá + 40% điểm số lần mua 12 tháng (NCC được đánh dấu ưu tiên đứng trước),
//   - Giá thấp nhất, hoặc Mua nhiều nhất.
// Nhiều mặt hàng: NCC có đủ nhiều mặt hàng nhất đứng trước, kèm tiền tạm tính và mặt hàng còn thiếu.
// Các NCC khác vẫn chọn được ở nhóm "Nhà cung cấp khác" (NCC mới chưa khai báo mặt hàng).

import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Loader2, PackageCheck, Star } from 'lucide-react';
import { supplierService } from '@/features/suppliers/services/supplierService';
import type { Supplier, SupplierSortMode, SupplierSuggestion, SupplierSuggestionLine } from '@/features/suppliers/types';

/** Dòng hàng trong phiếu (chỉ các trường cần cho gợi ý) */
export interface SupplierPickerItem {
  productId: number;
  productCode: string;
  quantity: number;
  /** Hệ số đơn vị đang chọn so với đơn vị cơ bản (giá gợi ý tính theo đơn vị cơ bản) */
  rate?: number;
}

interface SupplierPickerDropdownProps {
  suppliers: Supplier[];
  keyword: string;
  items: SupplierPickerItem[];
  onSelect: (supplier: Supplier) => void;
}

const SORT_OPTIONS: { value: SupplierSortMode; label: string; title: string }[] = [
  { value: 'recommended', label: 'Đề xuất', title: 'Điểm đề xuất = 60% điểm giá + 40% điểm số lần mua trong 12 tháng' },
  { value: 'price', label: 'Giá thấp nhất', title: 'Giá nhập gần nhất (hoặc giá chào) thấp nhất trước' },
  { value: 'purchases', label: 'Mua nhiều nhất', title: 'Số phiếu nhập trong 12 tháng gần nhất nhiều nhất trước' },
];

const MAX_OTHERS = 15;
const money = new Intl.NumberFormat('vi-VN');
const percent = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

function formatDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function matches(s: { name: string; code: string }, kw: string): boolean {
  return !kw || s.name.toLowerCase().includes(kw) || s.code.toLowerCase().includes(kw);
}

/** Mô tả giá của 1 dòng: giá nhập gần nhất / giá chào / chưa có giá */
function priceText(line: SupplierSuggestionLine): string {
  if (line.price === null || line.priceSource === 'NONE') return 'Chưa có giá';
  if (line.priceSource === 'QUOTED') return `Giá chào ${money.format(line.price)} (chưa từng mua)`;
  const date = formatDate(line.lastPurchaseDate);
  return `Giá nhập ${money.format(line.price)}${date ? ` (lần gần nhất ${date})` : ''}`;
}

export function SupplierPickerDropdown({ suppliers, keyword, items, onSelect }: SupplierPickerDropdownProps) {
  const [sort, setSort] = useState<SupplierSortMode>('recommended');
  const [suggestions, setSuggestions] = useState<SupplierSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  // Gọi API gợi ý lỗi (VD backend chưa cập nhật) → báo rõ thay vì chỉ hiện "Nhà cung cấp khác"
  const [failed, setFailed] = useState(false);

  // Mặt hàng khác nhau trong phiếu (khóa ổn định để không gọi lại API khi chỉ đổi SL / giá)
  const productIdsKey = useMemo(
    () => [...new Set(items.map((it) => it.productId))].sort((a, b) => a - b).join(','),
    [items]
  );

  useEffect(() => {
    if (!productIdsKey) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      supplierService
        .getSuggestions(productIdsKey.split(',').map(Number), sort)
        .then((list) => {
          if (cancelled) return;
          setSuggestions(list);
          setFailed(false);
        })
        .catch(() => {
          if (cancelled) return;
          // thiếu gợi ý thì vẫn chọn được NCC ở nhóm "Nhà cung cấp khác"
          setSuggestions([]);
          setFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [productIdsKey, sort]);

  // SL theo đơn vị cơ bản của từng mặt hàng, để tạm tính tiền
  const baseQtyByProduct = useMemo(() => {
    const m = new Map<number, number>();
    items.forEach((it) => m.set(it.productId, (m.get(it.productId) ?? 0) + it.quantity * (it.rate ?? 1)));
    return m;
  }, [items]);
  const codeByProduct = useMemo(() => new Map(items.map((it) => [it.productId, it.productCode])), [items]);

  const kw = keyword.trim().toLowerCase();
  const supplierById = useMemo(() => new Map(suppliers.map((s) => [Number(s.id), s])), [suppliers]);
  // Phiếu chưa có hàng thì không dùng kết quả gợi ý cũ
  const activeSuggestions = productIdsKey ? suggestions : [];
  const suggested = activeSuggestions
    .map((sg) => ({ sg, supplier: supplierById.get(sg.partnerId) }))
    .filter((e): e is { sg: SupplierSuggestion; supplier: Supplier } => Boolean(e.supplier) && matches(e.sg, kw));
  const suggestedIds = new Set(activeSuggestions.map((sg) => sg.partnerId));
  const others = suppliers.filter((s) => !suggestedIds.has(Number(s.id)) && matches(s, kw)).slice(0, MAX_OTHERS);
  const multi = productIdsKey.includes(',');

  const renderSuggestion = (sg: SupplierSuggestion, supplier: Supplier) => {
    const single = !multi ? sg.lines[0] : undefined;
    const estimate = sg.lines.reduce((sum, l) => sum + (l.price ?? 0) * (baseQtyByProduct.get(l.productId) ?? 0), 0);
    const defectRates = sg.lines.map((l) => l.defectRatePercent).filter((v): v is number => v !== null);
    const leadTimes = sg.lines.map((l) => l.leadTimeDays).filter((v): v is number => v !== null);
    return (
      <div
        key={sg.partnerId}
        onClick={() => onSelect(supplier)}
        className="px-3 py-2 cursor-pointer hover:bg-[#eff6ff] border-b border-slate-100 last:border-b-0"
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          {sort === 'recommended' && sg.rank === 1 && (
            <span className="px-1.5 rounded-[4px] bg-[#0070f4] text-white text-[10px] font-bold">Đề xuất</span>
          )}
          {sg.isPreferred && <Star size={12} className="fill-amber-400 text-amber-500" aria-label="Nhà cung cấp ưu tiên" />}
          <span className="text-[13px] text-[#15171a] font-medium">{sg.name}</span>
          {single && single.priceScore === 100 && (
            <span className="px-1.5 rounded-[4px] bg-[#e6f8ec] text-[#16a34a] text-[10px] font-semibold">Giá tốt nhất</span>
          )}
          {single && single.purchaseScore === 100 && single.purchaseCount12M > 0 && (
            <span className="px-1.5 rounded-[4px] bg-[#e6f1fe] text-[#0070f4] text-[10px] font-semibold">Mua nhiều nhất</span>
          )}
        </div>
        <div className="text-[11px] text-[#677484]">
          {sg.code}
          {sg.phone ? ` • ${sg.phone}` : ''}
          {sort === 'recommended' ? ` • Điểm ${percent.format(sg.score)}` : ''}
        </div>
        <div className="mt-0.5 text-[11px] text-[#15171a] leading-snug">
          {single ? (
            <>
              {priceText(single)} • Mua {single.purchaseCount12M} lần/12 tháng
              {single.defectRatePercent !== null ? ` • Lỗi ${percent.format(single.defectRatePercent)}%` : ''}
              {single.leadTimeDays !== null ? ` • Giao ${single.leadTimeDays} ngày` : ''}
              {single.minOrderQty ? ` • Đặt tối thiểu ${money.format(single.minOrderQty)}` : ''}
            </>
          ) : (
            <>
              <span className={sg.coveredCount === sg.requestedCount ? 'text-[#16a34a] font-semibold' : 'text-amber-700 font-semibold'}>
                Có {sg.coveredCount}/{sg.requestedCount} mặt hàng
              </span>
              {estimate > 0 ? ` • Tạm tính ${money.format(Math.round(estimate))} đ` : ''} • Mua {sg.purchaseCount12M} lần/12 tháng
              {defectRates.length > 0 ? ` • Lỗi TB ${percent.format(defectRates.reduce((a, b) => a + b, 0) / defectRates.length)}%` : ''}
              {leadTimes.length > 0 ? ` • Giao ${Math.max(...leadTimes)} ngày` : ''}
            </>
          )}
        </div>
        {multi && sg.missingProductIds.length > 0 && (
          <div className="text-[11px] text-amber-700">
            Thiếu: {sg.missingProductIds.map((id) => codeByProduct.get(id) ?? `#${id}`).join(', ')}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="absolute top-full left-0 right-0 mt-1 bg-white rounded-[8px] border border-slate-200 shadow-lg z-40 max-h-96 overflow-y-auto">
      {/* Nút xếp chỉ có tác dụng với nhóm "Nhà cung cấp có mặt hàng" → chỉ hiện khi nhóm này có NCC */}
      {productIdsKey && !loading && activeSuggestions.length === 0 && (
        <div
          className={`px-3 py-2 text-[11px] leading-snug border-b border-slate-200 ${
            failed ? 'bg-[#fef2f2] text-[#fb2c36]' : 'bg-amber-50 text-amber-700'
          }`}
        >
          {failed
            ? 'Không tải được gợi ý nhà cung cấp. Vẫn có thể chọn ở danh sách bên dưới.'
            : 'Chưa có nhà cung cấp nào khai báo hoặc từng giao các mặt hàng trong phiếu. Khai báo ở tab "Mặt hàng cung cấp" của hồ sơ nhà cung cấp.'}
        </div>
      )}
      {productIdsKey && (loading || activeSuggestions.length > 0) && (
        <div className="sticky top-0 bg-white border-b border-slate-200 px-3 py-1.5 flex items-center gap-1 flex-wrap z-10">
          <span className="text-[11px] text-[#677484] mr-1">Xếp theo:</span>
          {SORT_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              title={o.title}
              onClick={() => setSort(o.value)}
              className={`px-2 h-6 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                sort === o.value
                  ? 'bg-[#0070f4] border-[#0070f4] text-white'
                  : 'bg-white border-slate-300 text-[#15171a] hover:border-[#0070f4]'
              }`}
            >
              {o.label}
            </button>
          ))}
          {loading && <Loader2 size={13} className="animate-spin text-[#677484] ml-1" />}
        </div>
      )}

      {/* Hai nhóm tách bạch: "có mặt hàng" nền xanh + vạch trái màu chính; "khác" nền xám, chữ nhạt */}
      {suggested.length > 0 && (
        <div>
          <div className="px-3 py-1.5 flex items-center gap-1.5 bg-[#e8f2ff] border-b border-[#cfe3fb] text-[11px] font-bold uppercase tracking-wide text-[#0071BA]">
            <PackageCheck size={14} />
            Nhà cung cấp có mặt hàng
            <span className="ml-auto px-1.5 rounded-full bg-[#0071BA] text-white text-[10px] normal-case">{suggested.length}</span>
          </div>
          <div className="border-l-[3px] border-[#0071BA]">
            {suggested.map(({ sg, supplier }) => renderSuggestion(sg, supplier))}
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div>
          {productIdsKey && (
            <>
              {suggested.length > 0 && <div className="h-2 bg-slate-100 border-y border-slate-200" />}
              <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#677484]">
                  <Building2 size={14} />
                  Nhà cung cấp khác
                </div>
                <div className="text-[10px] text-[#8a96a3] leading-snug">
                  Chưa khai báo hoặc chưa từng giao các mặt hàng trong phiếu
                </div>
              </div>
            </>
          )}
          {others.map((s) => (
            <div
              key={s.id}
              onClick={() => onSelect(s)}
              className={`px-3 py-1.5 cursor-pointer hover:bg-[#eff6ff] ${productIdsKey ? 'border-l-[3px] border-transparent' : ''}`}
            >
              <div className={`text-[13px] ${productIdsKey ? 'text-[#4a5563]' : 'text-[#15171a]'}`}>{s.name}</div>
              <div className="text-[11px] text-[#8a96a3]">
                {s.code}
                {s.phone ? ` • ${s.phone}` : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      {suggested.length === 0 && others.length === 0 && (
        <div className="p-3 text-center text-xs text-[#677484]">Không tìm thấy nhà cung cấp</div>
      )}
    </div>
  );
}
