'use client';

// Nhập lại NVL thừa của lệnh đã hoàn thành / kết thúc về kho đã xuất (phiếu PN, mỗi kho một phiếu).
// Thừa = Đã xuất − Đã dùng (SL đã sản xuất đạt + lỗi × định mức) − Đã nhập lại; hệ thống điền sẵn, người dùng được giảm.
// Lưu là chốt toàn bộ số thừa: phần không nhập lại (NVL hỏng / mất) ghi nhận hao hụt thực tế, bắt buộc lý do.

import LimitedText from '@/components/LimitedText';
import React, { useEffect, useState } from 'react';
import { message } from 'antd';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { ProductCodeLink } from '@/components/links/EntityLinks';
import { productionService } from '../services/productionService';
import type { MaterialLeftover, ProductionOrderDetail } from '../types';
import { fmtQty, guardQtyInput, validQtyText, parseQty } from '../utils/productionFormat';
import { ProductionDialog, btnPrimary, btnSecondary, inputCls, labelCls } from './ProductionDialog';
import { planErrorText } from '../utils/productionPlanFormat';

interface MaterialReturnModalProps {
  orderId: number;
  orderCode: string;
  onClose: () => void;
  onDone: (detail: ProductionOrderDetail) => void;
}

const EPS = 0.004;

