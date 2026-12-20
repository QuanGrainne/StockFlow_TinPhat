// src/features/products/components/catalog/EditOptionNameModal.tsx
// Hộp "Sửa vị trí" / "Sửa thương hiệu" (mở từ nút bút chì trong ô chọn ở form Hàng hóa và bộ lọc), theo mẫu KiotViet:
// một ô tên, nút Xóa bên trái, Bỏ qua / Lưu bên phải. Lưu / xóa thực tế do màn hình truyền vào (gọi API hoặc chỉ sửa cục bộ).
'use client';

import React, { useState } from 'react';
import { AlertTriangle, RefreshCw, Trash2, X } from 'lucide-react';

const MAX_NAME_LENGTH = 100;

interface EditOptionNameModalProps {
  /** VD "Sửa vị trí" */
  title: string;
  /** Nhãn ô nhập, VD "Vị trí", "Tên thương hiệu" */
  label: string;
  /** Tên dùng trong câu xác nhận xóa, VD "vị trí", "thương hiệu" */
  noun: string;
  initialName: string;
  /** Số hàng hóa đang dùng giá trị này (0 = mới tạo nhanh, chưa lưu vào hàng hóa nào) */
  usageCount: number;
  onClose: () => void;
  /** Ném lỗi (Error.message) để hiện trong hộp */
  onSave: (newName: string) => Promise<void>;
  onDelete: () => Promise<void>;
}

export function EditOptionNameModal({
  title,
  label,
  noun,
  initialName,
  usageCount,
  onClose,
  onSave,
  onDelete,
}: EditOptionNameModalProps) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: 'save' | 'delete', action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : kind === 'save' ? `Không lưu được ${noun}.` : `Không xóa được ${noun}.`);
      setConfirmDelete(false);
    } finally {
      setBusy(null);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      setError(`Vui lòng nhập tên ${noun}.`);
      return;
    }
    if (trimmed === initialName) {
      onClose();
      return;
    }
    void run('save', () => onSave(trimmed));
  };

  return (
    <div className="fixed inset-0 z-[1100] bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between px-5 py-3.5">
          <h3 className="text-base font-bold text-slate-800">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-700 p-1 rounded-md transition cursor-pointer"
            title="Đóng"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSave} className="text-xs">
          <div className="px-5 pb-4 space-y-3">
            <div>
              <label className="block text-slate-600 mb-1.5">{label}</label>
              <input
                type="text"
                autoFocus
                value={name}
                maxLength={MAX_NAME_LENGTH}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-[13px] text-slate-800 focus:outline-none focus:border-[#0071BA] focus:ring-1 focus:ring-[#0071BA]"
              />
              {usageCount > 0 && (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Đang dùng ở <strong className="text-slate-700">{usageCount.toLocaleString('vi-VN')}</strong> hàng hóa. Đổi
                  tên sẽ cập nhật tất cả.
                </p>
              )}
            </div>

            {error && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {confirmDelete && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-2.5">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>
                    Xóa {noun} <strong>{initialName}</strong>?
                    {usageCount > 0
                      ? ` ${usageCount.toLocaleString('vi-VN')} hàng hóa đang dùng sẽ để trống ${noun} (không xóa hàng hóa).`
                      : ''}
                  </span>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={busy !== null}
                    className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 font-medium cursor-pointer"
                  >
                    Bỏ qua
                  </button>
                  <button
                    type="button"
                    onClick={() => void run('delete', onDelete)}
                    disabled={busy !== null}
                    className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {busy === 'delete' ? <RefreshCw size={13} className="animate-spin" /> : <Trash2 size={13} />}
                    <span>{busy === 'delete' ? 'Đang xóa...' : 'Xóa'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setConfirmDelete(true);
              }}
              disabled={busy !== null || confirmDelete}
              className="h-9 px-2 rounded-lg text-slate-700 hover:text-rose-600 font-medium transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 text-[13px]"
            >
              <Trash2 size={15} />
              <span>Xóa</span>
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium transition cursor-pointer text-[13px]"
              >
                Bỏ qua
              </button>
              <button
                type="submit"
                disabled={busy !== null}
                className="h-9 px-5 rounded-lg bg-[#0071BA] hover:bg-[#005a94] text-white font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 text-[13px]"
              >
                {busy === 'save' && <RefreshCw size={13} className="animate-spin" />}
                <span>{busy === 'save' ? 'Đang lưu...' : 'Lưu'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
