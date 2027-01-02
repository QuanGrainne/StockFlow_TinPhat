export const codeRules = {
  customer: { label: 'Mã khách hàng', limit: 30, reserved: /^(?:KH[0-9]{5,}|NCC[0-9]{6,})$/ },
  supplier: { label: 'Mã nhà cung cấp', limit: 30, reserved: /^(?:KH[0-9]{5,}|NCC[0-9]{6,})$/ },
  // Mã hàng nhập gì cũng được (giống KiotViet), chỉ cần không trùng; backend kiểm trùng khi lưu.
  product: { label: 'Mã hàng', limit: 30, reserved: null },
  warehouse: { label: 'Mã kho', limit: 20, reserved: /^K[0-9]{3,}$/ },
  staff: { label: 'Mã nhân viên', limit: 30, reserved: /^NV-(NV[0-9]+|ADMIN)$/ },
  bom: { label: 'Mã định mức', limit: 100, reserved: /^BOM-.+-V.+$/ },
};
export type CodeKind = keyof typeof codeRules;

export function inputError(value: string, kind: CodeKind) {
  const { label, limit, reserved } = codeRules[kind];
  if (value.length > limit) return `${label} tối đa ${limit} ký tự.`;
  if (!reserved) return null;
  if (/\s/.test(value)) return `${label} không được chứa khoảng trắng.`;
  if (/[^A-Za-z0-9_-]/.test(value)) return 'Chỉ được nhập chữ không dấu, số, dấu - và dấu _.';
  return null;
}

export function masterCodeError(value: string, kind: CodeKind, original?: string | null) {
  if (!value || value.toUpperCase() === original?.toUpperCase()) return null;
  const error = inputError(value, kind);
  const { reserved } = codeRules[kind];
  if (error || !reserved) return error;
  if (!/^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/.test(value))
    return 'Dấu - hoặc _ phải nằm giữa hai chữ hoặc số và không được liền nhau.';
  const code = value.toUpperCase();
  if (code === 'AUTO' || reserved.test(code))
    return 'Mã dành riêng cho hệ thống. Hãy nhập mã khác hoặc để trống.';
  return null;
}
