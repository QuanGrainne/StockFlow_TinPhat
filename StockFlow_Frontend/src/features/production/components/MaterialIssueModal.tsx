'use client';

// UC-46 Xuất NVL sản xuất (kèm UC-47 xuất bổ sung, UC-48 xuất thiếu khi không đủ tồn).
// Production Accountant chọn kho NVL, nhập SL thực xuất theo báo cáo kiểm đếm của thủ kho.
// - SL thực xuất ≤ tồn hiện có (BR-33, MSG28). Luỹ kế vượt nhu cầu phải có lý do (BR-34, MSG40).
// - Xuất thiếu: phần còn thiếu giữ lại cho lần sau (MSG39).

import LimitedText from '@/components/LimitedText';
import React, { useEffect, useMemo, useState } from 'react';
import { message } from 'antd';
import { AlertTriangle, RefreshCcw } from 'lucide-react';
import { useActiveWarehouse } from '@/lib/warehouse/useActiveWarehouse';
import { ProductCodeLink } from '@/components/links/EntityLinks';
import { productionService } from '../services/productionService';
import type { MaterialIssue, ProductionMaterial, ProductionOrderDetail } from '../types';
import { calcRequired, errorText, fmtQty, guardQtyInput, parseQty, validQtyText, producibleFromIssued } from '../utils/productionFormat';
import { ProductionDialog, btnPrimary, btnSecondary, inputCls, labelCls } from './ProductionDialog';
import ConfirmActionDialog from '@/components/feedback/ConfirmActionDialog';

interface MaterialIssueModalProps {
  productionOrderId: number;
  /** Mở sẵn chế độ xuất bổ sung (A46.1) */
  supplementary?: boolean;
  onClose: () => void;
  onDone: (issue: MaterialIssue) => void;
}

interface OrderItemLite {
  productionOrderItemId: number;
  productId: number;
  productCode: string;
  productName: string;
  unitName: string;
  plannedQuantity: number;
}

/**
 * Một dòng NVL trên phiếu xuất. Lệnh nhiều thành phẩm dùng chung một NVL (vd Kẽm 0.24 cho 2 thành phẩm)
 * thì gộp thành 1 dòng: nhu cầu / đã xuất / còn thiếu cộng dồn, tồn kho hiện 1 lần, nhập 1 ô SL thực xuất.
 */
