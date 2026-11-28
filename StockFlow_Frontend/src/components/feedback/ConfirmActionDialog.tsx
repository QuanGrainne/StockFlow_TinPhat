'use client';

// Hộp xác nhận trước khi chốt một thao tác (thanh toán, nhận hàng, xuất kho...) – cùng giao diện hộp
// "Hoàn thành phiếu xuất hủy / kiểm kho" đang dùng: tiêu đề, nội dung, [Bỏ qua] [Đồng ý].
// Enter = Đồng ý, Esc = Bỏ qua (bắt ở pha capture để phím tắt của màn bên dưới, VD F9 / Enter, không chạy).

import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface ConfirmActionDialogProps {
  title: string;
  children: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  /** Nút Đồng ý màu đỏ (thao tác hủy / xóa) */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmActionDialog({
  title,
  children,
  confirmText = 'Đồng ý',
  cancelText = 'Bỏ qua',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmActionDialogProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ onConfirm, onCancel });
  useEffect(() => {
    handlers.current = { onConfirm, onCancel };
  });

  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        handlers.current.onConfirm();
      } else if (e.key === 'Escape' || e.key === 'F9') {
        // F9 lần nữa khi đang hỏi: không gửi lại, chỉ giữ hộp (Esc thì đóng)
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') handlers.current.onCancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <div
      className="fixed inset-0 z-[1100] bg-black/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="bg-white rounded-[8px] shadow-lg max-w-md w-full border border-slate-200 text-[#15171a]">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-[15px] font-bold">{title}</h3>
          <button type="button" onClick={onCancel} className="text-[#677484] hover:text-[#15171a] cursor-pointer" aria-label="Đóng">
            <X size={18} />
          </button>
        </div>
        <div className="px-5 py-4 text-[13px] leading-relaxed">{children}</div>
        <div className="px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 h-8 text-xs rounded-[8px] border border-slate-300 bg-white hover:bg-[#f7f8f9] cursor-pointer"
          >
            {cancelText}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className={`px-4 h-8 text-xs rounded-[8px] text-white font-semibold cursor-pointer ${
              danger ? 'bg-[#fb2c36] hover:bg-[#e0242d]' : 'bg-[#0070f4] hover:bg-[#005ac3]'
            }`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
