'use client';

// Báo cáo "Công nợ" (UC-86): Phải thu khách hàng / Phải trả nhà cung cấp theo kỳ – nợ đầu kỳ, phát sinh tăng / giảm,
// nợ cuối kỳ, hạn mức, số ngày nợ, nhóm tuổi nợ. Không lọc theo kho. Phân trang phía server.
// Đối tượng chọn ở bộ lọc trái, ô tìm kiếm và xuất file ở header màn Báo cáo. Mã khách / NCC mở ở tab mới.

import React, { useMemo } from 'react';
import { Tag } from 'antd';
import { documentLinkHref } from '@/lib/navigation/documentLink';
import type { DebtReportRow, ReportFilter, ReportOptions } from '../types';
import { reportService } from '../services/reportService';
import { useReportQuery } from '../hooks/useReportQuery';
import { useReportPaging } from '../hooks/useReportPaging';
import { formatMoney } from '../utils/reportFormat';
import { DEBT_AGING } from '../utils/debtAging';
import { ReportCodeLink, ReportError, ReportFooter, ReportTable, type ReportColumn } from './ReportTableParts';

const money = (v: number, strong = false) => (
  <span className={`whitespace-nowrap ${strong ? 'font-semibold' : ''} ${v < 0 ? 'text-rose-600' : v === 0 ? 'text-slate-400' : ''}`}>
    {formatMoney(v)}
  </span>
);
const dash = <span className="text-slate-400">—</span>;

interface DebtTabProps {
  filter: ReportFilter;
  ready: boolean;
  options: ReportOptions;
}

export function DebtTab({ filter, ready, options }: DebtTabProps) {
  const { debtType: type, search } = options;
  const receivable = type === 'RECEIVABLE';
  const { from, to } = filter;
  const filterKey = `${from}|${to}|${type}|${search}`;
  const { page, pageSize, onChange } = useReportPaging(filterKey);

  const { data, loading, error, reload } = useReportQuery(
    `${filterKey}|${page}|${pageSize}`,
    ready,
    () => reportService.getDebts({ from, to, type, search: search || undefined, page, pageSize }),
    'Không tải được báo cáo công nợ.'
  );

  const partnerLabel = receivable ? 'khách hàng' : 'nhà cung cấp';
  const totals = data?.totals;

  const columns: ReportColumn<DebtReportRow>[] = useMemo(() => {
    const cols: ReportColumn<DebtReportRow>[] = [
      {
        key: 'code',
        title: receivable ? 'Mã khách' : 'Mã NCC',
        render: (r) => (
          <ReportCodeLink
            code={r.code}
            href={r.code ? documentLinkHref(receivable ? '/customers' : '/suppliers', { code: r.code, id: r.partnerId }) : undefined}
          />
        ),
      },
      {
        key: 'name',
        title: receivable ? 'Tên khách hàng' : 'Tên nhà cung cấp',
        render: (r) => (
          <span className="block max-w-[260px] truncate" title={r.name}>
            {r.name}
          </span>
        ),
      },
      { key: 'phone', title: 'Điện thoại', render: (r) => r.phone || dash },
      { key: 'opening', title: 'Nợ đầu kỳ', align: 'right', render: (r) => money(r.opening), total: totals && formatMoney(totals.opening) },
      { key: 'increase', title: 'Phát sinh tăng', align: 'right', render: (r) => money(r.increase), total: totals && formatMoney(totals.increase) },
      { key: 'decrease', title: 'Phát sinh giảm', align: 'right', render: (r) => money(r.decrease), total: totals && formatMoney(totals.decrease) },
      { key: 'closing', title: 'Nợ cuối kỳ', align: 'right', render: (r) => money(r.closing, true), total: totals && formatMoney(totals.closing) },
    ];
    if (!receivable) return cols;
    return [
      ...cols,
      {
        key: 'limit',
        title: 'Hạn mức',
        align: 'right',
        render: (r) =>
          !r.creditLimit ? (
            dash
          ) : (
            <span
              className={`whitespace-nowrap ${r.closing > r.creditLimit ? 'font-semibold text-rose-600' : ''}`}
              title={r.closing > r.creditLimit ? 'Vượt hạn mức' : undefined}
            >
              {formatMoney(r.creditLimit)}
            </span>
          ),
      },
      { key: 'days', title: 'Số ngày nợ', align: 'right', render: (r) => (r.debtDays === null ? dash : r.debtDays) },
      {
        key: 'aging',
        title: 'Tuổi nợ',
        align: 'center',
        render: (r) => (r.agingBucket ? <Tag color={DEBT_AGING[r.agingBucket].color} className="!mr-0">{DEBT_AGING[r.agingBucket].label}</Tag> : dash),
      },
    ];
  }, [receivable, totals]);

  if (error) {
    return <ReportError title="Không tải được báo cáo công nợ" description={error} onRetry={reload} />;
  }

  return (
    <>
      {/* Tổng nợ theo tuổi nợ (chỉ phải thu) — dải thẻ số liệu trên bảng */}
      {receivable && data && data.aging.length > 0 && (
        <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 border-b border-slate-200 bg-white/75">
          {data.aging.map((a, i) => (
            <div key={a.bucket} className={`px-4 py-2.5 ${i > 0 ? 'border-l border-slate-100' : ''}`}>
              <div className="flex items-center justify-between gap-2 text-[12px] text-[#677484]">
                <span>Tuổi nợ {DEBT_AGING[a.bucket].label}</span>
                <Tag color={DEBT_AGING[a.bucket].color} className="!mr-0">
                  {a.count} khách
                </Tag>
              </div>
              <div className="mt-0.5 text-[16px] font-bold text-[#15171a]">{formatMoney(a.amount)}</div>
            </div>
          ))}
        </div>
      )}

      <ReportTable<DebtReportRow>
        columns={columns}
        rows={data?.items ?? []}
        rowKey={(r) => r.partnerId}
        loading={loading}
        showTotals={!!totals}
        emptyText={`Không có ${partnerLabel} còn nợ hay phát sinh công nợ trong kỳ.`}
        minWidth={receivable ? 1300 : 1000}
      />
      <ReportFooter unit={partnerLabel} page={page} pageSize={pageSize} total={data?.totalCount ?? 0} onChange={onChange} />
    </>
  );
}