interface MaterialGroup {
  materialId: number;
  materialCode: string;
  materialName: string;
  unitName: string;
  /** Các dòng định mức (mỗi thành phẩm 1 dòng) của NVL này, theo thứ tự trong lệnh */
  requirements: ProductionMaterial[];
  finishedCodes: string[];
  requiredQty: number;
  issuedQty: number;
  shortageQty: number;
  availableQty: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const floor2 = (n: number) => Math.floor(n * 100 + 1e-9) / 100;
const addQty = (a: number, b: number) => Math.round((a + b) * 10000) / 10000;

/** Thành phẩm của lệnh; lệnh cũ 1 thành phẩm (không có items) thì lấy từ summary */
function orderItemsOf(detail: ProductionOrderDetail): OrderItemLite[] {
  const s = detail.summary;
  return s.items && s.items.length > 0
    ? s.items
    : [
        {
          productionOrderItemId: 0,
          productId: s.productId,
          productCode: s.productCode,
          productName: s.productName,
          unitName: s.unitName,
          plannedQuantity: s.plannedQuantity,
        },
      ];
}

/** Gộp dòng định mức theo NVL, giữ thứ tự xuất hiện đầu tiên */
function groupMaterials(detail: ProductionOrderDetail): MaterialGroup[] {
  const groups = new Map<number, MaterialGroup>();
  for (const m of detail.materials) {
    const fpCode = m.finishedProductCode ?? detail.summary.productCode;
    const g = groups.get(m.materialId);
    if (!g) {
      groups.set(m.materialId, {
        materialId: m.materialId,
        materialCode: m.materialCode,
        materialName: m.materialName,
        unitName: m.unitName,
        requirements: [m],
        finishedCodes: [fpCode],
        requiredQty: m.requiredQty,
        issuedQty: m.issuedQty,
        shortageQty: m.shortageQty,
        // Cùng NVL, cùng kho xuất → cùng một số tồn
        availableQty: m.availableQty,
      });
      continue;
    }
    g.requirements.push(m);
    if (!g.finishedCodes.includes(fpCode)) g.finishedCodes.push(fpCode);
    g.requiredQty = addQty(g.requiredQty, m.requiredQty);
    g.issuedQty = addQty(g.issuedQty, m.issuedQty);
    g.shortageQty = addQty(g.shortageQty, m.shortageQty);
  }
  return [...groups.values()];
}

const finishedIdOf = (m: ProductionMaterial, detail: ProductionOrderDetail) => m.finishedProductId ?? detail.summary.productId;

/**
 * Nhu cầu đợt này của từng dòng định mức: thành phẩm không chọn = 0;
 * SL sản xuất đợt này = SL theo lệnh thì lấy phần còn thiếu, khác thì SL đợt × định mức × (1 + hao hụt).
 */
function batchNeeds(
  detail: ProductionOrderDetail,
  selected: Record<number, boolean>,
  batchQtys: Record<number, string>
): Record<number, number> {
  const items = orderItemsOf(detail);
  const needs: Record<number, number> = {};
  for (const m of detail.materials) {
    const fpId = finishedIdOf(m, detail);
    if (!(selected[fpId] ?? true)) {
      needs[m.requirementId] = 0;
      continue;
    }
    const batchNum = parseQty(batchQtys[fpId] ?? '');
    if (!validQtyText(batchQtys[fpId] ?? '') || !(batchNum > 0)) {
      needs[m.requirementId] = 0;
      continue;
    }
    const plannedNum = items.find((oi) => oi.productId === fpId)?.plannedQuantity ?? detail.summary.plannedQuantity;
    let need = m.shortageQty;
    if (plannedNum > 0 && Math.abs(batchNum - plannedNum) >= 0.0001) {
      need = calcRequired(batchNum, m.normPerUnitText ?? String(m.normPerUnit), m.wastageRate);
    }
    needs[m.requirementId] = Math.max(0, need);
  }
  return needs;
}

/** Gợi ý SL thực xuất mỗi NVL = tổng nhu cầu đợt này của các thành phẩm, không vượt tồn */
function suggestedInputs(groups: MaterialGroup[], needs: Record<number, number>): Record<number, string> {
  return Object.fromEntries(
    groups.map((g) => {
      const need = g.requirements.reduce((s, r) => addQty(s, needs[r.requirementId] ?? 0), 0);
      // NVL xuất lẻ được (tối đa 2 chữ số thập phân): gợi ý đúng nhu cầu (VD 0,2), không làm tròn lên số nguyên
      const suggest = Math.max(0, Math.min(Math.ceil(need * 100 - 1e-9) / 100, floor2(g.availableQty ?? 0)));
      return [g.materialId, suggest > 0 ? String(round2(suggest)) : ''];
    })
  );
}

/**
 * Chia SL thực xuất của 1 NVL cho các dòng định mức (thành phẩm) đang chọn, vì backend ghi theo từng dòng:
 * 1) lấp nhu cầu đợt này của từng dòng theo thứ tự; 2) phần dư lấp tiếp phần còn thiếu của từng dòng;
 * 3) còn dư nữa (xuất vượt nhu cầu / xuất bổ sung) thì chia theo tỷ lệ nhu cầu định mức, dòng cuối nhận phần lẻ.
 */
function allocateToRequirements(qty: number, reqs: ProductionMaterial[], needs: Record<number, number>): Record<number, number> {
  const out: Record<number, number> = Object.fromEntries(reqs.map((r) => [r.requirementId, 0]));
  if (reqs.length === 0 || !(qty > 0)) return out;
  let left = round2(qty);
  const fill = (cap: (r: ProductionMaterial) => number) => {
    for (const r of reqs) {
      if (left <= 0) return;
      const take = round2(Math.min(left, Math.max(0, cap(r))));
      out[r.requirementId] = round2(out[r.requirementId] + take);
      left = round2(left - take);
    }
  };
  fill((r) => needs[r.requirementId] ?? 0);
  fill((r) => r.shortageQty - out[r.requirementId]);
  if (left > 0) {
    const totalRequired = reqs.reduce((s, r) => s + Math.max(0, r.requiredQty), 0);
    let given = 0;
    reqs.forEach((r, i) => {
      const share =
        i === reqs.length - 1
          ? round2(left - given)
          : totalRequired > 0
            ? floor2((left * Math.max(0, r.requiredQty)) / totalRequired)
            : 0;
      out[r.requirementId] = round2(out[r.requirementId] + share);
      given = round2(given + share);
    });
  }
  return out;
}

export function MaterialIssueModal({ productionOrderId, supplementary = false, onClose, onDone }: MaterialIssueModalProps) {
  const { activeWarehouse, warehouses } = useActiveWarehouse();
  const [warehouseId, setWarehouseId] = useState<number>(activeWarehouse.warehouseId);
  const [isSupplementary, setIsSupplementary] = useState(supplementary);
  const [reason, setReason] = useState('');
  /** SL thực xuất đang nhập, theo NVL (materialId) — mỗi NVL 1 ô dù dùng cho nhiều thành phẩm */
  const [inputs, setInputs] = useState<Record<number, string>>({});
  const [selectedProducts, setSelectedProducts] = useState<Record<number, boolean>>({});
  const [batchQtys, setBatchQtys] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  // Hỏi xác nhận trước khi xuất NVL (trừ tồn kho)
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string; detail: ProductionOrderDetail | null; error?: string }>({ key: '', detail: null });

