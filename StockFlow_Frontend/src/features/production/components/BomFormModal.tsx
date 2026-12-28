'use client';

// Thêm / sửa định mức sản phẩm (BOM; màn 3.2.2.7–3.2.2.8, UC-57 A51.6): chọn thành phẩm, phiên bản, ghi chú kỹ thuật,
// các dòng NVL với định mức cho 1 đơn vị thành phẩm (đơn vị cơ sở của NVL) và tỷ lệ hao hụt %.

import MasterCodeInput from '@/components/MasterCodeInput';
import { masterCodeError } from '@/utils/masterCode';
import LimitedText from '@/components/LimitedText';
import React, { useMemo, useState } from 'react';
import { message } from 'antd';
import { Trash2 } from 'lucide-react';
import { productionService } from '../services/productionService';
import type { BomDetail, ProductionProductLookup } from '../types';
import { errorText, fmtNorm, parseQty } from '../utils/productionFormat';
import { decimalTextExceeds } from '@/lib/utils/decimalInput';
import { MAX_QUANTITY_DIGITS } from '@/lib/utils/money';
import { ProductionDialog, btnPrimary, btnSecondary, inputCls, labelCls } from './ProductionDialog';
import { ProductSearchInput } from './ProductSearchInput';
import { AddFromCategoryPopover } from '@/features/purchases';
import type { BackendProduct } from '@/features/products/services/productService';

interface BomFormModalProps {
  /** Sửa BOM / tạo phiên bản mới từ BOM có sẵn; null = tạo mới */
  source: BomDetail | null;
  /** true: tạo phiên bản mới từ source (không sửa source) */
  asNewVersion: boolean;
  onClose: () => void;
  onDone: (detail: BomDetail) => void;
}

interface Line {
  materialId: number;
  materialCode: string;
  materialName: string;
  unitName: string;
  quantity: string;
  wastageRate: string;
}

type NumericField = 'quantity' | 'wastageRate';
const versionPattern = /^[1-9][0-9]*(?:\.[0-9]+)?$/;
const versionTypingPattern = /^[1-9][0-9]*(?:\.[0-9]*)?$/;
const versionHint = 'Phiên bản có dạng 1 hoặc 1.0, tối đa 20 ký tự và không bắt đầu bằng 0.';
const validVersion = (value: string) => value.length <= 20 && versionPattern.test(value);
const limits = {
  quantity: { max: MAX_QUANTITY_DIGITS, digits: 4, hint: 'Định mức từ 0,0001 đến 1.000.000.000.000,0000, tối đa 4 chữ số thập phân.' },
  wastageRate: { max: '100', digits: 2, hint: 'Hao hụt từ 0 đến 100%, tối đa 2 chữ số thập phân.' },
} as const;

function allowedInput(value: string, field: NumericField) {
  return /^\d*(?:[.,]\d*)?$/.test(value) && !/\s/.test(value)
    && (value.split(/[.,]/)[1]?.length ?? 0) <= limits[field].digits
    && !decimalTextExceeds(value, limits[field].max);
}

// Không chuyển qua Number khi định dạng hoặc lưu vì có thể mất chữ số cuối gần 10^12.
function fixedQuantity(value: string) {
  const [integer, fraction = ''] = value.split(',');
  return (integer.replace(/^0+(?=\d)/, '') || '0') + '.' + fraction.padEnd(4, '0');
}

