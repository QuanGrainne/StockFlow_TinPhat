// src/features/suppliers/types/index.ts
// Các kiểu dữ liệu đại diện cho thực thể Nhà cung cấp và các thao tác liên quan

export interface WarehouseDebtBreakdown {
  warehouseId: number;
  warehouseCode: string;
  warehouseName: string;
  totalPurchasedAmount: number;
  branchPayableAmount: number;
  receiptsCount: number;
}

export interface Supplier {
  id: string;
  partnerId: number;
  code: string;
  name: string;
  type: string;
  phone?: string;
  email?: string;
  address?: string;
  creditLimit?: number;
  totalPurchased: number; // Tổng giá trị hàng đã mua từ NCC
  currentPayable: number; // Công nợ phải trả NCC
  currentDebt: number;
  status: 'ACTIVE' | 'INACTIVE' | string;
  branchPayable?: number;
  branchReceiptsCount?: number;
}

/** NCC đã từng giao mặt hàng (từ phiếu nhập hoàn thành) */
export interface SupplierProductLink {
  partnerId: number;
  productId: number;
  receiptCount: number;
  lastReceivedDate: string | null;
}

export interface SupplierRecentReceipt {
  receiptId: number;
  receiptNumber: string;
  receiptDate?: string;
  warehouseId?: number;
  warehouseName?: string;
  totalAmount: number;
  status?: string;
  createdByName?: string | null;
  /** GOODS_RECEIPT (phiếu nhập) | PURCHASE_RETURN (phiếu trả hàng nhập) */
  type?: string;
}

/** Một dòng sổ "Nợ cần trả nhà cung cấp" (amount > 0 tăng nợ, < 0 giảm nợ) */
export interface SupplierDebtLedgerEntry {
  code: string;
  date?: string | null;
  type: 'GOODS_RECEIPT' | 'PAYMENT' | 'OPENING' | string;
  typeLabel: string;
  referenceId?: number | null;
  amount: number;
  balanceAfter: number;
}

export interface SupplierDetail extends Supplier {
  totalReceiptsCount: number;
  totalPurchasedAmount: number;
  recentReceipts: SupplierRecentReceipt[];
  warehouseBreakdown?: WarehouseDebtBreakdown[];
  debtLedger?: SupplierDebtLedgerEntry[];
  /** Ngày tạo NCC (giờ Việt Nam); null với NCC tạo trước khi có cột này */
  createdAt?: string | null;
  /** Tên tài khoản đã tạo NCC */
  createdByName?: string | null;
  /** Phiếu nhập còn nợ (cũ nhất trước) để phân bổ khi thanh toán */
  openReceipts?: SupplierOpenReceipt[];
  /** Hồ sơ NCC (liên hệ, mã số thuế, thanh toán, cung ứng) */
  profile?: SupplierProfile | null;
  /** Mặt hàng NCC có bán */
  products?: SupplierProductItem[] | null;
}

export interface SupplierOpenReceipt {
  receiptId: number;
  receiptNumber: string;
  receiptDate?: string | null;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
}

export interface CreateSupplierPaymentPayload {
  amount: number;
  /** ISO string; backend đổi về giờ Việt Nam */
  paymentDate?: string;
  paymentMethod: 'CASH' | 'BANK_TRANSFER';
  notes?: string;
  allocations?: { receiptId: number; amount: number }[];
}

export interface SupplierPaymentResult {
  voucherCode: string;
  amount: number;
  allocatedAmount: number;
  remainingPayable: number;
}

export interface CreateSupplierPayload {
  code?: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  creditLimit?: number;
  initialPayable?: number;
  profile?: SupplierProfile;
  products?: SupplierProductPayload[];
}

export interface UpdateSupplierPayload {
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  creditLimit?: number;
  currentPayable?: number;
  isActive?: boolean;
  /** Không gửi = giữ nguyên hồ sơ cũ */
  profile?: SupplierProfile;
  /** Không gửi = giữ nguyên; gửi mảng (kể cả rỗng) = thay toàn bộ danh sách */
  products?: SupplierProductPayload[];
}

