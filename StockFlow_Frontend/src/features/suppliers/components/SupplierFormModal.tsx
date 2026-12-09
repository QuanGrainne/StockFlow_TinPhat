'use client';

// Form Thêm / Cập nhật Nhà cung cấp — modal tự dựng (không dùng antd Modal theo AI_CODING_RULES §5),
// cùng ngôn ngữ giao diện với các form của màn hình Chuyển hàng.
// Tab "Thông tin chung": thông tin cơ bản + hồ sơ (liên hệ, pháp lý, thanh toán, cung ứng).
// Tab "Mặt hàng cung cấp": NCC có bán mặt hàng nào (dùng để gợi ý NCC khi đặt hàng nhập, BUG-03).

import React, { useState, useEffect } from 'react';
import { message } from 'antd';
import { Building2, Loader2, X } from 'lucide-react';
import {
  Supplier,
  CreateSupplierPayload,
  UpdateSupplierPayload,
  SupplierGroup,
  SupplierProfile,
  SupplierProductPayload,
  SUPPLIER_GROUP_LABELS,
} from '../types';
import { supplierService } from '../services/supplierService';
import { isValidVnPhone, PHONE_INVALID_MESSAGE } from '@/lib/utils/phone';
import { NumberInput } from '@/components/inputs/NumberInput';
import SupplierProductsTab, { type SupplierProductRow } from './SupplierProductsTab';
import { digitStringExceeds, MAX_AGGREGATE_AMOUNT_DIGITS , MAX_PAYMENT_AMOUNT, MAX_PAYMENT_AMOUNT_DIGITS } from '@/lib/utils/money';

interface SupplierFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  supplier?: Supplier | null;
  onSaveCreate: (payload: CreateSupplierPayload) => Promise<Supplier>;
  onSaveUpdate: (id: number, payload: UpdateSupplierPayload) => Promise<Supplier>;
}

type FormTab = 'general' | 'products';

const MAX_DAYS = 365;
const MAX_AMOUNT = 999_999_999_999;
const TAX_CODE_MESSAGE = 'Mã số thuế gồm 10 số, hoặc 13 số với đơn vị phụ thuộc (VD 0101234567 hoặc 0101234567-001).';

const labelCls = 'block text-[11px] font-bold text-[#677484] mb-1.5 uppercase tracking-wide';
const inputCls =
  'w-full h-8 px-2.5 rounded-[8px] border border-slate-300 bg-white text-[13px] text-[#15171a] placeholder-[#677484]/70 focus:outline-none focus:border-[#0070f4] transition';
const sectionTitleCls = 'text-[12px] font-semibold text-[#15171a] mb-2';

/** Ô nhập số ngày (0–365), để trống = chưa khai báo */
function DaysInput({ id, value, onChange }: { id: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      maxLength={3}
      value={value ?? ''}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '');
        onChange(digits === '' ? null : Number(digits));
      }}
      placeholder="Số ngày"
      className={`${inputCls} text-right`}
    />
  );
}

