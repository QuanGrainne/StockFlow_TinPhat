'use client';

// Báo cáo "Tổng quan" (UC-90), bố cục dạng bảng tin:
//   Cột trái: Kết quả bán hàng hôm nay → Tổng kết kỳ (KPI) → Doanh thu thuần (cột theo ngày / theo thứ)
//             → Top 10 hàng bán chạy (theo doanh thu / số lượng) + Top 10 khách mua nhiều nhất (bấm dòng mở hàng / khách ở tab mới).
//   Cột phải: Việc chờ xử lý → Hoạt động gần đây (theo kho).
// Kỳ và chi nhánh lấy từ bộ lọc trái (chi nhánh mặc định = kho làm việc); "hôm nay" và hoạt động gần đây chỉ theo chi nhánh.

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Skeleton, Tag } from 'antd';
import { ArrowRight, ClipboardCheck, DollarSign, Factory, Repeat, ShieldCheck, TrendingUp, Undo2, type LucideIcon } from 'lucide-react';
import { getDateRangeForPreset } from '@/lib/utils/date';
import { documentLinkHref } from '@/lib/navigation/documentLink';
import type { DailyRevenuePoint, DashboardSummary, ReportFilter, RevenueProfitReport } from '../types';
import { reportService } from '../services/reportService';
import { formatMoney, formatMoneyShort, formatPercent, formatQuantity } from '../utils/reportFormat';
import { excelDate } from '../utils/exportExcel';
import { useReportQuery } from '../hooks/useReportQuery';
import { RevenueBarChart, type RevenueBar } from './RevenueBarChart';
import { TopBarList } from './TopBarList';
import { RecentActivities } from './RecentActivities';
import { ReportError } from './ReportTableParts';

const WEEKDAYS = [
  { label: 'T2', title: 'Thứ hai' },
  { label: 'T3', title: 'Thứ ba' },
  { label: 'T4', title: 'Thứ tư' },
  { label: 'T5', title: 'Thứ năm' },
  { label: 'T6', title: 'Thứ sáu' },
  { label: 'T7', title: 'Thứ bảy' },
  { label: 'CN', title: 'Chủ nhật' },
];

/** Cột theo ngày trong kỳ */
function barsByDay(points: DailyRevenuePoint[]): RevenueBar[] {
  return points.map((p) => ({ label: p.date.slice(8, 10), title: excelDate(p.date), netRevenue: p.netRevenue, grossProfit: p.grossProfit }));
}

/** Cộng các ngày trong kỳ theo thứ trong tuần (T2 → CN) */
function barsByWeekday(points: DailyRevenuePoint[]): RevenueBar[] {
  const bars = WEEKDAYS.map((w) => ({ ...w, netRevenue: 0, grossProfit: 0 }));
  for (const p of points) {
    const [y, m, d] = p.date.split('-').map(Number);
    const idx = (new Date(y, m - 1, d).getDay() + 6) % 7; // getDay: 0 = CN → về cuối
    bars[idx].netRevenue += p.netRevenue;
    bars[idx].grossProfit += p.grossProfit;
  }
  return bars;
}

/** fill = cao bằng ô lưới chứa nó, phần thân giãn hết chiều cao (VD hai khung Top 10 đứng cạnh nhau) */
function Card({
  title,
  extra,
  children,
  flush,
  fill,
}: {
  title: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
  flush?: boolean;
  fill?: boolean;
}) {
  return (
    <section className={`overflow-hidden rounded-[8px] border border-slate-200 bg-white shadow-xs ${fill ? 'flex h-full flex-col' : ''}`}>
      <header className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2">
        <h3 className="flex items-center gap-2 text-[13px] font-bold text-[#15171a]">{title}</h3>
        {extra}
      </header>
      <div className={`${flush ? '' : 'p-4'} ${fill ? 'flex min-h-0 flex-1 flex-col' : ''}`}>{children}</div>
    </section>
  );
}

