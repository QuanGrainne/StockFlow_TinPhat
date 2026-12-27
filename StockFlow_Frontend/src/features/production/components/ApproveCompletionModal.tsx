'use client';

// Duyệt hoàn thành lệnh sản xuất (Manager): nhập SL thực tế đạt / lỗi của từng thành phẩm,
// hệ thống TỰ SINH phiếu nhập thành phẩm vào kho đã chọn. Nhập đủ kế hoạch thì lệnh chuyển Hoàn thành;
// chưa đủ thì lệnh vẫn Đang sản xuất để duyệt nhập tiếp đợt sau (BR-38); tick "Kết thúc lệnh" (bắt buộc lý do)
// để chuyển Hoàn thành luôn khi không sản xuất bù (vd có thành phẩm lỗi).
// Vị trí lưu kho: đã ẩn khỏi form (danh sách cũ lấy "Vị trí" của mọi hàng hóa, không theo kho nhận) → gửi null.
// Giữ luật của nhập thành phẩm: BR-35 vượt kế hoạch hỏi [Có]/[Không], BR-36 chỉ SL đạt vào tồn,
// BR-37 cần nhiều NVL hơn số đã xuất → bắt buộc ghi chú (phiếu gắn cờ xem xét).

import BusinessTimeInput from '@/components/BusinessTimeInput';
import { vnToday } from '@/utils/businessTime';
import LimitedText from '@/components/LimitedText';
import React, { useMemo, useState } from 'react';
import { message } from 'antd';
import { AlertTriangle } from 'lucide-react';
import { useActiveWarehouse } from '@/lib/warehouse/useActiveWarehouse';
import { productionService } from '../services/productionService';
import type { ProductionOrderDetail } from '../types';
import { errorText, fmtQty, guardQtyInput, parseQty, validQtyText, producedSoFar, producibleFromIssued } from '../utils/productionFormat';
import { ProductionDialog, btnPrimary, btnSecondary, inputCls, labelCls } from './ProductionDialog';
import ConfirmActionDialog from '@/components/feedback/ConfirmActionDialog';

interface ApproveCompletionModalProps {
  detail: ProductionOrderDetail;
  onClose: () => void;
  onDone: (detail: ProductionOrderDetail) => void;
}

interface LineDraft {
  productionOrderItemId: number | null;
  productCode: string;
  productName: string;
  unitName: string;
  planned: number;
  received: number;
  /** Tối đa duyệt được đợt này theo NVL đã xuất (đạt + lỗi); null = không giới hạn */
  maxApprovable: number | null;
  accepted: string;
  defect: string;
  defectReason: string;
}

const CONFIRM_WAREHOUSE = '[CONFIRM_WAREHOUSE_CHANGE]';
const CONFIRM_EXCEED = '[CONFIRM_EXCEED_PLAN]';
const MATERIAL_WARNING = 'Số thành phẩm cần nhiều NVL hơn số đã xuất';
const DEFECT_REASONS = ['Trầy xước bề mặt / phồng màng', 'Cong vênh do nhiệt', 'Nứt mối nối', 'Sai độ dày', 'Khác'];

const qtyOrZero = (v: string) => (v.trim() === '' ? 0 : parseQty(v));
const badQty = (text: string) => text !== '' && !validQtyText(text);

