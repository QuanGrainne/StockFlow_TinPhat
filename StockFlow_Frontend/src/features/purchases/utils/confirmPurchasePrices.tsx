import { Modal } from 'antd';
import { supplierService } from '@/features/suppliers/services/supplierService';

type PriceLine = {
  productId: number;
  productCode: string;
  unitPrice: number;
  discountPercent: number;
};

const threshold = 20;
const money = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' đ';

/** So sánh sau giảm giá dòng, trên cùng một đơn vị cơ bản và cùng NCC. */
export async function confirmPurchasePrices(partnerId: number, lines: PriceLine[]): Promise<boolean> {
  const ids = [...new Set(lines.filter(l => l.unitPrice > 0).map(l => l.productId))];
  const previous = new Map<number, number>();
  const warnings: string[] = [];
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const suppliers = await supplierService.getSuggestions(ids.slice(i, i + 200));
      for (const line of suppliers.find(s => s.partnerId === partnerId)?.lines ?? []) {
        if (line.lastPurchasePrice && line.lastPurchasePrice > 0) previous.set(line.productId, line.lastPurchasePrice);
      }
    }
  } catch {
    warnings.push('Không tải được đầy đủ lịch sử giá của nhà cung cấp. Vui lòng kiểm tra đơn giá trước khi tiếp tục.');
  }
  for (const line of lines) {
    const price = Math.round(line.unitPrice * (100 - line.discountPercent)) / 100;
    const last = previous.get(line.productId);
    if (price === 0) {
      warnings.push(`${line.productCode} có giá nhập 0 đ sau giảm giá.`);
    } else if (last && Math.abs(price - last) * 100 >= last * threshold) {
      const delta = Math.abs(price - last) * 100 / last;
      const change = delta.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
      warnings.push(`${line.productCode} ${price > last ? 'tăng' : 'giảm'} ${change}% từ ${money(last)} ${price > last ? 'lên' : 'xuống'} ${money(price)}.`);
    }
  }
  if (!warnings.length) return true;
  return new Promise(resolve => {
    Modal.confirm({
      zIndex: 3000,
      title: 'Kiểm tra lại giá mua',
      content: <ul className="max-h-60 overflow-auto list-disc pl-4">{warnings.map((text, i) => <li key={i}>{text}</li>)}</ul>,
      okText: 'Vẫn tiếp tục',
      cancelText: 'Quay lại',
      autoFocusButton: 'cancel',
      onOk: () => { resolve(true); },
      onCancel: () => { resolve(false); },
    });
  });
}