/** Nhóm nhà cung cấp (mã lưu DB) */
export type SupplierGroup = 'RAW_MATERIAL' | 'PACKAGING' | 'FINISHED_GOODS' | 'SERVICE' | 'OTHER';

export const SUPPLIER_GROUP_LABELS: Record<SupplierGroup, string> = {
  RAW_MATERIAL: 'Nguyên vật liệu',
  PACKAGING: 'Bao bì',
  FINISHED_GOODS: 'Thành phẩm',
  SERVICE: 'Dịch vụ',
  OTHER: 'Khác',
};

/** Hồ sơ NCC: liên hệ, pháp lý, thanh toán, cung ứng. Chuỗi rỗng = xoá giá trị. */
export interface SupplierProfile {
  contactName?: string | null;
  contactPhone?: string | null;
  taxCode?: string | null;
  supplierGroup?: SupplierGroup | '' | null;
  paymentTermDays?: number | null;
  defaultPaymentMethod?: 'CASH' | 'BANK_TRANSFER' | '' | null;
  bankName?: string | null;
  bankAccountNo?: string | null;
  bankAccountHolder?: string | null;
  defaultLeadTimeDays?: number | null;
  minOrderValue?: number | null;
}

/** Một dòng tab "Mặt hàng cung cấp" (GET chi tiết NCC) */
export interface SupplierProductItem {
  productId: number;
  productCode: string;
  productName: string;
  unitName: string;
  supplierSku?: string | null;
  quotedPrice?: number | null;
  minOrderQty?: number | null;
  leadTimeDays?: number | null;
  isPreferred: boolean;
  priceUpdatedAt?: string | null;
}

export interface SupplierProductPayload {
  productId: number;
  supplierSku?: string;
  quotedPrice: number;
  minOrderQty?: number | null;
  leadTimeDays?: number | null;
  isPreferred: boolean;
}

/** Cách xếp NCC gợi ý: đề xuất (60% giá + 40% số lần mua) / giá thấp nhất / mua nhiều nhất */
export type SupplierSortMode = 'recommended' | 'price' | 'purchases';

/** Số liệu 1 NCC cho 1 mặt hàng trong danh sách gợi ý */
export interface SupplierSuggestionLine {
  productId: number;
  /** Giá nhập gần nhất (LAST_PURCHASE), chưa từng mua thì giá chào (QUOTED), không có giá (NONE) */
  price: number | null;
  priceSource: 'LAST_PURCHASE' | 'QUOTED' | 'NONE';
  quotedPrice: number | null;
  lastPurchasePrice: number | null;
  lastPurchaseDate: string | null;
  purchaseCount12M: number;
  defectRatePercent: number | null;
  leadTimeDays: number | null;
  minOrderQty: number | null;
  supplierSku: string | null;
  isPreferred: boolean;
  priceScore: number;
  purchaseScore: number;
  score: number;
}

/** NCC được gợi ý cho các mặt hàng đang lập phiếu (GET /api/Suppliers/suggestions) */
export interface SupplierSuggestion {
  partnerId: number;
  code: string;
  name: string;
  phone: string | null;
  rank: number;
  coveredCount: number;
  requestedCount: number;
  score: number;
  priceScore: number;
  purchaseCount12M: number;
  isPreferred: boolean;
  paymentTermDays: number | null;
  minOrderValue: number | null;
  missingProductIds: number[];
  lines: SupplierSuggestionLine[];
}

export interface SupplierFilterState {
  search: string;
  debtStatus: 'ALL' | 'HAS_DEBT' | 'NO_DEBT' | 'SETTLED' | 'CREDIT' | 'CUSTOM';
  minDebt?: string;
  maxDebt?: string;
  status: 'ALL' | 'ACTIVE' | 'INACTIVE';
  warehouseId: number | 'ALL';
  /** Lọc theo thời gian phát sinh nhập hàng: preset (all_time, this_month...) hoặc 'custom' */
  timeRange: string;
  /** YYYY-MM-DD, rỗng = không giới hạn */
  dateFrom: string;
  /** YYYY-MM-DD, rỗng = không giới hạn */
  dateTo: string;
}

export interface WarehouseOption {
  warehouseId: number;
  code: string;
  name: string;
}
