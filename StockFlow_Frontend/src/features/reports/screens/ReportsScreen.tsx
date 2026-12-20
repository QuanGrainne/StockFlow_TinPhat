'use client';

// Màn Báo cáo (route /reports, mã màn hình "reports") — cùng bố cục với các màn danh sách (Hóa đơn, Xuất hủy):
// Header 48px [Báo cáo | chọn báo cáo | ô tìm (Công nợ) | Xuất file] → [Bộ lọc trái | Nội dung báo cáo + footer].
// Báo cáo: Tổng quan (UC-90), Doanh thu & lợi nhuận (UC-88), Công nợ (UC-86). Chỉ đọc dữ liệu.

import React, { useState } from 'react';
import { message } from 'antd';
import { FileDown, Search, X } from 'lucide-react';
import { useActiveWarehouse, useAuthorizedWarehouses } from '@/lib/warehouse/useActiveWarehouse';
import { getDateRangeForPreset } from '@/lib/utils/date';
import type { ReportFilter, ReportOptions, ReportTab } from '../types';
import { isFilterReady } from '../utils/reportFormat';
import { excelDate } from '../utils/exportExcel';
import { exportDebts, exportRevenueProfit } from '../utils/reportExports';
import { useProductCategories } from '../hooks/useProductCategories';
import { ReportFilterSidebar } from '../components/ReportFilterSidebar';
import { OverviewTab } from '../components/OverviewTab';
import { RevenueProfitTab } from '../components/RevenueProfitTab';
import { DebtTab } from '../components/DebtTab';

const TABS: { key: ReportTab; label: string }[] = [
  { key: 'overview', label: 'Tổng quan' },
  { key: 'revenue-profit', label: 'Doanh thu & lợi nhuận' },
  { key: 'debts', label: 'Công nợ' },
];

const EXPORTERS = {
  'revenue-profit': exportRevenueProfit,
  debts: exportDebts,
} as const;

function initialFilter(warehouseId: number | null): ReportFilter {
  const { from, to } = getDateRangeForPreset('this_month');
  return { timeRange: 'this_month', from, to, warehouseId };
}

const INITIAL_OPTIONS: ReportOptions = {
  groupBy: 'DAY',
  categoryId: null,
  debtType: 'RECEIVABLE',
  search: '',
};