/** Ô số liệu có biểu tượng tròn (khung Kết quả bán hàng hôm nay) */
function TodayStat({ icon: Icon, color, label, value, note, negative }: { icon: LucideIcon; color: string; label: string; value: string; note?: string; negative?: boolean }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white" style={{ background: color }}>
        <Icon size={16} />
      </span>
      <div className="min-w-0">
        <div className="text-[12px] text-[#677484]">{label}</div>
        <div className={`text-[20px] font-bold leading-7 tracking-tight ${negative ? 'text-rose-600' : 'text-[#15171a]'}`}>{value}</div>
        {note && <div className="text-[12px] text-[#677484]">{note}</div>}
      </div>
    </div>
  );
}

/** Ô số liệu gọn (khung Tổng kết kỳ) */
function SummaryStat({ label, value, note, negative }: { label: string; value: string; note?: string; negative?: boolean }) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="text-[12px] text-[#677484]">{label}</div>
      <div className={`text-[16px] font-bold leading-6 ${negative ? 'text-rose-600' : 'text-[#15171a]'}`}>{value}</div>
      {note && <div className="text-[11px] text-[#677484]">{note}</div>}
    </div>
  );
}

const selectCls =
  'h-7 rounded-[6px] border border-slate-300 bg-white px-1.5 text-[12px] text-[#15171a] outline-none hover:border-slate-400 focus:border-[#0070f4] cursor-pointer';

const tabCls = (active: boolean) =>
  `pb-1.5 text-[13px] border-b-2 transition cursor-pointer ${
    active ? 'border-[#0070f4] text-[#0070f4] font-semibold' : 'border-transparent text-[#677484] hover:text-[#15171a]'
  }`;

interface OverviewTabProps {
  filter: ReportFilter;
  ready: boolean;
}

