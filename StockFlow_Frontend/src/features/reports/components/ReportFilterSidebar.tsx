'use client';

// Bộ lọc trái của màn Báo cáo — cùng giao diện với bộ lọc các màn danh sách (Nhập hàng, Hóa đơn, Sản xuất):
// mục riêng của từng báo cáo (nhóm theo, đối tượng công nợ, nhóm hàng),
// Chi nhánh (chỉ kho được phân quyền – BR-04; công nợ không lọc theo kho), Thời gian dùng chung TimeRangeFilter.

import React from 'react';
import TimeRangeFilter from '@/components/filters/TimeRangeFilter';
import WarehouseMultiSelect from '@/components/filters/WarehouseMultiSelect';
import type { WarehouseItem } from '@/lib/warehouse/useActiveWarehouse';
import type { BackendProductCategory } from '@/features/products/services/productService';
import type { DebtReportType, ReportFilter, ReportOptions, ReportTab, RevenueProfitGroupBy } from '../types';
import { MAX_PERIOD_DAYS, isFilterReady } from '../utils/reportFormat';

interface ReportFilterSidebarProps {
  tab: ReportTab;
  filter: ReportFilter;
  options: ReportOptions;
  warehouses: WarehouseItem[];
  categories: BackendProductCategory[];
  onFilterChange: (patch: Partial<ReportFilter>) => void;
  onOptionsChange: (patch: Partial<ReportOptions>) => void;
  isCollapsed?: boolean;
}

const GROUP_OPTIONS: { value: RevenueProfitGroupBy; label: string }[] = [
  { value: 'DAY', label: 'Theo ngày' },
  { value: 'PRODUCT', label: 'Theo hàng hóa' },
  { value: 'CUSTOMER', label: 'Theo khách hàng' },
];

const DEBT_OPTIONS: { value: DebtReportType; label: string }[] = [
  { value: 'RECEIVABLE', label: 'Phải thu khách hàng' },
  { value: 'PAYABLE', label: 'Phải trả nhà cung cấp' },
];

const sectionTitle = 'text-[11px] font-bold text-[#677484] mb-2 uppercase tracking-wide';
const selectCls =
  'w-full h-[38px] rounded-[8px] border border-slate-300 bg-white px-2.5 text-[13px] text-[#15171a] outline-none transition hover:border-slate-400 focus:border-[#0070f4] focus:ring-1 focus:ring-[#0070f4]/20 cursor-pointer';
const Divider = () => <div className="border-t border-slate-100" />;

/** Nhóm nút chọn một (radio) cùng kiểu với ô Thời gian */
function RadioList<T extends string>({
  title,
  items,
  value,
  onChange,
}: {
  title: string;
  items: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div>
      <div className={sectionTitle}>{title}</div>
      <div className="space-y-2" role="radiogroup" aria-label={title}>
        {items.map((it) => {
          const active = it.value === value;
          return (
            <button
              key={it.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(it.value)}
              className={`flex w-full items-center gap-2 text-left text-xs cursor-pointer transition hover:text-[#0070f4] ${
                active ? 'font-semibold text-[#15171a]' : 'text-[#15171a]'
              }`}
            >
              {active ? (
                <span className="w-4 h-4 rounded-full border-2 border-[#0070f4] flex items-center justify-center shrink-0">
                  <span className="w-2 h-2 rounded-full bg-[#0070f4]" />
                </span>
              ) : (
                <span className="w-4 h-4 rounded-full border border-slate-300 shrink-0" />
              )}
              {it.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ReportFilterSidebar({
  tab,
  filter,
  options,
  warehouses,
  categories,
  onFilterChange,
  onOptionsChange,
  isCollapsed = false,
}: ReportFilterSidebarProps) {
  const invalidPeriod = !isFilterReady(filter);
  const byWarehouse = tab !== 'debts';
  const byCategory = tab === 'revenue-profit';

  return (
    <aside
      className={`relative ${
        isCollapsed ? 'w-0 border-r-0' : 'w-60 border-r border-slate-200'
      } h-full min-h-0 bg-white/75 backdrop-blur-[2px] flex flex-col shrink-0 transition-all duration-200 text-[13px] text-[#15171a] select-none font-sans`}
    >
      {!isCollapsed && (
        <div className="flex-1 min-h-0 p-3.5 space-y-4 overflow-y-auto">
          {tab === 'revenue-profit' && (
            <>
              <RadioList
                title="Mối quan tâm"
                items={GROUP_OPTIONS}
                value={options.groupBy}
                onChange={(groupBy) => onOptionsChange({ groupBy })}
              />
              <Divider />
            </>
          )}

          {tab === 'debts' && (
            <>
              <RadioList
                title="Đối tượng"
                items={DEBT_OPTIONS}
                value={options.debtType}
                onChange={(debtType) => onOptionsChange({ debtType })}
              />
              <Divider />
            </>
          )}

          {byWarehouse ? (
            warehouses.length === 0 ? (
              <div>
                <div className={sectionTitle}>Chi nhánh</div>
                <div className="text-xs text-slate-400">Chưa được phân quyền kho nào</div>
              </div>
            ) : (
              // Báo cáo lọc một kho hoặc tất cả: chọn kho khác thì thay kho đang chọn
              <WarehouseMultiSelect
                value={filter.warehouseId === null ? [] : [filter.warehouseId]}
                warehouses={warehouses}
                fallbackWarehouseId={warehouses[0]?.warehouseId}
                onChange={(ids) => onFilterChange({ warehouseId: ids.length === 0 ? null : ids[ids.length - 1] })}
              />
            )
          ) : (
            <div>
              <div className={sectionTitle}>Chi nhánh</div>
              <div className="text-xs leading-5 text-[#677484]">Công nợ tính cho toàn công ty, không lọc theo chi nhánh.</div>
            </div>
          )}
          <Divider />

          <div>
            <TimeRangeFilter
              value={{ timeRange: filter.timeRange, dateFrom: filter.from, dateTo: filter.to }}
              onChange={(r) => onFilterChange({ timeRange: r.timeRange, from: r.dateFrom, to: r.dateTo })}
            />
            {invalidPeriod && (
              <p className="mt-2 text-xs text-rose-600">Kỳ báo cáo tối đa {MAX_PERIOD_DAYS} ngày, từ ngày phải trước đến ngày.</p>
            )}
          </div>

          {byCategory && (
            <>
              <Divider />
              <div>
                <div className={sectionTitle}>Nhóm hàng</div>
                <select
                  className={selectCls}
                  value={options.categoryId ?? ''}
                  onChange={(e) => onOptionsChange({ categoryId: e.target.value ? Number(e.target.value) : null })}
                  aria-label="Nhóm hàng"
                >
                  <option value="">Tất cả nhóm hàng</option>
                  {categories.map((c) => (
                    <option key={c.categoryId} value={c.categoryId}>
                      {c.categoryName}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

        </div>
      )}
    </aside>
  );
}