  const requestKey = `${productionOrderId}:${warehouseId}`;
  const loading = loaded.key !== requestKey;
  const detail = loaded.detail;

  const orderItems = useMemo(() => (detail ? orderItemsOf(detail) : []), [detail]);
  const groups = useMemo(() => (detail ? groupMaterials(detail) : []), [detail]);
  /** Nhu cầu đợt này của từng dòng định mức (theo thành phẩm đang chọn và SL sản xuất đợt này) */
  const needs = useMemo(
    () => (detail && !isSupplementary ? batchNeeds(detail, selectedProducts, batchQtys) : {}),
    [detail, isSupplementary, selectedProducts, batchQtys]
  );

  useEffect(() => {
    let stale = false;
    productionService
      .getOrder(productionOrderId, warehouseId)
      .then((d) => {
        if (stale) return;
        // Lệnh lập từ kế hoạch có Kho xuất NVL: chuyển sang đúng kho đó rồi tải lại tồn (không cho chọn kho khác)
        const planWarehouseId = d.summary.planWarehouseId;
        if (planWarehouseId && planWarehouseId !== warehouseId) {
          setWarehouseId(planWarehouseId);
          return;
        }
        setLoaded({ key: requestKey, detail: d });
        const itemsList = orderItemsOf(d);
        const initSelected = Object.fromEntries(itemsList.map((it) => [it.productId, true]));
        const initBatch = Object.fromEntries(itemsList.map((it) => [it.productId, String(it.plannedQuantity)]));
        setSelectedProducts(initSelected);
        setBatchQtys(initBatch);
        // Gợi ý SL thực xuất mỗi NVL = tổng phần còn thiếu của các thành phẩm, không vượt tồn (xuất chính); xuất bổ sung để trống
        const dGroups = groupMaterials(d);
        setInputs(
          supplementary
            ? Object.fromEntries(dGroups.map((g) => [g.materialId, '']))
            : suggestedInputs(dGroups, batchNeeds(d, initSelected, initBatch))
        );
      })
      .catch((err: unknown) => {
        if (!stale) setLoaded({ key: requestKey, detail: null, error: errorText(err, 'Không tải được lệnh sản xuất') });
      });
    return () => {
      stale = true;
    };
  }, [productionOrderId, warehouseId, requestKey, supplementary]);

  function applyProductBatchSelection(nextSelected: Record<number, boolean>, nextBatchQtys: Record<number, string>) {
    if (!detail) return;
    if (isSupplementary) {
      // Xuất bổ sung: giữ SL đang nhập; NVL không còn thành phẩm nào được chọn thì xoá
      setInputs(
        Object.fromEntries(
          groups.map((g) => {
            const anyChecked = g.requirements.some((r) => nextSelected[finishedIdOf(r, detail)] ?? true);
            return [g.materialId, anyChecked ? inputs[g.materialId] ?? '' : ''];
          })
        )
      );
      return;
    }
    setInputs(suggestedInputs(groups, batchNeeds(detail, nextSelected, nextBatchQtys)));
  }

  function toggleProductSelection(productId: number, checked: boolean) {
    const nextSelected = { ...selectedProducts, [productId]: checked };
    setSelectedProducts(nextSelected);
    applyProductBatchSelection(nextSelected, batchQtys);
  }

