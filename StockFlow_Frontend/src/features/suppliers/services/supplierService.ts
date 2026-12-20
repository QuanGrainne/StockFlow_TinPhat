// src/features/suppliers/services/supplierService.ts
// Service kết nối RESTful API Nhà cung cấp với backend ASP.NET Core & MediatR

import { apiClient, isBusinessError } from '@/lib/api/client';
import {
  Supplier,
  SupplierDetail,
  CreateSupplierPayload,
  UpdateSupplierPayload,
  CreateSupplierPaymentPayload,
  SupplierPaymentResult,
  SupplierProductLink,
  SupplierSortMode,
  SupplierSuggestion,
} from '../types';
import type {
  DebtAdjustmentDetail,
  DebtAdjustPayload,
  DebtAdjustResult,
  DebtRefundPayload,
  DebtRefundResult,
  DebtVoucherDetail,
} from '@/components/debt/types';

export const supplierService = {
  /** Cặp NCC – mặt hàng NCC đã từng giao (phiếu nhập hoàn thành): xếp NCC / hàng phù hợp lên đầu ở màn Nhập hàng */
  getProductLinks(): Promise<SupplierProductLink[]> {
    return apiClient.get<SupplierProductLink[]>('/api/Suppliers/product-links');
  },

  /**
   * Gợi ý NCC cho các mặt hàng đang lập phiếu: mọi NCC có mặt hàng, xếp theo cách đã chọn
   * (đề xuất = 60% điểm giá + 40% điểm số lần mua; NCC có nhiều mặt hàng hơn luôn đứng trước).
   */
  getSuggestions(productIds: number[], sort: SupplierSortMode = 'recommended'): Promise<SupplierSuggestion[]> {
    const query = new URLSearchParams();
    productIds.forEach((id) => query.append('productIds', String(id)));
    query.append('sort', sort);
    return apiClient.get<SupplierSuggestion[]>(`/api/Suppliers/suggestions?${query.toString()}`);
  },

  /**
   * Lấy danh sách Nhà cung cấp kèm tìm kiếm và bộ lọc công nợ, trạng thái, chi nhánh/kho
   */
  async getSuppliers(params?: {
    search?: string;
    debtStatus?: string;
    minDebt?: string;
    maxDebt?: string;
    status?: string;
    warehouseId?: number | string;
    fromDate?: string;
    toDate?: string;
  }): Promise<Supplier[]> {
    try {
      const query = new URLSearchParams();
      if (params?.search && params.search.trim()) {
        query.append('search', params.search.trim());
      }
      if (params?.minDebt) query.append('minDebt', params.minDebt);
      if (params?.maxDebt) query.append('maxDebt', params.maxDebt);
      if (params?.debtStatus && params.debtStatus !== 'ALL') {
        query.append('debtStatus', params.debtStatus);
      }
      if (params?.status && params.status !== 'ALL') {
        query.append('status', params.status);
      }
      if (params?.warehouseId && params.warehouseId !== 'ALL' && Number(params.warehouseId) > 0) {
        query.append('warehouseId', String(params.warehouseId));
      }
      // Lọc theo thời gian phát sinh nhập hàng (YYYY-MM-DD)
      if (params?.fromDate) {
        query.append('fromDate', params.fromDate);
      }
      if (params?.toDate) {
        query.append('toDate', params.toDate);
      }

      const qs = query.toString() ? `?${query.toString()}` : '';
      const data = await apiClient.get<Supplier[]>(`/api/Suppliers${qs}`);
      if (Array.isArray(data)) {
        return data;
      }
      return [];
    } catch (e) {
      if (!isBusinessError(e)) console.error('Lỗi khi tải danh sách Nhà cung cấp:', e);
      throw e;
    }
  },

  /**
   * Lấy chi tiết hồ sơ Nhà cung cấp và lịch sử các đợt nhập kho liên kết
   */
  async getSupplierById(id: number | string): Promise<SupplierDetail> {
    try {
      return await apiClient.get<SupplierDetail>(`/api/Suppliers/${id}`);
    } catch (e) {
      if (!isBusinessError(e)) console.error(`Lỗi khi lấy chi tiết Nhà cung cấp #${id}:`, e);
      throw e;
    }
  },

  /**
   * Thêm mới một Nhà cung cấp (tự động sinh mã NCCxxxxxx hoặc chỉ định mã thủ công)
   */
  async createSupplier(payload: CreateSupplierPayload): Promise<Supplier> {
    try {
      return await apiClient.post<Supplier>('/api/Suppliers', payload);
    } catch (e) {
      if (!isBusinessError(e)) console.error('Lỗi khi tạo mới Nhà cung cấp:', e);
      throw e;
    }
  },

  /**
   * Cập nhật thông tin Nhà cung cấp và số dư nợ
   */
  async updateSupplier(id: number | string, payload: UpdateSupplierPayload): Promise<Supplier> {
    try {
      return await apiClient.put<Supplier>(`/api/Suppliers/${id}`, payload);
    } catch (e) {
      if (!isBusinessError(e)) console.error(`Lỗi khi cập nhật Nhà cung cấp #${id}:`, e);
      throw e;
    }
  },

  /**
   * Bật / Tắt trạng thái giao dịch (ACTIVE <-> INACTIVE)
   */
  async toggleSupplierStatus(id: number | string): Promise<{ isActive: boolean }> {
    try {
      return await apiClient.patch<{ isActive: boolean }>(`/api/Suppliers/${id}/toggle-status`);
    } catch (e) {
      if (!isBusinessError(e)) console.error(`Lỗi khi đổi trạng thái Nhà cung cấp #${id}:`, e);
      throw e;
    }
  },

  /**
   * Xóa Nhà cung cấp hoặc chuyển sang Ngừng hoạt động nếu có chứng từ / công nợ
   */
  async deleteSupplier(id: number | string): Promise<{ success: boolean }> {
    try {
      return await apiClient.delete<{ success: boolean }>(`/api/Suppliers/${id}`);
    } catch (e) {
      if (!isBusinessError(e)) console.error(`Lỗi khi xóa Nhà cung cấp #${id}:`, e);
      throw e;
    }
  },

  /** Điều chỉnh công nợ NCC: tạo phiếu DC..., nợ cần trả = payload.newDebt */
  async adjustSupplierDebt(id: number, payload: DebtAdjustPayload): Promise<DebtAdjustResult> {
    return apiClient.post<DebtAdjustResult>(`/api/Suppliers/${id}/debt-adjustments`, payload);
  },

  async getDebtAdjustment(id: number, code: string): Promise<DebtAdjustmentDetail> {
    return apiClient.get<DebtAdjustmentDetail>(`/api/Suppliers/${id}/debt-adjustments/${encodeURIComponent(code)}`);
  },

  /** Sửa phiếu điều chỉnh: payload.newDebt = nợ cần trả ngay sau phiếu */
  async updateDebtAdjustment(id: number, code: string, payload: DebtAdjustPayload): Promise<void> {
    await apiClient.put(`/api/Suppliers/${id}/debt-adjustments/${encodeURIComponent(code)}`, payload);
  },

  async cancelDebtAdjustment(id: number, code: string): Promise<void> {
    await apiClient.post(`/api/Suppliers/${id}/debt-adjustments/${encodeURIComponent(code)}/cancel`, {});
  },

  /** Tạo phiếu chi thanh toán nợ NCC (PC000001...), có phân bổ vào phiếu nhập */
  async createSupplierPayment(id: number, payload: CreateSupplierPaymentPayload): Promise<SupplierPaymentResult> {
    return apiClient.post<SupplierPaymentResult>(`/api/Suppliers/${id}/payments`, payload);
  },

  /** Phiếu thu tiền từ NCC (PT000001...) khi NCC đang nợ cửa hàng (nợ cần trả âm) */
  async createRefundReceipt(id: number, payload: DebtRefundPayload): Promise<DebtRefundResult> {
    const res = await apiClient.post<{ voucherCode: string; amount: number; remainingPayable: number }>(
      `/api/Suppliers/${id}/refunds`,
      { amount: payload.amount, receiptDate: payload.date, paymentMethod: payload.paymentMethod, notes: payload.notes }
    );
    return { voucherCode: res.voucherCode, amount: res.amount, remainingDebt: res.remainingPayable };
  },

  /** Xem phiếu công nợ NCC theo mã: PC... (thanh toán NCC) / PT... (NCC trả tiền) */
  async getVoucher(id: number, code: string): Promise<DebtVoucherDetail> {
    return apiClient.get<DebtVoucherDetail>(`/api/Suppliers/${id}/vouchers/${encodeURIComponent(code)}`);
  },

  /** Hủy phiếu thu tiền NCC độc lập PT... */
  async cancelRefundReceipt(id: number, code: string): Promise<void> {
    await apiClient.post(`/api/Suppliers/${id}/refunds/${encodeURIComponent(code)}/cancel`, {});
  },
};