export function ApproveCompletionModal({ detail, onClose, onDone }: ApproveCompletionModalProps) {
  const s = detail.summary;
  const { activeWarehouse, warehouses } = useActiveWarehouse();
  const [warehouseId, setWarehouseId] = useState<number>(activeWarehouse.warehouseId);
  const [manualLot, setManualLot] = useState<string | null>(null);
  const [productionDate, setProductionDate] = useState(vnToday);
  const automaticLot = `${s.code}-${(productionDate || vnToday()).replace(/-/g, '')}`;
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  // Hỏi xác nhận trước khi duyệt (sinh phiếu nhập thành phẩm, cộng tồn kho)
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [warehouseWarning, setWarehouseWarning] = useState<{ text: string; exceed: boolean } | null>(null);
  const [exceedMsg, setExceedMsg] = useState<string | null>(null);
  const [needReviewNote, setNeedReviewNote] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  /** Kết thúc lệnh dù chưa đủ kế hoạch: mặc định không tick (lệnh vẫn Đang sản xuất để nhập bù) */
  const [finishOrder, setFinishOrder] = useState(false);
  const [finishReason, setFinishReason] = useState('');

  // Mỗi thành phẩm của lệnh 1 dòng, mặc định SL đạt = phần còn lại theo kế hoạch, không vượt số làm được từ NVL đã xuất
  const [lines, setLines] = useState<LineDraft[]>(() => {
    const items =
      s.items && s.items.length > 0
        ? s.items.map((it) => ({ ...it, id: it.productionOrderItemId || null }))
        : [{ ...s, id: null, plannedQuantity: s.plannedQuantity, receivedQuantity: s.receivedQuantity }];
    return items.map((it) => {
      const remaining = Math.max(0, Math.round((it.plannedQuantity - it.receivedQuantity) * 100) / 100);
      // Số làm được từ NVL đã xuất − đã nhập (đạt + lỗi) = tối đa duyệt đợt này (backend chặn cùng luật)
      const producible = producibleFromIssued(detail.materials, it.plannedQuantity, it.id, undefined, items.length > 1);
      const maxApprovable =
        producible == null ? null : Math.max(0, Math.round((producible - producedSoFar(detail.receipts, it.productId)) * 100) / 100);
      const suggest = maxApprovable == null ? 0 : Math.floor(Math.min(remaining, maxApprovable));
      return {
        productionOrderItemId: it.id,
        productCode: it.productCode,
        productName: it.productName,
        unitName: it.unitName,
        planned: it.plannedQuantity,
        received: it.receivedQuantity,
        maxApprovable,
        accepted: suggest > 0 ? String(suggest) : '0',
        defect: '',
        defectReason: '',
      };
    });
  });

  const parsed = useMemo(
    () =>
      lines.map((l) => {
        const accepted = qtyOrZero(l.accepted);
        const defect = qtyOrZero(l.defect);
        return {
          accepted,
          defect,
          acceptedBad: badQty(l.accepted),
          defectBad: badQty(l.defect),
          reasonMissing: !badQty(l.defect) && defect > 0 && !l.defectReason.trim(),
          exceeds: !badQty(l.accepted) && Math.round((l.received + accepted) * 100) > Math.round(l.planned * 100),
          // Vượt số làm được từ NVL đã xuất → không cho duyệt
          overMaterial:
            l.maxApprovable != null && !badQty(l.accepted) && !badQty(l.defect) && Math.round((accepted + defect) * 100) > Math.round(l.maxApprovable * 100),
        };
      }),
    [lines]
  );

  const totalProduced = parsed.reduce((sum, p) => sum + (p.acceptedBad ? 0 : p.accepted) + (p.defectBad ? 0 : p.defect), 0);
  // Sau đợt duyệt này vẫn chưa đủ kế hoạch (tính theo SL đạt) → cho chọn "Kết thúc lệnh"
  const stillShort = lines.some((l, i) => l.received + (parsed[i].acceptedBad ? 0 : parsed[i].accepted) < l.planned - 1e-9);
  const finishing = stillShort && finishOrder;

  function updateLine(idx: number, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function validate(): boolean {
    if (productionDate && (productionDate > vnToday() || (s.createdDate && productionDate < s.createdDate.slice(0, 10)))) {
      message.error('Ngày sản xuất phải từ ngày bắt đầu lệnh đến hôm nay.');
      return false;
    }
    const badIdx = parsed.findIndex((p) => p.acceptedBad || p.defectBad);
    if (badIdx >= 0) {
      message.error(`Số lượng của thành phẩm ${lines[badIdx].productCode} phải là số nguyên không âm.`);
      return false;
    }
    const missing = lines.find((l, i) => l.maxApprovable == null && parsed[i].accepted + parsed[i].defect > 0);
    if (missing) {
      message.error('Thành phẩm ' + missing.productCode + ' thiếu định mức hoặc có nhu cầu NVL bằng 0. Vui lòng điều chỉnh trước khi duyệt.');
      return false;
    }
    const overIdx = parsed.findIndex((p) => p.overMaterial);
    if (overIdx >= 0) {
      const l = lines[overIdx];
      message.error(
        `Thành phẩm ${l.productCode}: NVL đã xuất chỉ đủ duyệt tối đa ${fmtQty(l.maxApprovable)} ${l.unitName} (đạt + lỗi). Vui lòng Xuất bổ sung NVL trước.`
      );
      return false;
    }
    const reasonIdx = parsed.findIndex((p) => p.reasonMissing);
    if (reasonIdx >= 0) {
      message.error(`Vui lòng nhập lý do lỗi của thành phẩm ${lines[reasonIdx].productCode}.`);
      return false;
    }
    if (totalProduced <= 0 && !finishing) {
      message.error('Tổng số lượng thành phẩm (đạt + lỗi) phải lớn hơn 0. Không sản xuất bù / tiếp thì tick "Kết thúc lệnh".');
      return false;
    }
    if (finishing && !finishReason.trim()) {
      message.error('Vui lòng nhập lý do kết thúc lệnh.');
      return false;
    }
    return true;
  }

  async function submit(confirmExceed: boolean, note: string | null, confirmWarehouseChange = false) {
    if (!validate()) return;
    setBusy(true);
    try {
      // Không nhập thêm thành phẩm, chỉ kết thúc lệnh (vd đã dùng hết NVL, không sản xuất bù hàng lỗi)
      if (finishing && totalProduced <= 0) {
        const closed = await productionService.closeOrder(s.productionOrderId, finishReason.trim());
        message.success(`Đã kết thúc lệnh ${s.code} (không sản xuất bù / tiếp).`);
        onDone(closed);
        return;
      }
      const result = await productionService.approveOrder(s.productionOrderId, {
        warehouseId,
        locationId: null,
        locationName: null,
        lotNumber: manualLot?.trim() || null,
        productionDate: productionDate || null,
        notes: notes.trim() || null,
        reviewNote: note,
        confirmExceedPlan: confirmExceed,
        confirmWarehouseChange,
        finishOrder: finishing,
        finishReason: finishing ? finishReason.trim() : null,
        lines: lines.map((l, i) => ({
          productionOrderItemId: l.productionOrderItemId,
          acceptedQuantity: parsed[i].accepted,
          defectQuantity: parsed[i].defect,
          defectReason: parsed[i].defect > 0 ? l.defectReason.trim() : null,
        })),
      });
      message.success(
        result.summary.status === 'COMPLETED'
          ? finishing
            ? `Đã nhập thành phẩm và kết thúc lệnh ${s.code} (chưa đủ kế hoạch, không sản xuất bù).`
            : `Đã duyệt hoàn thành lệnh ${s.code} và tự sinh phiếu nhập thành phẩm.`
          : `Đã nhập thành phẩm cho lệnh ${s.code}. Chưa đủ kế hoạch nên lệnh vẫn Đang sản xuất, có thể duyệt nhập tiếp.`
      );
      onDone(result);
    } catch (err) {
      const msg = errorText(err, 'Không duyệt hoàn thành được lệnh sản xuất');
      if (msg.includes(CONFIRM_EXCEED)) setExceedMsg(msg.replace(CONFIRM_EXCEED, '').trim());
      else if (msg.includes(CONFIRM_WAREHOUSE)) {
        setWarehouseWarning({ text: msg.replace(CONFIRM_WAREHOUSE, '').trim(), exceed: confirmExceed });
      } else if (msg.startsWith(MATERIAL_WARNING)) setNeedReviewNote(true);
      else message.error(msg);
    } finally {
      setBusy(false);
    }
  }

  const currentNote = reviewNote.trim() || null;

  return (
    <>
      {confirmOpen && (
        <ConfirmActionDialog
          title={`Duyệt hoàn thành lệnh ${s.code}`}
          confirmText="Duyệt hoàn thành"
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => {
            setConfirmOpen(false);
            void submit(false, currentNote);
          }}
        >
          {finishing && totalProduced <= 0
            ? 'Bạn có chắc chắn muốn kết thúc lệnh sản xuất?'
            : 'Bạn có chắc chắn muốn duyệt hoàn thành?'}
        </ConfirmActionDialog>
      )}
      <ProductionDialog
        title={
          <span>
            Duyệt hoàn thành <span className="font-mono text-[#0070f4]">· {s.code}</span>
          </span>
        }
        onClose={onClose}
        widthClass="max-w-3xl"
        footer={
          <>
            <button type="button" onClick={onClose} className={btnSecondary}>
              Bỏ qua
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (validate()) setConfirmOpen(true);
              }}
              className={btnPrimary}
            >
              {busy ? 'Đang xử lý...' : 'Duyệt hoàn thành'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-[#677484] leading-relaxed">
            Nhập số lượng <b>thực tế</b> sản xuất được. Hệ thống tự sinh phiếu nhập thành phẩm (chỉ SL đạt vào tồn kho, giữ nguyên giá vốn
            hiện có của thành phẩm). Nhập <b>đủ kế hoạch</b> thì lệnh chuyển sang <b>Hoàn thành</b>; chưa đủ thì lệnh vẫn <b>Đang sản xuất</b> để duyệt nhập tiếp
            (không sản xuất bù thì tick &quot;Kết thúc lệnh&quot; bên dưới). Chỉ duyệt được tối đa số thành phẩm làm được từ <b>NVL đã xuất</b> (cột
            &quot;Tối đa duyệt&quot;, tính cả SL lỗi); muốn duyệt thêm thì Xuất bổ sung NVL trước.
          </p>

          <div className="border border-slate-200 rounded-[8px] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs min-w-[680px]">
              <thead className="bg-[#f7f8f9] text-[#677484] border-b border-slate-200">
                <tr>
                  <th className="py-1.5 px-3 w-28">Mã TP</th>
                  <th className="py-1.5 px-3">Tên thành phẩm</th>
                  <th className="py-1.5 px-3 w-20 text-right">Kế hoạch</th>
                  <th className="py-1.5 px-3 w-20 text-right">Đã nhập</th>
                  <th className="py-1.5 px-3 w-24 text-right" title="Số thành phẩm (đạt + lỗi) còn làm được từ NVL đã xuất">
                    Tối đa duyệt
                  </th>
                  <th className="py-1.5 px-3 w-28 text-right">SL đạt *</th>
                  <th className="py-1.5 px-3 w-24 text-right">SL lỗi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l, i) => {
                  const p = parsed[i];
                  return (
                    <React.Fragment key={l.productionOrderItemId ?? `single-${l.productCode}`}>
                      <tr>
                        <td className="py-1.5 px-3 font-mono font-semibold text-[#0070f4]">{l.productCode}</td>
                        <td className="py-1.5 px-3">
                          {l.productName} <span className="text-slate-400">({l.unitName})</span>
                        </td>
                        <td className="py-1.5 px-3 text-right">{fmtQty(l.planned)}</td>
                        <td className="py-1.5 px-3 text-right text-[#16a34a]">{fmtQty(l.received)}</td>
                        <td className={`py-1.5 px-3 text-right font-semibold ${p.overMaterial ? 'text-[#fb2c36]' : 'text-[#0070f4]'}`}>
                          {l.maxApprovable == null ? 'Kiểm tra định mức' : fmtQty(l.maxApprovable)}
                        </td>
                        <td className="py-1 px-3">
                          <input
                            inputMode="numeric"
                            value={l.accepted}
                            onChange={(e) => guardQtyInput(e.currentTarget, l.accepted, (v) => updateLine(i, { accepted: v }))}
                            className={`w-full h-7 px-2 text-right text-xs border rounded-[6px] focus:outline-none ${
                              p.acceptedBad || p.overMaterial
                                ? 'border-[#fb2c36] bg-[#fef2f2]'
                                : p.exceeds
                                  ? 'border-amber-400 bg-amber-50/50'
                                  : 'border-slate-300 focus:border-[#0070f4]'
                            }`}
                          />
                        </td>
                        <td className="py-1 px-3">
                          <input
                            inputMode="numeric"
                            value={l.defect}
                            onChange={(e) => guardQtyInput(e.currentTarget, l.defect, (v) => updateLine(i, { defect: v }))}
                            placeholder="0"
                            className={`w-full h-7 px-2 text-right text-xs border rounded-[6px] focus:outline-none ${
                              p.defectBad || p.overMaterial ? 'border-[#fb2c36] bg-[#fef2f2]' : 'border-slate-300 focus:border-[#0070f4]'
                            }`}
                          />
                        </td>
                      </tr>
                      {!p.defectBad && p.defect > 0 && (
                        <tr className="bg-slate-50/60">
                          <td />
                          <td colSpan={6} className="py-1 px-3">
                            <LimitedText as="input"
                              list="stockflow-approve-defect-reasons"
                              value={l.defectReason}
                              onChange={(e) => updateLine(i, { defectReason: e.target.value })}
                              maxLength={500}
                              placeholder={`Lý do lỗi của ${l.productCode} *`}
                              className={`w-full h-7 px-2 text-xs border rounded-[6px] focus:outline-none bg-white ${
                                p.reasonMissing ? 'border-[#fb2c36]' : 'border-slate-300 focus:border-[#0070f4]'
                              }`}
                            />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            <datalist id="stockflow-approve-defect-reasons">
              {DEFECT_REASONS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </div>
          {parsed.some((p) => p.overMaterial) && (
            <p className="text-xs text-[#fb2c36]">
              SL đạt + lỗi vượt số thành phẩm làm được từ NVL đã xuất — giảm số lượng hoặc Xuất bổ sung NVL trước khi duyệt.
            </p>
          )}
          {parsed.some((p) => p.exceeds) && (
            <p className="text-xs text-amber-700">Có thành phẩm nhập vượt số lượng kế hoạch — hệ thống sẽ hỏi xác nhận khi duyệt.</p>
          )}

          {/* Chưa đủ kế hoạch: mặc định lệnh vẫn Đang sản xuất để nhập bù; tick để kết thúc luôn (bắt buộc lý do) */}
          {stillShort && (
            <div className="rounded-[8px] border border-slate-200 bg-[#f7f8f9] p-3 space-y-2">
              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={finishOrder}
                  onChange={(e) => setFinishOrder(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded border-slate-300 cursor-pointer"
                />
                <span>
                  <b>Kết thúc lệnh</b> — không sản xuất bù / không sản xuất tiếp phần còn thiếu, lệnh chuyển <b>Hoàn thành</b>
                  (SL bằng 0 thì chỉ kết thúc lệnh, không lập phiếu nhập). Không tick thì lệnh vẫn <b>Đang sản xuất</b> để duyệt nhập tiếp.
                </span>
              </label>
              {finishOrder && (
                <div>
                  <label className={labelCls}>Lý do kết thúc lệnh *</label>
                  <LimitedText as="textarea"
                    value={finishReason}
                    onChange={(e) => setFinishReason(e.target.value)}
                    maxLength={300}
                    rows={2}
                    placeholder="Ví dụ: 1 sản phẩm lỗi, không sản xuất bù"
                    className={`w-full px-2.5 py-1.5 text-[13px] border rounded-[6px] focus:outline-none ${
                      finishReason.trim() ? 'border-slate-300 focus:border-[#0070f4]' : 'border-[#fb2c36]'
                    }`}
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Kho nhận thành phẩm *</label>
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(Number(e.target.value))}
                className={inputCls}
              >
                {warehouses.map((w) => (
                  <option key={w.warehouseId} value={w.warehouseId}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Số lô thành phẩm</label>
              <input
                aria-label="Số lô thành phẩm"
                value={manualLot ?? automaticLot}
                onChange={(e) => setManualLot(e.target.value)}
                onBlur={() => { if (!manualLot?.trim()) setManualLot(null); }}
                maxLength={50}
                placeholder="Để trống để tự tạo theo mã lệnh và ngày sản xuất"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Ngày sản xuất</label>
              <BusinessTimeInput label="Ngày sản xuất" mode="date" earliest={s.createdDate} value={productionDate} onChange={(e) => setProductionDate(e.target.value)} className={inputCls} />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>Ghi chú phiếu nhập</label>
              <LimitedText as="textarea"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={400}
                rows={2}
                placeholder="Đóng gói, kiểm tra ngoại quan..."
                className="w-full px-2.5 py-1.5 text-[13px] border border-slate-300 rounded-[6px] focus:outline-none focus:border-[#0070f4]"
              />
            </div>
          </div>
        </div>
      </ProductionDialog>

      {warehouseWarning && (
        <ConfirmActionDialog
          title="Kho nhận khác kế hoạch"
          confirmText="Nhập vào kho đã chọn"
          onCancel={() => setWarehouseWarning(null)}
          onConfirm={() => {
            setWarehouseWarning(null);
            void submit(warehouseWarning.exceed, currentNote, true);
          }}
        >
          {warehouseWarning.text}
        </ConfirmActionDialog>
      )}

      {/* BR-35: nhập vượt kế hoạch → [Có] / [Không] */}
      {exceedMsg && (
        <ProductionDialog
          title="Xác nhận nhập vượt số lượng lệnh sản xuất"
          onClose={() => setExceedMsg(null)}
          widthClass="max-w-md"
          footer={
            <>
              <button type="button" onClick={() => setExceedMsg(null)} className={btnSecondary}>
                Không
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setExceedMsg(null);
                  void submit(true, currentNote);
                }}
                className={btnPrimary}
              >
                Có
              </button>
            </>
          }
        >
          <div className="flex items-start gap-3 text-xs leading-relaxed">
            <AlertTriangle size={20} className="text-amber-500 shrink-0 mt-0.5" />
            <p>{exceedMsg}</p>
          </div>
        </ProductionDialog>
      )}

      {/* BR-37: cần nhiều NVL hơn số đã xuất → bắt buộc ghi chú cho Quản lý */}
      {needReviewNote && (
        <ProductionDialog
          title="Cảnh báo định mức nguyên vật liệu"
          onClose={() => setNeedReviewNote(false)}
          widthClass="max-w-lg"
          footer={
            <>
              <button type="button" onClick={() => setNeedReviewNote(false)} className={btnSecondary}>
                Quay lại
              </button>
              <button
                type="button"
                disabled={busy || !reviewNote.trim()}
                onClick={() => {
                  setNeedReviewNote(false);
                  // Cảnh báo NVL chỉ tới sau khi đã qua (hoặc không có) bước xác nhận vượt kế hoạch
                  void submit(parsed.some((p) => p.exceeds), reviewNote.trim());
                }}
                className={btnPrimary}
              >
                Vẫn duyệt
              </button>
            </>
          }
        >
          <div className="flex items-start gap-2.5 mb-3 text-xs">
            <AlertTriangle size={16} className="text-amber-500 shrink-0 mt-0.5" />
            <span>
              Số thành phẩm thực tế cần nhiều nguyên vật liệu hơn số đã xuất theo định mức. Vui lòng nhập ghi chú để tiếp tục; phiếu nhập sinh ra
              sẽ được gắn cờ cần xem xét.
            </span>
          </div>
          <label className={labelCls}>Ghi chú *</label>
          <LimitedText as="textarea"
            value={reviewNote}
            onChange={(e) => setReviewNote(e.target.value)}
            maxLength={500}
            rows={3}
            autoFocus
            className="w-full px-2.5 py-1.5 text-[13px] border border-slate-300 rounded-[6px] focus:outline-none focus:border-[#0070f4]"
          />
        </ProductionDialog>
      )}
    </>
  );
}
