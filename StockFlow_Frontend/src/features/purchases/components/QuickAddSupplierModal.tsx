'use client';

import { useState } from 'react';
import { Modal, message } from 'antd';
import { supplierService } from '@/features/suppliers/services/supplierService';
import { Supplier } from '@/features/suppliers/types';
import { isValidVnPhone, PHONE_INVALID_MESSAGE } from '@/lib/utils/phone';

interface QuickAddSupplierModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (supplier: Supplier) => void;
}

export function QuickAddSupplierModal({ open, onClose, onSuccess }: QuickAddSupplierModalProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  // Lỗi hiện ngay dưới ô (nhận xét Hội đồng: form tạo nhanh NCC cho nhập linh tinh hoặc để trống số điện thoại)
  const [phoneError, setPhoneError] = useState('');

  async function handleOk() {
    if (!name.trim()) {
      message.error('Vui lòng nhập tên nhà cung cấp');
      return;
    }
    if (!phone.trim()) {
      setPhoneError('Vui lòng nhập số điện thoại nhà cung cấp.');
      return;
    }
    if (!isValidVnPhone(phone.trim())) {
      setPhoneError(PHONE_INVALID_MESSAGE);
      return;
    }
    try {
      setLoading(true);
      const created = await supplierService.createSupplier({
        name: name.trim(),
        phone: phone.trim(),
      });
      message.success(`Đã tạo NCC: ${created.name} (${created.code})`);
      onSuccess(created);
      setName('');
      setPhone('');
      setPhoneError('');
      onClose();
    } catch (err: unknown) {
      message.error(err instanceof Error && err.message ? err.message : 'Lỗi khi tạo nhà cung cấp');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      title="Thêm nhanh nhà cung cấp mới"
      open={open}
      onCancel={onClose}
      onOk={handleOk}
      confirmLoading={loading}
      okText="Lưu & Chọn NCC"
      cancelText="Hủy"
      okButtonProps={{ style: { backgroundColor: '#0070f4' } }}
    >
      <div className="space-y-3 py-2 text-xs">
        <div>
          <label className="block text-slate-700 font-medium mb-1">Tên nhà cung cấp *</label>
          <input
            type="text"
            placeholder="Ví dụ: Công ty Nhựa Song Long"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-8 px-2.5 border border-slate-300 rounded text-xs outline-none focus:border-blue-500"
          />
        </div>
        <div>
          <label className="block text-slate-700 font-medium mb-1">Số điện thoại *</label>
          <input
            type="text"
            inputMode="tel"
            maxLength={12}
            placeholder="0912345678"
            value={phone}
            onChange={(e) => {
              // Chỉ nhận chữ số và dấu + (số +84…)
              setPhone(e.target.value.replace(/[^\d+]/g, ''));
              setPhoneError('');
            }}
            className={`w-full h-8 px-2.5 border rounded text-xs outline-none ${
              phoneError ? 'border-[#fb2c36] focus:border-[#fb2c36]' : 'border-slate-300 focus:border-blue-500'
            }`}
          />
          {phoneError && <div className="mt-1 text-[11px] text-[#fb2c36]">{phoneError}</div>}
        </div>
      </div>
    </Modal>
  );
}