export function OverviewTab({ filter, ready }: OverviewTabProps) {
  const { from, to, warehouseId } = filter;
  const [chartMode, setChartMode] = useState<'day' | 'weekday'>('day');
  const [topBy, setTopBy] = useState<'revenue' | 'quantity'>('revenue');

  const { data, loading, error, reload } = useReportQuery<DashboardSummary>(
    `dashboard|${from}|${to}|${warehouseId ?? ''}`,
    ready,
    () => reportService.getDashboard({ from, to, warehouseId }),
    'Không tải được báo cáo tổng quan.'
  );

  // Kết quả bán hàng hôm nay (theo chi nhánh đang lọc, không theo kỳ)
  const today = getDateRangeForPreset('today').from;
  const todayQuery = useReportQuery<DashboardSummary>(
    `dashboard-today|${today}|${warehouseId ?? ''}`,
    true,
    () => reportService.getDashboard({ from: today, to: today, warehouseId }),
    'Không tải được kết quả hôm nay.'
  );

  // Top 10 khách: báo cáo doanh thu theo khách đã sắp doanh thu thuần giảm dần
  const customersQuery = useReportQuery<RevenueProfitReport>(
    `top-customers|${from}|${to}|${warehouseId ?? ''}`,
    ready,
    () => reportService.getRevenueProfit({ from, to, warehouseId, groupBy: 'CUSTOMER', page: 1, pageSize: 10 }),
    'Không tải được top khách hàng.'
  );

  const bars = useMemo(() => {
    if (!data) return [];
    return chartMode === 'day' ? barsByDay(data.daily) : barsByWeekday(data.daily);
  }, [data, chartMode]);

  if (error) {
    return <ReportError title="Không tải được báo cáo tổng quan" description={error} onRetry={reload} />;
  }

  if (!data) {
    return (
      <div className="flex-1 min-h-0 overflow-auto p-4">
        <Skeleton active paragraph={{ rows: 8 }} />
      </div>
    );
  }

  const { kpi, pending } = data;
  const todayKpi = todayQuery.data?.kpi;
  const hasSales = data.daily.some((d) => d.netRevenue !== 0 || d.grossProfit !== 0);
  const periodText = from === to ? excelDate(from) : `${excelDate(from)} – ${excelDate(to)}`;
  const topProducts = topBy === 'revenue' ? data.topProducts : data.topProductsByQuantity;
  const pendingItems = [
    { label: 'Yêu cầu hạn mức chờ duyệt', count: pending.creditRequests, href: '/approvals', icon: ShieldCheck },
    { label: 'Kế hoạch sản xuất chờ duyệt', count: pending.productionPlansPendingApproval, href: '/production/plan-approvals', icon: ClipboardCheck },
    { label: 'Lệnh sản xuất đang thực hiện', count: pending.productionOrdersInProgress, href: '/production', icon: Factory },
    // Mở màn Chuyển hàng lọc sẵn phiếu Đang chuyển về kho đang xem, mọi thời gian (phiếu có thể chuyển từ tháng trước)
    {
      label: 'Phiếu chuyển đang về kho',
      count: pending.transfersInTransit,
      href: `/transfers?status=IN_TRANSIT${warehouseId ? `&wh=${warehouseId}` : ''}`,
      icon: Repeat,
    },
  ];

  return (
    <div className={`flex-1 min-h-0 overflow-auto transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
      <div className="flex flex-col gap-4 p-4 xl:flex-row xl:items-start">
        {/* ── Cột trái ── */}
        <div className="min-w-0 flex-1 space-y-4">
          <Card title="Kết quả bán hàng hôm nay" extra={<span className="text-[12px] text-[#677484]">{excelDate(today)}</span>} flush>
            <div className="grid grid-cols-1 divide-y divide-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <TodayStat
                icon={DollarSign}
                color="#0070f4"
                label="Doanh thu"
                value={todayKpi ? formatMoney(todayKpi.invoiceRevenue) : '…'}
                note={todayKpi ? `${formatQuantity(todayKpi.invoiceCount)} hóa đơn` : undefined}
              />
              <TodayStat
                icon={Undo2}
                color="#f97316"
                label="Trả hàng"
                value={todayKpi ? formatMoney(todayKpi.returnValue) : '…'}
              />
              <TodayStat
                icon={TrendingUp}
                color="#16a34a"
                label="Doanh thu thuần"
                value={todayKpi ? formatMoney(todayKpi.netRevenue) : '…'}
                note={todayKpi ? `Lợi nhuận gộp ${formatMoney(todayKpi.grossProfit)}` : undefined}
                negative={!!todayKpi && todayKpi.netRevenue < 0}
              />
            </div>
          </Card>

          <Card title="Tổng kết kỳ" extra={<span className="text-[12px] text-[#677484]">{periodText}</span>} flush>
            <div className="grid grid-cols-2 gap-px bg-slate-100 md:grid-cols-4">
              <SummaryStat label="Doanh thu (hóa đơn)" value={formatMoney(kpi.invoiceRevenue)} />
              <SummaryStat label="Hàng trả" value={formatMoney(kpi.returnValue)} />
              <SummaryStat label="Giá vốn hàng bán" value={formatMoney(kpi.costOfGoodsSold)} />
              <SummaryStat
                label="Lợi nhuận gộp"
                value={formatMoney(kpi.grossProfit)}
                note={`Tỷ suất ${formatPercent(kpi.grossMarginPercent)}`}
                negative={kpi.grossProfit < 0}
              />
              <SummaryStat label="Số hóa đơn" value={formatQuantity(kpi.invoiceCount)} />
              <SummaryStat label="Giá trị tồn kho" value={formatMoney(kpi.inventoryValue)} note="Tại thời điểm hiện tại" />
              <SummaryStat label="Phải thu khách hàng" value={formatMoney(kpi.receivable)} note="Toàn công ty" />
              <SummaryStat label="Phải trả nhà cung cấp" value={formatMoney(kpi.payable)} note="Toàn công ty" />
            </div>
          </Card>

          <Card
            title={
              <>
                Doanh thu thuần
                <span className={`rounded-[6px] bg-[#e6f1fe] px-2 py-0.5 text-[15px] font-bold ${kpi.netRevenue < 0 ? 'text-rose-600' : 'text-[#0070f4]'}`}>
                  {formatMoney(kpi.netRevenue)}
                </span>
              </>
            }
            extra={<span className="text-[12px] text-[#677484]">{periodText}</span>}
          >
            <div className="mb-3 flex gap-5 border-b border-slate-100" role="tablist" aria-label="Kiểu biểu đồ">
              <button type="button" role="tab" aria-selected={chartMode === 'day'} className={tabCls(chartMode === 'day')} onClick={() => setChartMode('day')}>
                Theo ngày
              </button>
              <button type="button" role="tab" aria-selected={chartMode === 'weekday'} className={tabCls(chartMode === 'weekday')} onClick={() => setChartMode('weekday')}>
                Theo thứ
              </button>
            </div>
            {hasSales ? (
              <RevenueBarChart bars={bars} />
            ) : (
              <div className="py-14 text-center text-[13px] text-[#677484]">Không có phát sinh bán hàng trong kỳ.</div>
            )}
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card
              fill
              title="Top 10 hàng bán chạy"
              extra={
                <select className={selectCls} value={topBy} onChange={(e) => setTopBy(e.target.value as 'revenue' | 'quantity')} aria-label="Xếp hạng theo">
                  <option value="revenue">Theo doanh thu</option>
                  <option value="quantity">Theo số lượng</option>
                </select>
              }
            >
              <TopBarList
                emptyText="Không có hàng bán trong kỳ."
                formatTick={topBy === 'revenue' ? formatMoneyShort : formatQuantity}
                items={topProducts.map((p) => ({
                  key: p.productId,
                  label: p.productName,
                  sub: p.productCode,
                  value: topBy === 'revenue' ? p.revenue : p.quantity,
                  display: topBy === 'revenue' ? formatMoneyShort(p.revenue) : formatQuantity(p.quantity),
                  fullDisplay: topBy === 'revenue' ? formatMoney(p.revenue) : `${formatQuantity(p.quantity)} (SL)`,
                  href: p.productCode ? documentLinkHref('/products', { code: p.productCode, id: p.productId }) : undefined,
                }))}
              />
            </Card>
            <Card fill title="Top 10 khách mua nhiều nhất" extra={<span className="text-[12px] text-[#677484]">Theo doanh thu thuần</span>}>
              {customersQuery.error ? (
                <div className="py-12 text-center text-[12px] text-[#677484]">{customersQuery.error}</div>
              ) : (
                <TopBarList
                  emptyText={customersQuery.data ? 'Không có khách mua hàng trong kỳ.' : 'Đang tải...'}
                  formatTick={formatMoneyShort}
                  items={(customersQuery.data?.items ?? []).map((c) => ({
                    key: c.key,
                    label: c.name || c.code,
                    sub: c.code,
                    value: c.netRevenue,
                    display: formatMoneyShort(c.netRevenue),
                    fullDisplay: formatMoney(c.netRevenue),
                    // Khách không xác định (mã "—") thì không mở được
                    href: c.code && c.code !== '—' ? documentLinkHref('/customers', { code: c.code, id: Number(c.key) || null }) : undefined,
                  }))}
                />
              )}
            </Card>
          </div>
        </div>

        {/* ── Cột phải ── */}
        <aside className="w-full shrink-0 space-y-4 xl:w-[320px]">
          <Card title="Việc chờ xử lý">
            <ul className="-my-2 divide-y divide-slate-100">
              {pendingItems.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link href={item.href} className="flex items-center justify-between gap-3 py-2.5 text-[13px] text-[#15171a] hover:text-[#0070f4]">
                      <span className="inline-flex items-center gap-2">
                        <Icon size={16} className="text-[#0070f4]" />
                        {item.label}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        {item.count > 0 ? <Tag color="warning">{item.count}</Tag> : <Tag>0</Tag>}
                        <ArrowRight size={14} className="text-slate-400" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>
          <RecentActivities key={warehouseId ?? 'all'} warehouseId={warehouseId} />
        </aside>
      </div>
    </div>
  );
}
