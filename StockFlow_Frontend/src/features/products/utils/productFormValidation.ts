import { MAX_QUANTITY, MAX_UNIT_PRICE } from '@/lib/utils/money';
import type { GoodsAttributeDef, GoodsItem, GoodsUnitConversion, GoodsVariantItem } from '../types/goodsCatalog';

export const weightFactors = new Map([['g', 1], ['kg', 1000], ['mg', 0.001], ['tấn', 1000000]]);
export const dimensionUnits = ['m', 'cm', 'mm', 'inch'];
export const rangeError = 'Định mức tồn cao nhất phải lớn hơn hoặc bằng định mức thấp nhất.';
export const combinationError = 'Tối đa 500 tổ hợp biến thể. Vui lòng giảm số đơn vị hoặc giá trị thuộc tính.';

export function normalizeProductName(value: string) {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

export function productNameError(value: string, typing = false) {
  if (!typing && !value) return 'Tên hàng hóa không được để trống.';
  if (value.length > 150) return 'Tên hàng hóa tối đa 150 ký tự.';
  if (/[^\p{L}\p{Nd} _.,/()+%&×-]/u.test(value))
    return 'Tên hàng hóa chỉ cho phép chữ, số, khoảng trắng và các ký tự - _ . , / ( ) + % & ×.';
  if (!typing && !/[\p{L}\p{Nd}]/u.test(value)) return 'Tên hàng hóa phải có ít nhất một chữ cái hoặc chữ số.';
}

export function barcodeError(value: string) {
  if (value.length > 50) return 'Mã vạch tối đa 50 ký tự.';
  if (/[^A-Za-z0-9]/.test(value)) return 'Mã vạch chỉ được gồm chữ cái không dấu A-Z, a-z và chữ số 0-9.';
}

export function tooMany(units: GoodsUnitConversion[], attrs: GoodsAttributeDef[]) {
  return attrs.reduce((n, a) => n * Math.max(1, a.values.length), Math.max(1, units.length)) > 500;
}

const key = (value: string) => value.trim().toLowerCase();
const invalidAmount = (n: number, max: number) => !Number.isFinite(n) || n < 0 || n > max;

export function configError(units: GoodsUnitConversion[], attrs: GoodsAttributeDef[], rows: GoodsVariantItem[],
  barcode: string, goods: GoodsItem[], currentId?: GoodsItem['id']) {
  if (rows.length > 500 || tooMany(units, attrs)) return combinationError;
  if (units.length && units.filter(u => u.isBase).length !== 1) return 'Cần đúng một đơn vị cơ bản.';
  const names = new Set<string>();
  for (const u of units) {
    const name = key(u.name);
    if (!name || name.length > 50 || names.has(name)) return 'Tên đơn vị cần từ 1 đến 50 ký tự và không trùng nhau.';
    names.add(name);
    if (invalidAmount(u.conversionRate, MAX_QUANTITY) || !u.conversionRate || u.isBase !== (u.conversionRate === 1))
      return 'Hệ số quy đổi phải dương, trong giới hạn và chỉ đơn vị cơ bản được có hệ số 1.';
  }
  const attrNames = new Set<string>();
  for (const a of attrs) {
    const name = key(a.name);
    if (!name || name.length > 50 || attrNames.has(name)) return 'Tên thuộc tính cần từ 1 đến 50 ký tự và không trùng nhau.';
    attrNames.add(name);
    if (!a.values.length || a.values.some(v => !v.trim() || v.trim().length > 100)
      || new Set(a.values.map(key)).size !== a.values.length)
      return 'Mỗi thuộc tính cần có giá trị từ 1 đến 100 ký tự và không trùng nhau.';
  }
  const used = new Set<string>();
  for (const item of goods) {
    if (item.id === currentId) continue;
    if (item.barcode) used.add(key(item.barcode));
    for (const v of item.variants ?? []) if (v.barcode) used.add(key(v.barcode));
  }
  const base = rows.find(v => v.conversionRate === 1);
  for (const value of [barcode, ...rows.filter(v => v !== base || key(v.barcode || '') !== key(barcode)).map(v => v.barcode)]) {
    if (!value) continue;
    const error = barcodeError(value);
    if (error) return error;
    if (used.has(key(value))) return 'Mã vạch ' + value + ' đã được sử dụng.';
    used.add(key(value));
  }
  for (const row of rows) {
    if (invalidAmount(row.costPrice, MAX_UNIT_PRICE) || invalidAmount(row.salePrice, MAX_UNIT_PRICE))
      return 'Giá biến thể ' + row.unitName + ' phải từ 0 đến ' + MAX_UNIT_PRICE.toLocaleString('vi-VN') + ' VNĐ.';
    if (invalidAmount(row.stock, MAX_QUANTITY)) return 'Tồn kho biến thể ' + row.unitName + ' không hợp lệ.';
  }
}