export function MaterialReturnModal({ orderId, orderCode, onClose, onDone }: MaterialReturnModalProps) {
  const [state, setState] = useState<{ lines: MaterialLeftover[] | null; error: string | null }>({ lines: null, error: null });
  const [qty, setQty] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stale = false;
    productionService
      .getMaterialLeftovers(orderId)
      .then((lines) => {
        if (stale) return;
        setState({ lines, error: null });
        // Điền sẵn số NVL thừa (làm tròn xuống 2 số lẻ để không vượt số thừa), vd 0,2 Kg
        setQty(Object.fromEntries(lines.map((l) => [l.requirementId, String(Math.floor(l.leftoverQty * 100 + 1e-9) / 100).replace('.', ',')])));
      })
      .catch((err: unknown) => {
        if (!stale) setState({ lines: null, error: planErrorText(err, 'Không tải được số nguyên vật liệu thừa') });
      });
    return () => {
      stale = true;
    };
  }, [orderId]);

  const lines = state.lines ?? [];
  const parsed = lines.map((l) => {
    const raw = qty[l.requirementId] ?? '';
    const value = parseQty(raw);
    return { l, value, invalid: !validQtyText(raw, 'material') || value < 0 || value > l.leftoverQty + EPS };
  });
  const hasInvalid = parsed.some((p) => p.invalid);
  const lessThanLeftover = parsed.some((p) => !p.invalid && p.value < p.l.leftoverQty - EPS);
  const reasonMissing = lessThanLeftover && !reason.trim();

  async function submit() {
    if (hasInvalid) {
      message.error('Nhập số lượng từ 0 đến số NVL thừa, tối đa 1.000.000.000.000, tối đa 2 chữ số thập phân.');
      return;
    }
    if (reasonMissing) {
      message.error('Số nhập lại ít hơn số NVL thừa: vui lòng nhập lý do (phần chênh ghi nhận hao hụt).');
      return;
    }
    setBusy(true);
    try {
      const detail = await productionService.returnMaterials(orderId, {
        items: parsed.map((p) => ({ requirementId: p.l.requirementId, quantity: p.value })),
        reason: reason.trim() || undefined,
      });
      const codes = detail.issues.filter((i) => i.isReturn).slice(0, 3).map((i) => i.issueCode).join(', ');
      message.success(`Đã nhập lại NVL thừa của ${orderCode} về kho${codes ? ` (${codes})` : ''}.`);
      onDone(detail);
    } catch (err) {
      message.error(planErrorText(err, 'Không nhập lại được nguyên vật liệu thừa'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ProductionDialog
      title={`Nhập lại NVL thừa – ${orderCode}`}
      onClose={onClose}
      widthClass="max-w-4xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={btnSecondary}>
            Để sau
          </button>
          <button
            type="button"
            disabled={busy || !state.lines || lines.length === 0 || hasInvalid}
            onClick={() => void submit()}
            className={btnPrimary}
          >
            {busy ? 'Đang lưu...' : 'Nhập lại kho'}
          </button>
        </>
      }
    >
      <p className="mb-3 text-xs text-[#677484]">
        Thừa = Đã xuất − Đã dùng (theo số thành phẩm đã sản xuất <b>đạt + lỗi</b> × định mức) − Đã nhập lại. NVL được nhập về đúng
        kho đã xuất, theo giá lúc xuất. Lưu là chốt toàn bộ số thừa: phần không nhập lại được ghi nhận <b>hao hụt</b>.
      </p>

      {state.error && <div className="mb-2 text-xs text-[#fb2c36]">{state.error}</div>}
      {!state.lines && !state.error && (
        <div className="py-8 text-center text-[#677484] text-xs">
          <Loader2 size={16} className="inline animate-spin mr-1.5 text-[#0070f4]" />
          Đang tính số nguyên vật liệu thừa...
        </div>
      )}
      {state.lines && lines.length === 0 && (
        <div className="py-8 text-center text-[#677484] text-xs">Lệnh không còn nguyên vật liệu thừa cần nhập lại.</div>
      )}

      {lines.length > 0 && (
        <div className="border border-slate-200 rounded-[8px] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[760px]">
            <thead className="bg-[#f7f8f9] border-b border-slate-200 font-semibold text-[#677484]">
              <tr>
                <th className="py-2 px-3 w-28">Mã NVL</th>
                <th className="py-2 px-3">Tên NVL</th>
                <th className="py-2 px-3 w-14 text-center">ĐVT</th>
                <th className="py-2 px-3 w-20 text-right">Đã xuất</th>
                <th className="py-2 px-3 w-20 text-right">Đã dùng</th>
                <th className="py-2 px-3 w-20 text-right">Thừa</th>
                <th className="py-2 px-3 w-28 text-right">Nhập lại</th>
                <th className="py-2 px-3 w-32">Về kho</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {parsed.map(({ l, value, invalid }) => (
                <tr key={l.requirementId}>
                  <td className="py-2 px-3 font-mono font-semibold">
                    <ProductCodeLink code={l.materialCode} productId={l.materialId} />
                  </td>
                  <td className="py-2 px-3">
                    {l.materialName}
                    {l.finishedProductCode && <div className="text-[11px] text-[#677484]">cho {l.finishedProductCode}</div>}
                  </td>
                  <td className="py-2 px-3 text-center">{l.unitName}</td>
                  <td className="py-2 px-3 text-right">{fmtQty(l.issuedQty)}</td>
                  <td className="py-2 px-3 text-right">{fmtQty(l.consumedQty)}</td>
                  <td className="py-2 px-3 text-right font-semibold text-[#d97706]">{fmtQty(l.leftoverQty)}</td>
                  <td className="py-2 px-3 text-right">
                    <input
                      inputMode="decimal"
                      value={qty[l.requirementId] ?? ''}
                      onChange={(e) =>
                        guardQtyInput(e.currentTarget, qty[l.requirementId] ?? '', (v) =>
                          setQty((cur) => ({ ...cur, [l.requirementId]: v })), 'material'
                        )
                      }
                      className={`${inputCls} h-7 text-right ${invalid ? '!border-[#fb2c36]' : ''}`}
                      title={`Tối đa ${fmtQty(l.leftoverQty)} ${l.unitName}`}
                    />
                    {!invalid && value < l.leftoverQty - EPS && (
                      <div className="mt-0.5 text-[11px] text-[#b91c1c]">Hao hụt {fmtQty(l.leftoverQty - value)}</div>
                    )}
                  </td>
                  <td className="py-2 px-3">{l.warehouseNames}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lines.length > 0 && (
        <div className="mt-3">
          <label className={labelCls}>
            Lý do {lessThanLeftover ? <span className="text-[#fb2c36]">* (nhập lại ít hơn số thừa)</span> : '(không bắt buộc)'}
          </label>
          <LimitedText as="textarea"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="VD: 2 kg nhựa bị bẩn, không dùng lại được"
            className={`${inputCls} h-auto py-1.5 resize-none ${reasonMissing ? '!border-[#fb2c36]' : ''}`}
          />
          {lessThanLeftover && (
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#b91c1c]">
              <AlertTriangle size={12} /> Phần không nhập lại sẽ ghi nhận hao hụt thực tế và lệnh không còn báo thừa.
            </div>
          )}
        </div>
      )}
    </ProductionDialog>
  );
}
