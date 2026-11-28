'use client';

// Báo cáo "Doanh thu & lợi nhuận" (UC-88): nhóm theo Ngày / Hàng hóa / Khách hàng, lọc nhóm hàng (ở bộ lọc trái),
// phân trang phía server, dòng tổng toàn kỳ ở đầu bảng. Mã hàng / mã khách mở trang chi tiết ở tab mới.
// Xuất file ở header màn Báo cáo (utils/reportExports).

import React, { useMemo } from 'react';
import { documentLinkHref } from '@/lib/navigation/documentLink';
import type { ReportFilter, ReportOptions, RevenueProfitRow } from '../types';
import { reportService } from '../services/reportService';
import { useReportQuery } from '../hooks/useReportQuery';
import { useReportPaging } from '../hooks/useReportPaging';
import { formatMoney, formatPercent, formatQuantity } from '../utils/reportFormat';
import { excelDate } from '../utils/exportExcel';
import { ReportCodeLink, ReportError, ReportFooter, ReportTable, type ReportColumn } from './ReportTableParts';

const money = (v: number, strong = false) => (
  <span className={`whitespace-nowrap ${strong ? 'font-semibold' : ''} ${v < 0 ? 'text-rose-600' : ''}`}>{formatMoney(v)}</span>
);

interface RevenueProfitTabProps {
  filter: ReportFilter;
  ready: boolean;
  options: ReportOptions;
}

export function RevenueProfitTab({ filter, ready, options }: RevenueProfitTabProps) {
  const { groupBy, categoryId } = options;
  const { from, to, warehouseId } = filter;
  const filterKey = `${from}|${to}|${warehouseId ?? ''}|${categoryId ?? ''}|${groupBy}`;
  const { page, pageSize, onChange } = useReportPaging(filterKey);

  const { data, loading, error, reload } = useReportQuery(
    `${filterKey}|${page}|${pageSize}`,
    ready,
    () => reportService.getRevenueProfit({ from, to, warehouseId, groupBy, categoryId, page, pageSize }),
    'Không tải được báo cáo doanh thu và lợi nhuận.'
  );

  const totals = data?.totals;

  const columns: ReportColumn<RevenueProfitRow>[] = useMemo(() => {
    // Mã hàng / mã khách: mở Hàng hóa / Khách hàng ở tab mới (khách không xác định có mã "—" thì không mở)
    const codeHref = (r: RevenueProfitRow) =>
      !r.code || r.code === '—'
        ? undefined
        : documentLinkHref(groupBy === 'PRODUCT' ? '/products' : '/customers', { code: r.code, id: Number(r.key) || null });

    const first: ReportColumn<RevenueProfitRow>[] =
      groupBy === 'DAY'
        ? [{ key: 'day', title: 'Ngày', render: (r) => <span className="whitespace-nowrap">{excelDate(r.code)}</span> }]
        : [
            {
              key: 'code',
              title: groupBy === 'PRODUCT' ? 'Mã hàng' : 'Mã khách',
              render: (r) => <ReportCodeLink code={r.code} href={codeHref(r)} />,
            },
            {
              key: 'name',
              title: groupBy === 'PRODUCT' ? 'Tên hàng' : 'Tên khách hàng',
              render: (r) => (
                <span className="block max-w-[280px] truncate" title={r.name}>
                  {r.name}
                </span>
              ),
            },
          ];

    return [
      ...first,
      { key: 'qty', title: 'SL bán', align: 'right', render: (r) => formatQuantity(r.quantitySold), total: totals && formatQuantity(totals.quantitySold) },
      { key: 'revenue', title: 'Doanh thu', align: 'right', render: (r) => money(r.revenue), total: totals && formatMoney(totals.revenue) },
      { key: 'discount', title: 'Giảm giá', align: 'right', render: (r) => money(r.discount), total: totals && formatMoney(totals.discount) },
      { key: 'return', title: 'Hàng trả', align: 'right', render: (r) => money(r.returnValue), total: totals && formatMoney(totals.returnValue) },
      {
        key: 'net',
        title: 'Doanh thu thuần',
        align: 'right',
        render: (r) => money(r.netRevenue, true),
        total: totals && formatMoney(totals.netRevenue),
      },
      { key: 'cogs', title: 'Giá vốn', align: 'right', render: (r) => money(r.costOfGoodsSold), total: totals && formatMoney(totals.costOfGoodsSold) },
      {
        key: 'profit',
        title: 'Lợi nhuận gộp',
        align: 'right',
        render: (r) => money(r.grossProfit, true),
        total: totals && formatMoney(totals.grossProfit),
      },
      {
        key: 'margin',
        title: 'Tỷ suất',
        align: 'right',
        render: (r) => formatPercent(r.marginPercent),
        total: totals && formatPercent(totals.marginPercent),
      },
    ];
  }, [groupBy, totals]);

  if (error) {
    return <ReportError title="Không tải được báo cáo doanh thu và lợi nhuận" description={error} onRetry={reload} />;
  }

  return (
    <>
      <ReportTable<RevenueProfitRow>
        columns={columns}
        rows={data?.items ?? []}
        rowKey={(r) => r.key}
        loading={loading}
        showTotals={!!totals}
        emptyText="Không có phát sinh bán hàng trong kỳ."
        minWidth={groupBy === 'DAY' ? 1000 : 1200}
      />
      <ReportFooter unit="dòng" page={page} pageSize={pageSize} total={data?.totalCount ?? 0} onChange={onChange} />
    </>
  );
}
