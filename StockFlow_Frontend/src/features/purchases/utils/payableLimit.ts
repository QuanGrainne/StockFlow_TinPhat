import { MAX_AGGREGATE_AMOUNT_DIGITS, MAX_AGGREGATE_AMOUNT_LABEL } from '@/lib/utils/money';

const limit = BigInt(MAX_AGGREGATE_AMOUNT_DIGITS);
const dong = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 0 });

// Tách từng khoản trước khi cộng để không mất khoản nhỏ khi tổng gần 10^24.
// Khoản đối trừ là tiền trả lần này (cọc đã trừ vào công nợ), hoặc tổng cũ khi sửa phiếu đã nhập.
export function purchasePayableError(currentPayable: number, total: number, offset: number): string | null {
  if (![currentPayable, total, offset].every(Number.isFinite)) return 'Vui lòng kiểm tra lại số tiền trên phiếu nhập.';
  const increase = BigInt(dong.format(total)) - BigInt(dong.format(offset));
  if (increase > BigInt(0) && BigInt(dong.format(currentPayable)) + increase > limit) {
    return `Công nợ nhà cung cấp sau giao dịch vượt quá ${MAX_AGGREGATE_AMOUNT_LABEL} đ. Vui lòng giảm giá trị phiếu hoặc thanh toán thêm.`;
  }
  return null;
}
