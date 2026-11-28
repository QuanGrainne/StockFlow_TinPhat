// src/features/reports/utils/reportExports.ts
// Xuất Excel từng báo cáo (mọi trang, kèm dòng tổng) — gọi từ nút "Xuất file" trên header màn Báo cáo.
// Trả về false khi báo cáo không có dòng nào để xuất.

import type { DebtReportRow, ReportFilter, ReportOptions, RevenueProfitRow } from '../types';
import { fetchAllPages, reportService } from '../services/reportService';
import { excelDate, exportReportSheet, type ExcelColumn } from './exportExcel';
import { DEBT_AGING } from './debtAging';

interface ExportContext {
  filter: ReportFilter;
  options: ReportOptions;
  /** Mô tả kỳ + kho, in ở đầu file */
  scopeLabel: string;
  /** Tên nhóm hàng đang lọc (nếu có) */
  categoryName?: string;
}

const GROUP_LABEL: Record<ReportOptions['groupBy'], string> = {
  DAY: 'theo ngày',
  PRODUCT: 'theo hàng hóa',
  CUSTOMER: 'theo khách hàng',
};

export async function exportRevenueProfit({ filter, options, scopeLabel, categoryName }: ExportContext): Promise<boolean> {
  const { groupBy, categoryId } = options;
  const { items, totals } = await fetchAllPages((paging) =>
    reportService.getRevenueProfit({ from: filter.from, to: filter.to, warehouseId: filter.warehouseId, groupBy, categoryId, ...paging })
  );
  if (items.length === 0) return false;
  const firstTitle = groupBy === 'DAY' ? 'Ngày' : groupBy === 'PRODUCT' ? 'Mã hàng' : 'Mã khách';
  const columns: ExcelColumn<RevenueProfitRow>[] = [
    { header: firstTitle, width: 14, value: (r) => (r.key === 'TOTAL' ? r.code : groupBy === 'DAY' ? excelDate(r.code) : r.code) },
    ...(groupBy === 'DAY'
      ? []
      : [{ header: groupBy === 'PRODUCT' ? 'Tên hàng' : 'Tên khách hàng', width: 32, value: (r: RevenueProfitRow) => r.name }]),
    { header: 'SL bán', width: 10, value: (r) => r.quantitySold },
    { header: 'Doanh thu', width: 16, value: (r) => r.revenue },
    { header: 'Giảm giá', width: 14, value: (r) => r.discount },
    { header: 'Hàng trả', width: 14, value: (r) => r.returnValue },
    { header: 'Doanh thu thuần', width: 16, value: (r) => r.netRevenue },
    { header: 'Giá vốn', width: 16, value: (r) => r.costOfGoodsSold },
    { header: 'Lợi nhuận gộp', width: 16, value: (r) => r.grossProfit },
    { header: 'Tỷ suất (%)', width: 12, value: (r) => r.marginPercent },
  ];
  exportReportSheet({
    fileBase: 'BaoCaoDoanhThuLoiNhuan',
    sheetName: 'Doanh thu lợi nhuận',
    title: `Báo cáo doanh thu và lợi nhuận ${GROUP_LABEL[groupBy]}`,
    subtitle: `${scopeLabel}${categoryName ? ` – Nhóm hàng: ${categoryName}` : ''} – Tiền chưa VAT`,
    columns,
    rows: items,
    totals,
  });
  return true;
}

export async function exportDebts({ filter, options }: ExportContext): Promise<boolean> {
  const { debtType: type, search } = options;
  const receivable = type === 'RECEIVABLE';
  const { items, totals } = await fetchAllPages((paging) =>
    reportService.getDebts({ from: filter.from, to: filter.to, type, search: search || undefined, ...paging })
  );
  if (items.length === 0) return false;
  const columns: ExcelColumn<DebtReportRow>[] = [
    { header: receivable ? 'Mã khách' : 'Mã NCC', width: 14, value: (r) => r.code },
    { header: receivable ? 'Tên khách hàng' : 'Tên nhà cung cấp', width: 32, value: (r) => r.name },
    { header: 'Điện thoại', width: 14, value: (r) => r.phone ?? '' },
    { header: 'Nợ đầu kỳ', width: 16, value: (r) => r.opening },
    { header: 'Phát sinh tăng', width: 16, value: (r) => r.increase },
    { header: 'Phát sinh giảm', width: 16, value: (r) => r.decrease },
    { header: 'Nợ cuối kỳ', width: 16, value: (r) => r.closing },
    ...(receivable
      ? [
          { header: 'Hạn mức', width: 16, value: (r: DebtReportRow) => r.creditLimit ?? '' },
          { header: 'Số ngày nợ', width: 12, value: (r: DebtReportRow) => r.debtDays ?? '' },
          { header: 'Tuổi nợ', width: 14, value: (r: DebtReportRow) => (r.agingBucket ? DEBT_AGING[r.agingBucket].label : '') },
        ]
      : []),
  ];
  exportReportSheet({
    fileBase: receivable ? 'BaoCaoCongNoPhaiThu' : 'BaoCaoCongNoPhaiTra',
    sheetName: receivable ? 'Phải thu' : 'Phải trả',
    title: `Báo cáo công nợ ${receivable ? 'phải thu khách hàng' : 'phải trả nhà cung cấp'}`,
    subtitle: `Từ ${excelDate(filter.from)} đến ${excelDate(filter.to)} – Toàn công ty (không lọc theo kho)${search ? ` – Tìm: ${search}` : ''}`,
    columns,
    rows: items,
    totals,
  });
  return true;
}
