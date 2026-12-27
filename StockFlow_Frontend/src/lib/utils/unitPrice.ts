import { MAX_UNIT_PRICE } from './money';

const rounded = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const fraction = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Match decimal.Round(value, 2, MidpointRounding.AwayFromZero) for decimal inputs. */
export function roundUnitPrice(value: number): number {
  return Number(rounded.format(value));
}

export function formatUnitPrice(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '';
  return Number.isInteger(value) ? integer.format(value) : fraction.format(value);
}

/** A numeric spreadsheet cell is already a number. Text cells use Vietnamese separators. */
export function parseUnitPrice(input: unknown, max = MAX_UNIT_PRICE): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 && input <= max ? roundUnitPrice(input) : null;
  }
  const raw = String(input ?? '').trim();
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)(?:,[0-9]+)?$/.test(raw)) return null;
  const [whole, decimals = ''] = raw.replace(/\./g, '').split(',');
  const amount = Number(whole);
  if (amount > max || (amount === max && /[1-9]/.test(decimals))) return null;
  // Integer cents stay below Number.MAX_SAFE_INTEGER at the unit-price ceiling.
  const cents = amount * 100 + Number(decimals.padEnd(2, '0').slice(0, 2)) + (decimals[2] >= '5' ? 1 : 0);
  return cents / 100;
}

export function importUnitPrice(input: unknown, row: number, field = 'Đơn giá'): number | undefined {
  if (input == null || String(input).trim() === '') return undefined;
  const price = parseUnitPrice(input);
  if (price === null) throw new Error('Dòng ' + row + ': ' + field + ' không hợp lệ. Ví dụ 1.234,56.');
  return price;
}