  function changeBatchQty(productId: number, value: string) {
    const nextBatch = { ...batchQtys, [productId]: value };
    setBatchQtys(nextBatch);
    applyProductBatchSelection(selectedProducts, nextBatch);
  }

  const rows = useMemo(
    () =>
      groups.map((g) => {
        const raw = inputs[g.materialId] ?? '';
        const parsedQty = raw.trim() === '' ? 0 : parseQty(raw);
        const qty = Number.isNaN(parsedQty) ? 0 : parsedQty;
        const available = Math.max(0, g.availableQty ?? 0);
        // Chỉ chia SL cho thành phẩm đang chọn
        const activeReqs = detail ? g.requirements.filter((r) => selectedProducts[finishedIdOf(r, detail)] ?? true) : [];
        const noProduct = activeReqs.length === 0;
        // BR-33: tổng SL thực xuất của NVL ≤ tồn hiện có
        const invalid = (raw !== '' && !validQtyText(raw, 'material')) || parsedQty < 0 || parsedQty > available || (noProduct && parsedQty > 0);
        const allocation = invalid ? {} : allocateToRequirements(qty, activeReqs, needs);
        // BR-34: luỹ kế của một dòng định mức vượt nhu cầu
        const exceeds = !invalid && activeReqs.some((r) => r.issuedQty + (allocation[r.requirementId] ?? 0) > r.requiredQty + 1e-9);
        const activeShortage = activeReqs.reduce((s, r) => addQty(s, r.shortageQty), 0);
        return { g, qty, available, invalid, exceeds, noProduct, allocation, activeShortage };
      }),
    [groups, inputs, detail, selectedProducts, needs]
  );

  // Xem trước số thành phẩm làm được: theo NVL đã xuất, và sau khi xuất thêm SL thực xuất đang nhập (đã chia theo thành phẩm)
  const extraIssued = useMemo(() => {
    const extra: Record<number, number> = {};
    for (const r of rows) {
      if (r.invalid) continue;
      for (const [reqId, q] of Object.entries(r.allocation)) if (q > 0) extra[Number(reqId)] = q;
    }
    return extra;
  }, [rows]);
  const producibleOf = (oi: { productionOrderItemId: number; plannedQuantity: number }, withExtra: boolean): number | null =>
    detail ? producibleFromIssued(detail.materials, oi.plannedQuantity, oi.productionOrderItemId || null, withExtra ? extraIssued : undefined, orderItems.length > 1) : null;

  // Kho cố định theo kế hoạch; người xuất không có quyền kho đó thì không xuất được (backend cũng chặn)
  const planWarehouseId = detail?.summary.planWarehouseId ?? null;
  const planWarehouseName = detail?.summary.planWarehouseName ?? '';
  const noPlanWarehouseAccess = !!planWarehouseId && !warehouses.some((w) => w.warehouseId === planWarehouseId);

  const invalidBatch = (id: number) =>
    !isSupplementary && (selectedProducts[id] ?? true) &&
    (!validQtyText(batchQtys[id] ?? '') || !(parseQty(batchQtys[id]) > 0));
  const badBatch = orderItems.find((item) => invalidBatch(item.productId));
  const anyInvalid = rows.some((r) => r.invalid);
  const anyExceeds = rows.some((r) => r.exceeds && r.qty > 0);
  const totalQty = rows.reduce((s, r) => addQty(s, r.invalid ? 0 : r.qty), 0);
  const reasonMissing = anyExceeds && !reason.trim();

