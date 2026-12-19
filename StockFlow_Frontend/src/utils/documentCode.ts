export type DocumentPrefix = 'PN' | 'PDN' | 'THN' | 'CK' | 'KK' | 'XH';

export function documentCodeInputError(value: string): string | null {
  if (value.length > 30) return 'Mã phiếu tối đa 30 ký tự.';
  if (/\s/.test(value)) return 'Mã phiếu không được chứa khoảng trắng.';
  if (/[^a-zA-Z0-9_-]/.test(value)) {
    return 'Chỉ được nhập chữ không dấu, số, dấu - và dấu _.';
  }
  return null;
}

export function documentCodeError(input: string, prefix: DocumentPrefix): string | null {
  const code = input.trim();
  if (!code) return null;
  const inputError = documentCodeInputError(code);
  if (inputError) return inputError;
  if (/^copy_/i.test(code)) return 'Tiền tố Copy_ dành riêng cho chức năng sao chép.';
  if (!/^[a-zA-Z0-9]+(?:[-_][a-zA-Z0-9]+)*$/.test(code)) {
    return 'Chỉ dùng chữ không dấu và số, có thể ngăn cách bằng một dấu - hoặc _.';
  }
  const reserved = prefix === 'PN'
    ? /^PN[0-9]+$|^PNK.*[0-9]$/i.test(code)
    : code.toUpperCase().startsWith(prefix) && /^[0-9]{6,}$/.test(code.slice(prefix.length));
  return reserved ? 'Mã thuộc dãy tự động. Hãy nhập mã khác hoặc để trống.' : null;
}