export default function ReportsScreen() {
  const { warehouses } = useAuthorizedWarehouses();
  const categories = useProductCategories();
  // Chi nhánh mặc định = kho làm việc trên header; đổi kho làm việc thì báo cáo đổi theo (vẫn chọn lại được ở bộ lọc)
  const { activeWarehouse } = useActiveWarehouse();
  const activeId = activeWarehouse?.warehouseId ?? null;
  const [filter, setFilter] = useState<ReportFilter>(() => initialFilter(activeId));
  const [syncedActiveId, setSyncedActiveId] = useState(activeId);
  if (syncedActiveId !== activeId) {
    setSyncedActiveId(activeId);
    setFilter((prev) => ({ ...prev, warehouseId: activeId }));
  }
  const [options, setOptions] = useState<ReportOptions>(INITIAL_OPTIONS);
  const [activeTab, setActiveTab] = useState<ReportTab>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [exporting, setExporting] = useState(false);

  const ready = isFilterReady(filter);
  const warehouse = warehouses.find((w) => w.warehouseId === filter.warehouseId);
  const scopeLabel =
    `Từ ${excelDate(filter.from)} đến ${excelDate(filter.to)} – ` +
    (warehouse ? `Kho: ${warehouse.code} – ${warehouse.name}` : 'Tất cả kho được phân quyền');

  const changeOptions = (patch: Partial<ReportOptions>) => {
    // Đổi phải thu / phải trả thì bỏ từ khóa tìm đang dùng
    if (patch.debtType && patch.debtType !== options.debtType) {
      setSearchText('');
      patch = { ...patch, search: '' };
    }
    setOptions((prev) => ({ ...prev, ...patch }));
  };

  const handleExport = async () => {
    if (activeTab === 'overview') return;
    setExporting(true);
    try {
      const categoryName = categories.find((c) => c.categoryId === options.categoryId)?.categoryName;
      const done = await EXPORTERS[activeTab]({ filter, options, scopeLabel, categoryName });
      if (!done) message.info('Báo cáo không có dòng nào để xuất.');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không xuất được file Excel.');
    } finally {
      setExporting(false);
    }
  };

  const isDebt = activeTab === 'debts';
  const searchPlaceholder = `Theo mã, tên, điện thoại ${options.debtType === 'RECEIVABLE' ? 'khách hàng' : 'nhà cung cấp'} (Enter)`;

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col bg-transparent overflow-hidden select-none text-[13px] text-[#15171a] font-sans">
      {/* 1. Header */}
      <header className="min-h-12 bg-white/84 backdrop-blur-[2px] border-b border-slate-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-[20px] font-bold leading-7 tracking-tight whitespace-nowrap">Báo cáo</h1>
          <nav className="flex flex-wrap items-center gap-1" aria-label="Chọn báo cáo">
            {TABS.map((t) => {
              const active = t.key === activeTab;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(t.key)}
                  className={`h-8 px-3 rounded-[8px] text-[13px] whitespace-nowrap transition cursor-pointer ${
                    active ? 'bg-[#e6f1fe] text-[#0070f4] font-semibold' : 'text-[#677484] font-medium hover:bg-[#f7f8f9] hover:text-[#15171a]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          {isDebt && (
            <div className="relative w-full sm:w-[320px]">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#677484] pointer-events-none" />
              <input
                type="text"
                maxLength={255}
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  if (!e.target.value) changeOptions({ search: '' });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') changeOptions({ search: searchText.trim() });
                }}
                placeholder={searchPlaceholder}
                className="w-full h-8 pl-8 pr-8 rounded-full bg-[#f7f8f9] border border-slate-200 text-[13px] placeholder-[#677484] focus:outline-none focus:border-[#0070f4] focus:bg-white transition"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText('');
                    changeOptions({ search: '' });
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#677484] hover:text-[#15171a] cursor-pointer"
                  title="Xóa từ khóa"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}
          {activeTab !== 'overview' && (
            <button
              type="button"
              onClick={handleExport}
              disabled={!ready || exporting}
              className="inline-flex items-center gap-1 px-3 h-8 rounded-[8px] border border-slate-300 hover:bg-[#f7f8f9] font-medium text-[13px] bg-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FileDown size={14} className="text-[#677484]" />
              <span>{exporting ? 'Đang xuất...' : 'Xuất file'}</span>
            </button>
          )}
        </div>
      </header>

      {/* 2. Bộ lọc + nội dung báo cáo */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="relative shrink-0 h-full flex">
          <ReportFilterSidebar
            tab={activeTab}
            filter={filter}
            options={options}
            warehouses={warehouses}
            categories={categories}
            onFilterChange={(patch) => setFilter((prev) => ({ ...prev, ...patch }))}
            onOptionsChange={changeOptions}
            isCollapsed={sidebarCollapsed}
          />
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="absolute -right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white border border-[#0070f4] text-[#0070f4] hover:bg-[#e6f1fe] shadow-xs flex items-center justify-center cursor-pointer z-30 text-[11px]"
            title={sidebarCollapsed ? 'Mở rộng bộ lọc' : 'Thu gọn bộ lọc'}
          >
            {sidebarCollapsed ? '›' : '‹'}
          </button>
        </div>

        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white/62">
          {activeTab === 'overview' && <OverviewTab filter={filter} ready={ready} />}
          {activeTab === 'revenue-profit' && <RevenueProfitTab filter={filter} ready={ready} options={options} />}
          {activeTab === 'debts' && <DebtTab filter={filter} ready={ready} options={options} />}
        </div>
      </div>
    </div>
  );
}