export default function SupplierFormModal({
  isOpen,
  onClose,
  onSuccess,
  supplier,
  onSaveCreate,
  onSaveUpdate,
}: SupplierFormModalProps) {
  const isEditing = Boolean(supplier);

  // Khởi tạo từ supplier đang sửa. Component được mount lại (key) mỗi lần mở form nên không cần effect đồng bộ.
  const [code, setCode] = useState(supplier?.code ?? '');
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [email, setEmail] = useState(supplier?.email ?? '');
  const [address, setAddress] = useState(supplier?.address ?? '');
  const [payableAmount, setPayableAmount] = useState<number>(supplier?.currentPayable ?? 0);
  const [isActive, setIsActive] = useState<boolean>(supplier ? supplier.status !== 'INACTIVE' : true);

  // Hồ sơ NCC
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [taxCode, setTaxCode] = useState('');
  const [supplierGroup, setSupplierGroup] = useState<SupplierGroup | ''>('');
  const [paymentTermDays, setPaymentTermDays] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'BANK_TRANSFER' | ''>('');
  const [bankName, setBankName] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [bankAccountHolder, setBankAccountHolder] = useState('');
  const [leadTimeDays, setLeadTimeDays] = useState<number | null>(null);
  const [minOrderValue, setMinOrderValue] = useState<number>(0);
  const [productRows, setProductRows] = useState<SupplierProductRow[]>([]);

  const [tab, setTab] = useState<FormTab>('general');
  // Sửa NCC: hồ sơ và mặt hàng nằm ở API chi tiết → tải xong mới gửi 2 khối này (lỗi tải thì giữ nguyên dữ liệu cũ)
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'loaded' | 'failed'>(isEditing ? 'loading' : 'loaded');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (!isOpen || !supplier) return;
    let cancelled = false;
    supplierService
      .getSupplierById(supplier.partnerId)
      .then((detail) => {
        if (cancelled) return;
        const p = detail.profile;
        setContactName(p?.contactName ?? '');
        setContactPhone(p?.contactPhone ?? '');
        setTaxCode(p?.taxCode ?? '');
        setSupplierGroup((p?.supplierGroup as SupplierGroup | null) ?? '');
        setPaymentTermDays(p?.paymentTermDays ?? null);
        setPaymentMethod(p?.defaultPaymentMethod === 'CASH' || p?.defaultPaymentMethod === 'BANK_TRANSFER' ? p.defaultPaymentMethod : '');
        setBankName(p?.bankName ?? '');
        setBankAccountNo(p?.bankAccountNo ?? '');
        setBankAccountHolder(p?.bankAccountHolder ?? '');
        setLeadTimeDays(p?.defaultLeadTimeDays ?? null);
        setMinOrderValue(p?.minOrderValue ?? 0);
        setProductRows(
          (detail.products ?? []).map((it) => ({
            productId: it.productId,
            productCode: it.productCode,
            productName: it.productName,
            unitName: it.unitName,
            supplierSku: it.supplierSku ?? '',
            quotedPrice: it.quotedPrice ?? 0,
            minOrderQty: it.minOrderQty ?? null,
            leadTimeDays: it.leadTimeDays ?? null,
            isPreferred: it.isPreferred,
          }))
        );
        setDetailState('loaded');
      })
      .catch(() => {
        if (!cancelled) setDetailState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, supplier]);

  /** Kiểm tra trước khi gửi (cùng quy tắc backend); trả thông báo lỗi và tab chứa lỗi */
  const validate = (): { error: string; tab: FormTab } | null => {
    if (!name.trim()) return { error: 'Tên nhà cung cấp không được để trống.', tab: 'general' };
    // Số điện thoại: bắt buộc khi thêm NCC mới; có nhập thì phải đúng định dạng VN (cùng quy tắc backend)
    if (!isEditing && !phone.trim()) return { error: 'Vui lòng nhập số điện thoại nhà cung cấp.', tab: 'general' };
    if (phone.trim() && !isValidVnPhone(phone.trim())) return { error: PHONE_INVALID_MESSAGE, tab: 'general' };
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      return { error: 'Địa chỉ email không đúng định dạng.', tab: 'general' };
    if (contactPhone.trim() && !isValidVnPhone(contactPhone.trim()))
      return { error: 'Số điện thoại người liên hệ không đúng định dạng (từ 10-11 số, ví dụ: 0912 345 678).', tab: 'general' };
    if (taxCode.trim() && !/^\d{10}(-?\d{3})?$/.test(taxCode.trim())) return { error: TAX_CODE_MESSAGE, tab: 'general' };
    if (paymentTermDays !== null && paymentTermDays > MAX_DAYS)
      return { error: `Hạn thanh toán từ 0 đến ${MAX_DAYS} ngày.`, tab: 'general' };
    if (bankAccountNo.trim() && !/^\d{6,20}$/.test(bankAccountNo.trim()))
      return { error: 'Số tài khoản chỉ gồm chữ số, từ 6 đến 20 số.', tab: 'general' };
    if (bankAccountNo.trim() && !bankName.trim()) return { error: 'Vui lòng nhập tên ngân hàng của số tài khoản.', tab: 'general' };
    if (leadTimeDays !== null && leadTimeDays > MAX_DAYS)
      return { error: `Số ngày giao hàng từ 0 đến ${MAX_DAYS} ngày.`, tab: 'general' };
    if (minOrderValue > MAX_AMOUNT) return { error: 'Giá trị đơn tối thiểu vượt quá 999.999.999.999 đ.', tab: 'general' };

    const noPrice = productRows.filter((r) => r.quotedPrice <= 0);
    if (noPrice.length > 0)
      return { error: `Vui lòng nhập giá chào lớn hơn 0 cho: ${noPrice.map((r) => r.productCode).join(', ')}.`, tab: 'products' };
    if (productRows.some((r) => r.quotedPrice > MAX_AMOUNT))
      return { error: 'Giá chào vượt quá giới hạn 999.999.999.999 đ.', tab: 'products' };
    if (productRows.some((r) => r.leadTimeDays !== null && r.leadTimeDays > MAX_DAYS))
      return { error: `Số ngày giao hàng từ 0 đến ${MAX_DAYS} ngày.`, tab: 'products' };
    return null;
  };

  const buildProfile = (): SupplierProfile => ({
    contactName: contactName.trim(),
    contactPhone: contactPhone.trim(),
    taxCode: taxCode.trim(),
    supplierGroup,
    paymentTermDays,
    defaultPaymentMethod: paymentMethod,
    bankName: bankName.trim(),
    bankAccountNo: bankAccountNo.trim(),
    bankAccountHolder: bankAccountHolder.trim(),
    defaultLeadTimeDays: leadTimeDays,
    minOrderValue: minOrderValue > 0 ? minOrderValue : null,
  });

  const buildProducts = (): SupplierProductPayload[] =>
    productRows.map((r) => ({
      productId: r.productId,
      supplierSku: r.supplierSku.trim() || undefined,
      quotedPrice: r.quotedPrice,
      minOrderQty: r.minOrderQty,
      leadTimeDays: r.leadTimeDays,
      isPreferred: r.isPreferred,
    }));

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading || detailState === 'loading') return;

    const invalid = validate();
    if (invalid) {
      setErrorMessage(invalid.error);
      setTab(invalid.tab);
      return;
    }
    if (isEditing && digitStringExceeds(Math.trunc(Math.abs(payableAmount)).toString(), MAX_AGGREGATE_AMOUNT_DIGITS)) {
      setErrorMessage('Nợ đầu kỳ không được vượt quá 10^24 VNĐ.');
      return;
    }

    setLoading(true);
    setErrorMessage('');

    // Sửa NCC mà không tải được chi tiết: không gửi hồ sơ / mặt hàng để backend giữ nguyên dữ liệu cũ
    const sendDetail = detailState === 'loaded';

    try {
      if (isEditing && supplier) {
        await onSaveUpdate(supplier.partnerId, {
          name: name.trim(),
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          address: address.trim() || undefined,
          currentPayable: payableAmount >= 0 ? payableAmount : 0,
          isActive,
          profile: sendDetail ? buildProfile() : undefined,
          products: sendDetail ? buildProducts() : undefined,
        });
        message.success('Cập nhật thông tin Nhà cung cấp thành công!');
      } else {
        await onSaveCreate({
          code: code.trim() || undefined,
          name: name.trim(),
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          address: address.trim() || undefined,
          initialPayable: 0,
          profile: buildProfile(),
          products: buildProducts(),
        });
        message.success('Thêm mới Nhà cung cấp thành công!');
      }
      onSuccess();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Có lỗi xảy ra khi lưu dữ liệu.';
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  // Đóng bằng phím Esc, lưu bằng F9 (giữ phím tắt của form cũ)
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
      if (e.key === 'F9') {
        e.preventDefault();
        void handleSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!isOpen) return null;

  const tabBtnCls = (active: boolean) =>
    `px-3 h-9 text-[13px] font-semibold border-b-2 transition cursor-pointer ${
      active ? 'border-[#0070f4] text-[#0070f4]' : 'border-transparent text-[#677484] hover:text-[#15171a]'
    }`;

  return (
    <div
      className="fixed inset-0 z-[1050] bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col animate-in fade-in zoom-in-95 duration-150 text-[13px] text-[#15171a]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[8px] bg-[#e6f1fe] text-[#0070f4] flex items-center justify-center">
              <Building2 size={16} />
            </div>
            <div>
              <h3 className="text-[16px] font-bold text-[#15171a] leading-tight">
                {isEditing ? 'Cập nhật nhà cung cấp' : 'Thêm nhà cung cấp'}
              </h3>
              {isEditing && (
                <p className="text-[11px] text-[#677484]">
                  Mã: <strong className="text-[#0070f4] font-mono">{supplier?.code}</strong>
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="p-1.5 rounded-[8px] text-[#677484] hover:text-[#15171a] hover:bg-[#f7f8f9] transition cursor-pointer disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-6 border-b border-slate-200">
          <button type="button" onClick={() => setTab('general')} className={tabBtnCls(tab === 'general')}>
            Thông tin chung
          </button>
          <button type="button" onClick={() => setTab('products')} className={tabBtnCls(tab === 'products')}>
            Mặt hàng cung cấp{productRows.length > 0 ? ` (${productRows.length})` : ''}
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="px-6 py-4 space-y-4 overflow-y-auto flex-1">
          {errorMessage && (
            <div className="px-3 py-2 rounded-[8px] bg-[#fef2f2] border border-[#fecaca] text-[#fb2c36] text-xs">
              {errorMessage}
            </div>
          )}
          {detailState === 'loading' && (
            <div className="flex items-center gap-2 text-xs text-[#677484]">
              <Loader2 size={14} className="animate-spin" /> Đang tải hồ sơ nhà cung cấp...
            </div>
          )}
          {detailState === 'failed' && (
            <div className="px-3 py-2 rounded-[8px] bg-amber-50 border border-amber-200 text-amber-700 text-xs">
              Không tải được hồ sơ và mặt hàng cung cấp. Bạn vẫn sửa được thông tin cơ bản; hồ sơ cũ được giữ nguyên.
            </div>
          )}

          {tab === 'general' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls} htmlFor="supplier-code">Mã nhà cung cấp</label>
                  <input
                    id="supplier-code"
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    disabled={isEditing}
                    placeholder="Tự động"
                    className={`${inputCls} font-mono disabled:bg-[#f7f8f9] disabled:text-[#677484] disabled:cursor-not-allowed`}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="supplier-name">
                    Tên nhà cung cấp <span className="text-[#fb2c36]">*</span>
                  </label>
                  <input
                    id="supplier-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Bắt buộc"
                    autoFocus
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="supplier-phone">
                    Điện thoại {!isEditing && <span className="text-[#fb2c36]">*</span>}
                  </label>
                  <input
                    id="supplier-phone"
                    type="text"
                    maxLength={12}
                    placeholder="0912345678"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ''))}
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="supplier-email">Email</label>
                  <input
                    id="supplier-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@gmail.com"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls} htmlFor="supplier-address">Địa chỉ</label>
                <input
                  id="supplier-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Số nhà, đường, quận/huyện, tỉnh/thành phố"
                  className={inputCls}
                />
              </div>

              {/* Liên hệ & pháp lý */}
              <div className="pt-1 border-t border-slate-100">
                <p className={`${sectionTitleCls} mt-3`}>Người liên hệ & pháp lý</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls} htmlFor="supplier-contact-name">Người liên hệ</label>
                    <input
                      id="supplier-contact-name"
                      type="text"
                      maxLength={100}
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="VD: Chị Lan – phòng kinh doanh"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="supplier-contact-phone">SĐT người liên hệ</label>
                    <input
                      id="supplier-contact-phone"
                      type="text"
                      maxLength={12}
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value.replace(/[^\d+]/g, ''))}
                      placeholder="0987654321"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="supplier-tax-code">Mã số thuế</label>
                    <input
                      id="supplier-tax-code"
                      type="text"
                      maxLength={14}
                      value={taxCode}
                      onChange={(e) => setTaxCode(e.target.value.replace(/[^\d-]/g, ''))}
                      placeholder="0101234567"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="supplier-group">Nhóm nhà cung cấp</label>
                    <select
                      id="supplier-group"
                      value={supplierGroup}
                      onChange={(e) => setSupplierGroup(e.target.value as SupplierGroup | '')}
                      className={inputCls}
                    >
                      <option value="">— Chưa phân loại —</option>
                      {(Object.keys(SUPPLIER_GROUP_LABELS) as SupplierGroup[]).map((g) => (
                        <option key={g} value={g}>
                          {SUPPLIER_GROUP_LABELS[g]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Thanh toán */}
              <div className="pt-1 border-t border-slate-100">
                <p className={`${sectionTitleCls} mt-3`}>Thanh toán</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className={labelCls} htmlFor="supplier-payment-term">Hạn thanh toán (ngày)</label>
                    <DaysInput id="supplier-payment-term" value={paymentTermDays} onChange={setPaymentTermDays} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="supplier-payment-method">Hình thức mặc định</label>
                    <select
                      id="supplier-payment-method"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as 'CASH' | 'BANK_TRANSFER' | '')}
                      className={inputCls}
                    >
                      <option value="">— Chưa chọn —</option>
                      <option value="CASH">Tiền mặt</option>
                      <option value="BANK_TRANSFER">Chuyển khoản</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="supplier-bank-name">Ngân hàng</label>
                    <input
                      id="supplier-bank-name"
                      type="text"
                      maxLength={100}
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      placeholder="VD: Vietcombank"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="supplier-bank-account">Số tài khoản</label>
                    <input
                      id="supplier-bank-account"
                      type="text"
                      inputMode="numeric"
                      maxLength={20}
                      value={bankAccountNo}
                      onChange={(e) => setBankAccountNo(e.target.value.replace(/\D/g, ''))}
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls} htmlFor="supplier-bank-holder">Chủ tài khoản</label>
                    <input
                      id="supplier-bank-holder"
                      type="text"
                      maxLength={100}
                      value={bankAccountHolder}
                      onChange={(e) => setBankAccountHolder(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              {/* Cung ứng */}
              <div className="pt-1 border-t border-slate-100">
                <p className={`${sectionTitleCls} mt-3`}>Cung ứng</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls} htmlFor="supplier-lead-time">Thời gian giao mặc định (ngày)</label>
                    <DaysInput id="supplier-lead-time" value={leadTimeDays} onChange={setLeadTimeDays} />
                  </div>
                  <div>
                    <label className={labelCls}>Giá trị đơn tối thiểu (đ)</label>
                    <NumberInput value={minOrderValue} onChange={setMinOrderValue} max={MAX_PAYMENT_AMOUNT} blockOnExceed maxDigits={MAX_PAYMENT_AMOUNT_DIGITS} className="w-full" />
                  </div>
                </div>
              </div>

              {/* Chỉ khi cập nhật: nợ hiện tại + trạng thái (form tạo mới không nhập nợ đầu kỳ) */}
              {isEditing && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end pt-4 border-t border-slate-100">
                  <div>
                    <label className={labelCls} htmlFor="supplier-payable">Nợ cần trả hiện tại</label>
                    <input
                      id="supplier-payable"
                      type="number"
                      min={0}
                      step={1000}
                      value={payableAmount}
                      onChange={(e) => setPayableAmount(Number(e.target.value) || 0)}
                      className={`${inputCls} text-right font-mono font-bold`}
                    />
                  </div>
                  <label className="flex items-center gap-2 h-8 cursor-pointer">
                    <input
                      id="supplier-active"
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="rounded text-[#0070f4] focus:ring-[#0070f4] h-3.5 w-3.5 border-slate-300 cursor-pointer"
                    />
                    <span className={`text-xs font-semibold ${isActive ? 'text-[#16a34a]' : 'text-[#677484]'}`}>
                      {isActive ? 'Đang giao dịch' : 'Ngừng giao dịch'}
                    </span>
                  </label>
                </div>
              )}
            </>
          ) : (
            <SupplierProductsTab rows={productRows} onChange={setProductRows} />
          )}
        </form>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-6 py-3 border-t border-slate-200 bg-[#f7f8f9] rounded-b-2xl">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="inline-flex items-center px-3.5 h-8 rounded-[8px] border border-slate-300 hover:bg-white text-[#15171a] text-[13px] font-medium transition cursor-pointer bg-white disabled:opacity-50"
          >
            Bỏ qua
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={loading || detailState === 'loading'}
            className="inline-flex items-center px-4 h-8 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white text-[13px] font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
          >
            {loading ? 'Đang lưu...' : 'Lưu'}
          </button>
        </div>
      </div>
    </div>
  );
}