  /** confirmed = đã bấm Đồng ý ở hộp xác nhận */
  async function submit(confirmed = false) {
    if (!detail) return;
    if (badBatch) {
      message.error('SL sản xuất đợt này của ' + badBatch.productCode + ' phải lớn hơn 0, tối đa 1.000.000.000.000 và là số nguyên.');
      return;
    }
    if (anyInvalid) {
      message.error('SL thực xuất từ 0 đến 1.000.000.000.000, tối đa 2 chữ số thập phân và không vượt tồn kho.');
      return;
    }
    if (totalQty <= 0) {
      message.error('Vui lòng nhập số lượng thực xuất cho ít nhất một nguyên vật liệu.');
      return;
    }
    if (reasonMissing) {
      message.error('Số lượng xuất luỹ kế vượt nhu cầu theo định mức. Vui lòng nhập lý do.');
      return;
    }
    if (!confirmed) {
      setConfirmOpen(true);
      return;
    }
    setBusy(true);
    try {
      const issue = await productionService.createMaterialIssue({
        productionOrderId,
        warehouseId,
        isSupplementary,
        reason: reason.trim() || null,
        // Backend ghi theo từng dòng định mức: gửi phần SL đã chia cho từng thành phẩm
        items: rows.flatMap((r) =>
          Object.entries(r.allocation)
            .filter(([, q]) => q > 0)
            .map(([reqId, q]) => ({ requirementId: Number(reqId), quantity: round2(q) }))
        ),
      });
      message.success(`Đã ghi nhận phiếu xuất NVL ${issue.issueCode} cho lệnh ${detail.summary.code}.`);
      // MSG39: còn NVL chưa xuất đủ
      if (rows.some((r) => r.activeShortage - r.qty > 0.004)) {
        message.warning('Tồn kho chưa đủ / chưa xuất đủ. Phần NVL còn thiếu đã được ghi nhận cho lệnh sản xuất.');
      }
      onDone(issue);
    } catch (err) {
      message.error(errorText(err, 'Không ghi nhận được phiếu xuất NVL'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    {confirmOpen && detail && (
      <ConfirmActionDialog
        title={`Xuất NVL cho lệnh ${detail.summary.code}`}
        confirmText="Xuất kho"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          void submit(true);
        }}
      >
        Bạn có chắc chắn muốn xuất nguyên vật liệu?
      </ConfirmActionDialog>
    )}
    <ProductionDialog
      title={
        <span>
          Xuất NVL sản xuất{detail ? <span className="font-mono text-[#0070f4]"> · {detail.summary.code}</span> : null}
        </span>
      }
      onClose={onClose}
      widthClass="max-w-5xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={btnSecondary}>
            Bỏ qua
          </button>
          <button type="button" disabled={busy || loading || !detail || noPlanWarehouseAccess} onClick={() => void submit()} className={btnPrimary}>
            {busy ? 'Đang xử lý...' : 'Xác nhận xuất kho'}
          </button>
        </>
      }
    >
      {detail && (
        <div className="mb-4 border border-slate-200 rounded-[8px] overflow-hidden bg-slate-50/50">
          <div className="px-3 py-1.5 bg-[#f7f8f9] border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-[#15171a]">Lựa chọn thành phẩm muốn xuất kho</span>
            <span className="text-[11px] text-[#677484]">
              Nhập &quot;SL sản xuất đợt này&quot; để hệ thống tự tính lượng NVL cần xuất theo đợt
            </span>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead className="text-[#677484] border-b border-slate-200 bg-white">
              <tr>
                <th className="py-1.5 px-3 w-10 text-center">Chọn</th>
                <th className="py-1.5 px-3 w-32">Mã thành phẩm</th>
                <th className="py-1.5 px-3">Tên thành phẩm</th>
                <th className="py-1.5 px-3 w-16 text-center">ĐVT</th>
                <th className="py-1.5 px-3 w-28 text-right">SL theo lệnh</th>
                <th className="py-1.5 px-3 w-28 text-right" title="Số thành phẩm làm được từ NVL đã xuất trước đợt này">
                  Đủ SX hiện tại
                </th>
                <th className="py-1.5 px-3 w-32 text-right" title="Số thành phẩm làm được sau khi xuất thêm SL thực xuất bên dưới">
                  Đủ SX sau đợt này
                </th>
                <th className="py-1.5 px-3 w-36 text-right">SL sản xuất đợt này</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {orderItems.map((oi) => {
                const checked = selectedProducts[oi.productId] ?? true;
                return (
                  <tr key={oi.productId} className={checked ? '' : 'opacity-50'}>
                    <td className="py-1.5 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => toggleProductSelection(oi.productId, e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-slate-300 cursor-pointer"
                      />
                    </td>
                    <td className="py-1.5 px-3 font-mono font-semibold text-[#0070f4]">{oi.productCode}</td>
                    <td className="py-1.5 px-3 font-medium">{oi.productName}</td>
                    <td className="py-1.5 px-3 text-center text-slate-500">{oi.unitName}</td>
                    <td className="py-1.5 px-3 text-right">{fmtQty(oi.plannedQuantity)}</td>
                    <td className="py-1.5 px-3 text-right text-[#677484]">{fmtQty(producibleOf(oi, false) ?? 0)}</td>
                    <td className="py-1.5 px-3 text-right font-semibold text-[#16a34a]">
                      {fmtQty(producibleOf(oi, true) ?? 0)}
                    </td>
                    <td className="py-1 px-3">
                      <input
                        inputMode="numeric"
                        disabled={!checked || isSupplementary}
                        aria-invalid={invalidBatch(oi.productId)}
                        value={batchQtys[oi.productId] ?? ''}
                        onChange={(e) => guardQtyInput(e.currentTarget, batchQtys[oi.productId] ?? '', (v) => changeBatchQty(oi.productId, v))}
                        className="w-full h-6 px-2 text-right text-xs border border-slate-300 aria-invalid:border-red-500 rounded-[6px] focus:outline-none focus:border-[#0070f4] disabled:bg-slate-50"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-4 mb-3">
        <div className="w-64">
          <label className={labelCls}>Kho xuất NVL</label>
          {planWarehouseId ? (
            // Lệnh lập từ kế hoạch: xuất đúng kho xuất NVL của kế hoạch, không chọn kho khác
            <div
              className={`${inputCls} flex items-center bg-slate-50 text-[#15171a] cursor-not-allowed`}
              title={`Theo kho xuất NVL của kế hoạch ${detail?.summary.productionPlanCode ?? ''}`}
            >
              {planWarehouseName}
            </div>
          ) : (
            <select value={warehouseId} onChange={(e) => setWarehouseId(Number(e.target.value))} className={inputCls}>
              {warehouses.map((w) => (
                <option key={w.warehouseId} value={w.warehouseId}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <label className="flex items-center gap-2 text-xs h-8 cursor-pointer">
          <input
            type="checkbox"
            checked={isSupplementary}
            onChange={(e) => setIsSupplementary(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 cursor-pointer"
          />
          <span>Xuất bổ sung (hao hụt, hỏng NVL trong sản xuất)</span>
        </label>
      </div>
      {planWarehouseId && (
        <p className={`-mt-1 mb-3 text-[11px] ${noPlanWarehouseAccess ? 'text-[#fb2c36]' : 'text-[#677484]'}`}>
          {noPlanWarehouseAccess
            ? `Lệnh lập từ kế hoạch ${detail?.summary.productionPlanCode ?? ''} xuất nguyên vật liệu tại ${planWarehouseName}. Bạn không được phân quyền kho này nên không xuất được.`
            : `Theo kho xuất NVL của kế hoạch ${detail?.summary.productionPlanCode ?? ''}.`}
        </p>
      )}

      <div className="border border-slate-200 rounded-[8px] overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs min-w-[880px]">
          <thead className="bg-[#f7f8f9] border-b border-slate-200 font-semibold text-[#677484]">
            <tr>
              <th className="py-2 px-3 w-10 text-center">STT</th>
              <th className="py-2 px-3 w-32">Mã NVL</th>
              <th className="py-2 px-3">Tên NVL</th>
              {orderItems.length > 1 && <th className="py-2 px-3 w-28">Thành phẩm</th>}
              <th className="py-2 px-3 w-14 text-center">ĐVT</th>
              <th className="py-2 px-3 w-24 text-right">Nhu cầu</th>
              <th className="py-2 px-3 w-24 text-right">Đã xuất</th>
              <th className="py-2 px-3 w-24 text-right">Còn thiếu</th>
              <th className="py-2 px-3 w-24 text-right">Tồn kho</th>
              <th className="py-2 px-3 w-32 text-right">SL thực xuất</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={orderItems.length > 1 ? 10 : 9} className="py-10 text-center text-slate-400">
                  <RefreshCcw size={16} className="animate-spin mx-auto mb-2 text-[#0070f4]" />
                  Đang tải nhu cầu NVL...
                </td>
              </tr>
            ) : !detail ? (
              <tr>
                <td colSpan={orderItems.length > 1 ? 10 : 9} className="py-8 text-center text-[#fb2c36]">
                  {loaded.error}
                </td>
              </tr>
            ) : (
              rows.map(({ g, available, invalid, exceeds, noProduct }, i) => (
                <tr key={g.materialId} className={noProduct ? 'opacity-45 bg-slate-50' : ''}>
                  <td className="py-2 px-3 text-center text-slate-400">{i + 1}</td>
                  <td className="py-2 px-3 font-mono font-semibold">
                    <ProductCodeLink code={g.materialCode} productId={g.materialId} />
                  </td>
                  <td className="py-2 px-3 font-medium">{g.materialName}</td>
                  {orderItems.length > 1 && (
                    // NVL dùng chung cho nhiều thành phẩm: liệt kê các thành phẩm, số liệu đã cộng dồn
                    <td
                      className="py-2 px-3 font-mono text-[11px] text-[#0070f4]"
                      title={g.finishedCodes.length > 1 ? 'Dùng chung cho các thành phẩm này; nhu cầu, đã xuất, còn thiếu đã cộng dồn' : undefined}
                    >
                      {g.finishedCodes.map((code) => (
                        <div key={code}>{code}</div>
                      ))}
                    </td>
                  )}
                  <td className="py-2 px-3 text-center text-slate-500">{g.unitName}</td>
                  <td className="py-2 px-3 text-right">{fmtQty(g.requiredQty)}</td>
                  <td className="py-2 px-3 text-right">{fmtQty(g.issuedQty)}</td>
                  <td className={`py-2 px-3 text-right font-semibold ${g.shortageQty > 0 ? 'text-[#d97706]' : 'text-[#16a34a]'}`}>
                    {fmtQty(g.shortageQty)}
                  </td>
                  <td className={`py-2 px-3 text-right ${available <= 0 ? 'text-[#fb2c36]' : ''}`}>{fmtQty(g.availableQty)}</td>
                  <td className="py-1.5 px-3">
                    <input
                      inputMode="decimal"
                      disabled={noProduct}
                      value={inputs[g.materialId] ?? ''}
                      onChange={(e) =>
                        guardQtyInput(e.currentTarget, inputs[g.materialId] ?? '', (v) =>
                          setInputs((prev) => ({ ...prev, [g.materialId]: v })),
                          'material'
                        )
                      }
                      placeholder="0"
                      className={`w-full h-7 px-2 text-right text-xs border rounded-[6px] focus:outline-none disabled:bg-slate-50 ${
                        invalid ? 'border-[#fb2c36] bg-[#fef2f2]' : exceeds ? 'border-amber-400' : 'border-slate-300 focus:border-[#0070f4]'
                      }`}
                      title={invalid ? 'Không được âm và không vượt tồn kho' : exceeds ? 'Luỹ kế vượt nhu cầu' : undefined}
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {badBatch && (
        <p className="mt-2 text-xs text-[#fb2c36]">SL sản xuất đợt này của {badBatch.productCode} phải lớn hơn 0 và là số nguyên.</p>
      )}
      {anyInvalid && (
        <p className="mt-2 text-xs text-[#fb2c36]">SL thực xuất từ 0 đến 1.000.000.000.000, tối đa 2 chữ số thập phân và không vượt tồn kho.</p>
      )}

      <div className="mt-3">
        <label className={labelCls}>
          Lý do {anyExceeds ? <span className="text-[#fb2c36]">* (bắt buộc vì xuất vượt nhu cầu)</span> : '(nếu có)'}
        </label>
        <LimitedText as="textarea"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          rows={2}
          placeholder={isSupplementary ? 'VD: hao hụt khi chạy máy, rách màng, NVL ẩm...' : 'Ghi chú cho phiếu xuất'}
          className={`w-full px-2.5 py-1.5 text-[13px] border rounded-[6px] focus:outline-none ${
            reasonMissing ? 'border-[#fb2c36]' : 'border-slate-300 focus:border-[#0070f4]'
          }`}
        />
        {reasonMissing && (
          <p className="mt-1 text-xs text-[#fb2c36] flex items-center gap-1">
            <AlertTriangle size={12} /> Vui lòng nhập lý do.
          </p>
        )}
      </div>

      <div className="mt-3 text-xs text-[#677484] flex justify-between">
        <span>SL thực xuất lấy theo báo cáo kiểm đếm của thủ kho. Dòng để trống hoặc 0 sẽ không xuất.</span>
        <span>
          Tổng SL xuất: <b className="text-[#15171a]">{fmtQty(totalQty)}</b>
        </span>
      </div>
    </ProductionDialog>
    </>
  );
}
