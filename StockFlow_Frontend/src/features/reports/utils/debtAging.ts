// src/features/reports/utils/debtAging.ts
// Nhãn và màu thẻ của nhóm tuổi nợ (báo cáo Công nợ, UC-86)

import type { DebtAgingBucket } from '../types';

export const DEBT_AGING: Record<DebtAgingBucket, { label: string; color: string }> = {
  '0-30': { label: '0–30 ngày', color: 'default' },
  '31-60': { label: '31–60 ngày', color: 'gold' },
  '61-90': { label: '61–90 ngày', color: 'orange' },
  '90+': { label: '> 90 ngày', color: 'red' },
};
