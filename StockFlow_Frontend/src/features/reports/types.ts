// src/features/reports/types.ts
// Kiểu dữ liệu màn Báo cáo (UC-86, 87, 88, 90) – khớp DTO của /api/reports

/** Bộ lọc chung của các báo cáo (ngày dạng yyyy-MM-dd) */
export interface ReportFilter {
  /** Mã mốc thời gian của TimeRangeFilter (this_month, last_7_days...) hoặc 'custom' */
  timeRange: string;
  from: string;
  to: string;
  /** null = mọi kho được phân quyền */
  warehouseId: number | null;
}

/** Các báo cáo trên màn Báo cáo */
export type ReportTab = 'overview' | 'revenue-profit' | 'debts';

/** Lựa chọn riêng của từng báo cáo (hiện ở bộ lọc trái / ô tìm kiếm trên header) */
export interface ReportOptions {
  /** Doanh thu & lợi nhuận: nhóm theo */
  groupBy: RevenueProfitGroupBy;
  /** Doanh thu & lợi nhuận: nhóm hàng (null = tất cả) */
  categoryId: number | null;
  /** Công nợ: phải thu / phải trả */
  debtType: DebtReportType;
  /** Công nợ: từ khóa đã chốt (Enter) */
  search: string;
}

export interface DashboardKpi {
  invoiceRevenue: number;
  returnValue: number;
  netRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  grossMarginPercent: number;
  invoiceCount: number;
  averageOrderValue: number;
  inventoryValue: number;
  receivable: number;
  payable: number;
}

export interface DailyRevenuePoint {
  date: string;
  netRevenue: number;
  grossProfit: number;
}

export interface TopProduct {
  productId: number;
  productCode: string;
  productName: string;
  quantity: number;
  revenue: number;
}

export interface PendingTasks {
  creditRequests: number;
  productionPlansPendingApproval: number;
  productionOrdersInProgress: number;
  transfersInTransit: number;
}

export interface LowStockItem {
  warehouseId: number;
  warehouseName: string;
  productId: number;
  productCode: string;
  productName: string;
  quantity: number;
  reorderPoint: number | null;
  minSafeStock: number | null;
}

export interface DashboardSummary {
  from: string;
  to: string;
  warehouseId: number | null;
  kpi: DashboardKpi;
  daily: DailyRevenuePoint[];
  topProducts: TopProduct[];
  /** Top 10 hàng bán theo số lượng (đơn vị cơ bản) */
  topProductsByQuantity: TopProduct[];
  pending: PendingTasks;
  lowStock: LowStockItem[];
  lowStockTotal: number;
}

// ─── UC-88 – Doanh thu & lợi nhuận ───

export type RevenueProfitGroupBy = 'DAY' | 'PRODUCT' | 'CUSTOMER';

export interface RevenueProfitRow {
  /** yyyy-MM-dd (theo ngày) hoặc id hàng / khách */
  key: string;
  /** Ngày / mã hàng / mã khách */
  code: string;
  name: string;
  quantitySold: number;
  revenue: number;
  discount: number;
  returnValue: number;
  netRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  marginPercent: number;
}

/** Trang kết quả báo cáo phân trang phía server, kèm dòng tổng của mọi trang */
export interface PagedReport<TRow, TTotals = TRow> {
  items: TRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totals: TTotals;
}

export type RevenueProfitReport = PagedReport<RevenueProfitRow>;

// ─── UC-86 – Công nợ ───

export type DebtReportType = 'RECEIVABLE' | 'PAYABLE';

export type DebtAgingBucket = '0-30' | '31-60' | '61-90' | '90+';

export interface DebtReportRow {
  partnerId: number;
  code: string;
  name: string;
  phone: string | null;
  opening: number;
  increase: number;
  decrease: number;
  closing: number;
  /** Hạn mức (chỉ khách hàng) */
  creditLimit: number | null;
  /** Số ngày nợ tính đến hôm nay (chỉ khách đang còn nợ) */
  debtDays: number | null;
  agingBucket: DebtAgingBucket | null;
}

export interface DebtAgingSummary {
  bucket: DebtAgingBucket;
  count: number;
  amount: number;
}

export interface DebtReport extends PagedReport<DebtReportRow> {
  type: DebtReportType;
  /** FIRST_DEBT / LAST_TRANSACTION; null với phải trả */
  debtDaysFrom: string | null;
  aging: DebtAgingSummary[];
}

// ─── Hoạt động gần đây (màn Tổng quan) ───

export type RecentActivityType =
  | 'INVOICE'
  | 'BOOKING'
  | 'SALES_RETURN'
  | 'PURCHASE'
  | 'PURCHASE_RETURN'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'STOCKTAKE'
  | 'DISPOSAL'
  | 'MATERIAL_ISSUE'
  | 'FINISHED_GOODS';

export interface RecentActivity {
  type: RecentActivityType;
  /** true = hủy chứng từ loại type (VD hủy phiếu chuyển hàng) */
  cancelled: boolean;
  documentId: number;
  documentCode: string;
  /** Giờ Việt Nam, không kèm múi giờ */
  occurredAt: string;
  /** null khi chứng từ không lưu người thực hiện (nhận hàng chuyển) */
  userId: number | null;
  userName: string | null;
  warehouseId: number;
  warehouseName: string;
  /** null với kiểm kho, xuất hủy, sản xuất */
  value: number | null;
}