export function BomFormModal({ source, asNewVersion, onClose, onDone }: BomFormModalProps) {
  const isEdit = !!source && !asNewVersion;
  const [product, setProduct] = useState<{ productId: number; productCode: string; productName: string } | null>(() =>
    source ? { productId: source.summary.productId, productCode: source.summary.productCode, productName: source.summary.productName } : null
  );
  const [bomCode, setBomCode] = useState(isEdit ? source!.summary.bomCode : '');
  const originalVersion = isEdit ? source!.summary.version : '';
  const needsNewVersion = !!originalVersion && !validVersion(originalVersion);
  const [version, setVersion] = useState(needsNewVersion ? '' : originalVersion);
  const [description, setDescription] = useState(source?.summary.description ?? '');
  const [activate, setActivate] = useState(!isEdit);
  const [lines, setLines] = useState<Line[]>(() =>
    (source?.items ?? []).map((i) => ({
      materialId: i.materialId,
      materialCode: i.materialCode,
      materialName: i.materialName,
      unitName: i.unitName,
      quantity: (i.quantityText ?? String(i.quantity)).replace('.', ','),
      wastageRate: String(i.wastageRate).replace('.', ','),
    }))
  );
  const [busy, setBusy] = useState(false);

  const checked = useMemo(
    () =>
      lines.map((l) => {
        const q = parseQty(l.quantity);
        const w = l.wastageRate.trim() === '' ? 0 : parseQty(l.wastageRate);
        const qtyOk = q > 0 && allowedInput(l.quantity, 'quantity');
        const rateOk = w >= 0 && allowedInput(l.wastageRate, 'wastageRate');
        return { l, q, w, qtyOk, rateOk, total: qtyOk && rateOk ? q * (1 + w / 100) : null };
      }),
    [lines]
  );

  function changeNumber(line: Line, field: NumericField, value: string) {
    if (field === 'quantity' && /^\d{1,3}(?:\.\d{3})+,\d{1,4}$/.test(value)) {
      value = value.replace(/\./g, '');
    }
    if (!allowedInput(value, field)) {
      message.warning({ key: 'bom-number', content: limits[field].hint });
      return;
    }
    const normalized = value.replace('.', ',');
    setLines((prev) => prev.map((x) => x.materialId === line.materialId ? { ...x, [field]: normalized } : x));
  }

  function addMaterial(p: ProductionProductLookup) {
    if (product && p.productId === product.productId) {
      message.warning('Thành phẩm không được là nguyên vật liệu trong định mức của chính nó.');
      return;
    }
    setLines((prev) => [
      ...prev,
      { materialId: p.productId, materialCode: p.productCode, materialName: p.productName, unitName: p.unitName, quantity: '', wastageRate: '0' },
    ]);
  }

  // Thêm cả nhóm hàng: bỏ thành phẩm đang chọn và nguyên vật liệu đã có trong bảng
  function addCategoryMaterials(products: BackendProduct[], categoryNames: string[]) {
    const existing = new Set(lines.map((l) => l.materialId));
    const added = products.filter((p) => p.productId !== product?.productId && !existing.has(p.productId));
    const groups = categoryNames.join(', ');
    if (added.length === 0) {
      message.info(`Nhóm ${groups} không có nguyên vật liệu mới để thêm.`);
      return;
    }
    setLines((prev) => [
      ...prev,
      ...added.map((p) => ({ materialId: p.productId, materialCode: p.code, materialName: p.name, unitName: p.uom, quantity: '', wastageRate: '0' })),
    ]);
    const skipped = products.length - added.length;
    message.success(`Đã thêm ${added.length} nguyên vật liệu từ nhóm ${groups}` + (skipped > 0 ? ` (bỏ qua ${skipped} hàng đã có hoặc là thành phẩm đang chọn).` : '.'));
  }

  async function submit() {
    if ((version && !validVersion(version)) || (needsNewVersion && !version)) {
      message.error(versionHint);
      return;
    }
    const codeError = masterCodeError(bomCode, 'bom', isEdit ? source?.summary.bomCode : undefined);
    if (codeError) return message.error(codeError);
    if (!product) {
      message.error('Vui lòng chọn thành phẩm.');
      return;
    }
    if (lines.length === 0) {
      message.error('Định mức phải có ít nhất một nguyên vật liệu.');
      return;
    }
    const bad = checked.find((c) => !c.qtyOk || !c.rateOk);
    if (bad) {
      message.error(`${bad.l.materialCode}: ${bad.qtyOk ? limits.wastageRate.hint : limits.quantity.hint}`);
      return;
    }
    const payload = {
      productId: product.productId,
      bomCode: bomCode.trim() || null,
      version: version.trim() || null,
      description: description.trim() || null,
      items: checked.map((c) => ({ materialId: c.l.materialId, quantity: fixedQuantity(c.l.quantity), wastageRate: c.w })),
      activate,
    };
    setBusy(true);
    try {
      const saved = isEdit ? await productionService.updateBom(source!.summary.bomId, payload) : await productionService.createBom(payload);
      message.success(`Đã lưu định mức ${saved.summary.bomCode}${saved.summary.isActive ? ' (đang áp dụng)' : ''}.`);
      onDone(saved);
    } catch (err) {
      message.error(errorText(err, 'Không lưu được định mức'));
    } finally {
      setBusy(false);
    }
  }

  const cellInput = (bad: boolean) =>
    `w-full h-7 px-2 text-right text-xs border rounded-[6px] focus:outline-none ${
      bad ? 'border-[#fb2c36] bg-[#fef2f2]' : 'border-slate-300 focus:border-[#0070f4]'
    }`;

  return (
    <ProductionDialog
      title={isEdit ? `Sửa định mức ${source!.summary.bomCode}` : asNewVersion ? 'Tạo phiên bản định mức mới' : 'Thêm định mức'}
      onClose={onClose}
      widthClass="max-w-4xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={btnSecondary}>
            Bỏ qua
          </button>
          <button type="button" disabled={busy} onClick={submit} className={btnPrimary}>
            {busy ? 'Đang lưu...' : 'Lưu định mức'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
        <div className="md:col-span-3">
          <label className={labelCls}>Thành phẩm *</label>
          {product ? (
            <div className="flex items-center gap-2 h-8 px-2.5 border border-slate-300 rounded-[6px] bg-slate-50">
              <span className="font-mono font-semibold text-[#0070f4]">{product.productCode}</span>
              <span className="truncate">{product.productName}</span>
              {!isEdit && (
                <button type="button" onClick={() => setProduct(null)} className="ml-auto text-xs text-[#677484] hover:text-[#fb2c36] cursor-pointer">
                  Đổi
                </button>
              )}
            </div>
          ) : (
            <ProductSearchInput
              placeholder="Tìm thành phẩm theo mã hoặc tên"
              // Thành phẩm + bán thành phẩm; hàng chưa gán loại cũng tính là thành phẩm (giống danh mục hàng hóa)
              productTypes={['FINISHED', 'SEMI_FINISHED']}
              variant="catalog"
              onSelect={(p) => setProduct({ productId: p.productId, productCode: p.productCode, productName: p.productName })}
              excludeIds={lines.map((l) => l.materialId)}
            />
          )}
        </div>
        <div>
          <label className={labelCls}>Mã định mức</label>
          <MasterCodeInput kind="bom" original={isEdit ? source?.summary.bomCode : undefined} value={bomCode} onChange={setBomCode} placeholder="Tự sinh nếu để trống" className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="bom-version">Phiên bản</label>
          <input
            id="bom-version"
            type="text"
            inputMode="decimal"
            value={version}
            title={versionHint}
            onChange={(e) => {
              const next = e.target.value;
              if (next === '' || (next.length <= 20 && versionTypingPattern.test(next))) setVersion(next);
              else message.warning({ key: 'bom-version', content: versionHint });
            }}
            onPaste={(e) => {
              const input = e.currentTarget;
              const next = version.slice(0, input.selectionStart ?? 0) + e.clipboardData.getData('text') +
                version.slice(input.selectionEnd ?? version.length);
              if (!validVersion(next)) {
                e.preventDefault();
                message.warning({ key: 'bom-version', content: versionHint });
              }
            }}
            maxLength={20}
            placeholder={needsNewVersion ? 'Nhập phiên bản hợp lệ' : isEdit ? 'Giữ bản cũ nếu để trống' : 'VD 1, 1.0, 2.1 hoặc để trống để tự tăng'}
            className={inputCls}
          />
          {needsNewVersion && !version && (
            <p role="alert" className="mt-1 text-xs text-red-600">Phiên bản cũ “{originalVersion}” không hợp lệ. Vui lòng nhập phiên bản dạng 1 hoặc 1.0.</p>
          )}
        </div>
        <div className="flex items-end">
          <label className="flex items-center gap-2 text-xs h-8 cursor-pointer">
            <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} className="w-4 h-4 rounded border-slate-300 cursor-pointer" />
            <span>Áp dụng ngay (bản đang áp dụng cũ sẽ ngừng)</span>
          </label>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="text-xs font-semibold">Nguyên vật liệu</div>
        <div className="flex items-center gap-1.5">
        <div className="w-80">
          <ProductSearchInput
            placeholder="Thêm nguyên vật liệu (mã hoặc tên)"
            // Tìm trong toàn bộ danh mục hàng hóa: loại hàng trong danh mục mặc định là Thành phẩm nên
            // không lọc theo loại; thành phẩm đang chọn và nguyên vật liệu đã thêm bị loại qua excludeIds
            variant="catalog"
            onSelect={addMaterial}
            excludeIds={[...(product ? [product.productId] : []), ...lines.map((l) => l.materialId)]}
          />
        </div>
        {/* Thêm toàn bộ hàng đang kinh doanh của một hoặc nhiều nhóm hàng */}
        <div className="relative">
          <AddFromCategoryPopover
            addLabel="Thêm vào định mức"
            onAddProducts={addCategoryMaterials}
            onError={(msg) => message.error(msg)}
          />
        </div>
        </div>
      </div>
      <p className="mb-2 text-xs text-slate-600">{limits.quantity.hint} {limits.wastageRate.hint}</p>
      <div className="border border-slate-200 rounded-[8px] overflow-x-auto mb-3">
        <table className="w-full text-left border-collapse text-xs min-w-[720px]">
          <thead className="bg-[#f7f8f9] border-b border-slate-200 font-semibold text-[#677484]">
            <tr>
              <th className="py-2 px-3 w-10 text-center">STT</th>
              <th className="py-2 px-3 w-32">Mã nguyên vật liệu</th>
              <th className="py-2 px-3">Tên nguyên vật liệu</th>
              <th className="py-2 px-3 w-24 text-center">Đơn vị tính</th>
              <th className="py-2 px-3 min-w-[190px] text-right">Định mức cho 1 thành phẩm</th>
              <th className="py-2 px-3 w-24 text-right">Hao hụt %</th>
              <th className="py-2 px-3 w-28 text-right">Sau hao hụt</th>
              <th className="py-2 px-3 w-10" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {checked.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-6 text-center text-slate-400">
                  Chưa có nguyên vật liệu. Gõ mã hoặc tên ở ô phía trên để thêm nguyên vật liệu.
                </td>
              </tr>
            ) : (
              checked.map(({ l, qtyOk, rateOk, total }, i) => (
                <tr key={l.materialId}>
                  <td className="py-2 px-3 text-center text-slate-400">{i + 1}</td>
                  <td className="py-2 px-3 font-mono font-semibold">{l.materialCode}</td>
                  <td className="py-2 px-3">{l.materialName}</td>
                  <td className="py-2 px-3 text-center text-slate-500">{l.unitName}</td>
                  <td className="py-1.5 px-3">
                    <input
                      inputMode="decimal"
                      value={l.quantity}
                      aria-label={`Định mức ${l.materialCode}`}
                      aria-invalid={!qtyOk}
                      onChange={(e) => changeNumber(l, 'quantity', e.target.value)}
                      onBlur={() => {
                        if (qtyOk) changeNumber(l, 'quantity', fixedQuantity(l.quantity));
                      }}
                      placeholder="0,0000"
                      className={cellInput(l.quantity.trim() !== '' && !qtyOk)}
                    />
                  </td>
                  <td className="py-1.5 px-3">
                    <input
                      inputMode="decimal"
                      value={l.wastageRate}
                      aria-label={`Hao hụt % ${l.materialCode}`}
                      aria-invalid={!rateOk}
                      onChange={(e) => changeNumber(l, 'wastageRate', e.target.value)}
                      onBlur={() => {
                        if (rateOk) changeNumber(l, 'wastageRate', (parseQty(l.wastageRate) || 0).toFixed(2));
                      }}
                      className={cellInput(!rateOk)}
                    />
                  </td>
                  <td className="py-2 px-3 text-right font-semibold">{total === null ? '—' : fmtNorm(total)}</td>
                  <td className="py-2 px-3 text-center">
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((x) => x.materialId !== l.materialId))}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Bỏ nguyên vật liệu"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <label className={labelCls}>Ghi chú kỹ thuật / hướng dẫn sản xuất</label>
      <LimitedText as="textarea"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={3}
        className="w-full px-2.5 py-1.5 text-[13px] border border-slate-300 rounded-[6px] focus:outline-none focus:border-[#0070f4]"
      />
      <p className="mt-2 text-[11px] text-[#677484]">
        Định mức tính theo đơn vị cơ sở của nguyên vật liệu cho 1 đơn vị thành phẩm. Lệnh sản xuất đã lập giữ định mức tại thời điểm lập, sửa định mức sau đó không
        ảnh hưởng lệnh cũ.
      </p>
    </ProductionDialog>
  );
}
