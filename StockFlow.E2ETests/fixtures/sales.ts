// Arrange cho các sheet bán hàng: khách hàng, hạn mức, đơn đặt, hóa đơn POS, phiếu trả, yêu cầu tín dụng.
// Chỉ dùng để dựng TIỀN ĐỀ. Thao tác nghiệp vụ đang kiểm luôn làm qua giao diện.
import type { ApiSession } from './api';
import { WAREHOUSES, type WarehouseCode } from './accounts';

/** Đơn vị "Cái" trong seed */
export const UNIT_CAI = 8;

export interface CustomerDto {
  partnerId: number;
  code: string;
  name: string;
  phone: string;
  creditLimit: number;
  currentDebt: number;
}

/**
 * Số điện thoại duy nhất theo hậu tố test (10 số, bắt đầu 09).
 *
 * LƯU Ý: chữ cái trong `uid` bị bỏ, nên `${uid}a` và `${uid}b` cho RA CÙNG MỘT SỐ. Từ 12/12/2026 một số
 * điện thoại chỉ thuộc về một khách hàng (VR-05b), nên khi một test tạo nhiều đối tác thì phải truyền
 * `salt` khác nhau, không chỉ đổi hậu tố chữ.
 */
export function phoneFrom(uid: string, salt = 0): string {
  const digits = `${uid.replace(/\D/g, '')}${salt}`;
  return `09${digits.slice(-8).padStart(8, '0')}`;
}

/** Tạo khách hàng gắn chi nhánh tạo (màn Khách hàng của nhân viên lọc theo chi nhánh) */
export async function createCustomer(
  api: ApiSession,
  opts: { suffix: string; namePrefix?: string; warehouse?: WarehouseCode; salt?: number }
): Promise<CustomerDto> {
  return api.post<CustomerDto>('/api/customers', {
    name: `${opts.namePrefix ?? 'KH E2E'} ${opts.suffix}`,
    phone: phoneFrom(opts.suffix, opts.salt ?? 0),
    createdWarehouseId: WAREHOUSES[opts.warehouse ?? 'K001'].id,
  });
}

/** Đặt hạn mức (cần quyền duyệt tín dụng: admin / manager) */
export async function setCreditLimit(api: ApiSession, partnerId: number, newLimit: number): Promise<void> {
  await api.patch(`/api/customers/${partnerId}/credit-limit`, { newLimit, reason: 'E2E arrange' });
}

export interface Line {
  productId: number;
  qty: number;
  price: number;
}

export interface OrderResult {
  orderId: number;
  orderCode: string;
  status?: string;
  totalAmount?: number;
}

export async function createBooking(
  api: ApiSession,
  opts: { partnerId: number; warehouse?: WarehouseCode; lines: Line[]; paid?: number; method?: 'CASH' | 'VIETQR' }
): Promise<OrderResult> {
  return api.post<OrderResult>('/api/sales-bookings', {
    partnerId: opts.partnerId,
    warehouseId: WAREHOUSES[opts.warehouse ?? 'K001'].id,
    paidAmount: opts.paid ?? 0,
    paymentMethod: opts.method ?? 'CASH',
    items: opts.lines.map((l) => ({ productId: l.productId, unitId: UNIT_CAI, quantity: l.qty, originalPrice: l.price })),
  });
}

/** Hóa đơn POS hoàn thành (xuất kho ngay). Lưu ý PAY-016: cùng khách + cùng tổng tiền trong 3 giây bị chặn. */
export async function createInvoice(
  api: ApiSession,
  opts: { partnerId: number; warehouse?: WarehouseCode; lines: Line[]; paid: number; method?: 'CASH' | 'VIETQR'; requestId: string }
): Promise<OrderResult> {
  const items = opts.lines.map((l) => ({
    productId: l.productId,
    quantity: l.qty,
    unitId: UNIT_CAI,
    originalPrice: l.price,
    unitPrice: l.price,
    lineTotal: l.qty * l.price,
  }));
  const total = items.reduce((s, i) => s + i.lineTotal, 0);
  return api.post<OrderResult>('/api/orders/pos', {
    partnerId: opts.partnerId,
    warehouseId: WAREHOUSES[opts.warehouse ?? 'K001'].id,
    paymentMethod: opts.method ?? 'CASH',
    subTotal: total,
    totalAmount: total,
    paidAmount: opts.paid,
    status: 'COMPLETED',
    issueStockNow: true,
    clientRequestId: opts.requestId,
    items,
  });
}

export async function cancelInvoice(api: ApiSession, orderId: number): Promise<void> {
  await api.post(`/api/orders/${orderId}/cancel`);
}

interface InvoiceDetail {
  items?: { orderItemId?: number; id?: number; productId: number }[];
}

/** Phiếu trả hàng hoàn chỉnh theo hóa đơn (tiền đề cho ca huỷ phiếu trả) */
export async function createSalesReturn(
  api: ApiSession,
  opts: { invoiceId: number; partnerId: number; warehouse?: WarehouseCode; productId: number; qty: number; price: number; refund?: number }
): Promise<OrderResult & { returnId?: number; returnCode?: string }> {
  const detail = await api.get<InvoiceDetail>(`/api/orders/${opts.invoiceId}`);
  const item = (detail.items ?? []).find((i) => i.productId === opts.productId);
  return api.post('/api/sales-returns', {
    invoiceId: opts.invoiceId,
    partnerId: opts.partnerId,
    warehouseId: WAREHOUSES[opts.warehouse ?? 'K001'].id,
    discountAmount: 0,
    returnFee: 0,
    refundAmount: opts.refund ?? 0,
    paymentMethod: 'CASH',
    notes: 'E2E arrange',
    items: [{ orderItemId: item?.orderItemId ?? item?.id ?? 0, productId: opts.productId, quantity: opts.qty, returnPrice: opts.price }],
  });
}

export interface CreditRequestDto {
  requestId?: number;
  id?: number;
  requestCode?: string;
  code?: string;
  status: string;
}

/**
 * Gửi yêu cầu duyệt vượt hạn mức.
 * `minLimitFromBlock`: chuỗi hạn mức tối thiểu do server đính vào câu chặn của POS (xem {@link minLimitFromBlockMessage}).
 * Từ 13/12/2026 đây mới là mốc chuẩn để kiểm BR-12; `expectedNewDebt` chỉ còn để hiển thị cho người duyệt
 * (nhưng validator vẫn bắt buộc > 0 nên không bỏ được khỏi body).
 */
export async function createCreditRequest(
  api: ApiSession,
  opts: { partnerId: number; expectedNewDebt: number; requestedLimit?: number; reason: string; minLimitFromBlock?: string }
): Promise<CreditRequestDto> {
  return api.post<CreditRequestDto>('/api/credit-requests', opts);
}

/**
 * Bóc " [[minLimit=...]]" khỏi câu chặn hạn mức của POS, giữ nguyên dạng chuỗi như apiClient của frontend.
 * Trả null nếu câu không có đoạn này. Con số đi ra từ cột numeric(18,2) nên có phần thập phân ("11000000.00").
 */
export function minLimitFromBlockMessage(message: string): string | null {
  const match = /\[\[minLimit=([^\]]+)\]\]/.exec(message);
  return match ? match[1] : null;
}

export interface RoleFeatures {
  roleCode: string;
  roleName: string;
  features: string[];
  configured: boolean;
}

export async function getFeatureMatrix(api: ApiSession): Promise<RoleFeatures[]> {
  return api.get<RoleFeatures[]>('/api/roles/feature-matrix');
}
