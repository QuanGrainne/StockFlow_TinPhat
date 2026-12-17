// Màn Báo cáo gồm Tổng quan, Doanh thu & lợi nhuận và Công nợ.
// Biến động tồn kho theo chi nhánh nằm ở Hàng hóa → Thẻ kho.
import { ProductsPage } from '../pages/MasterDataPages';
import { WAREHOUSES } from './accounts';

import { expect, type Page } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';
import type { ApiSession } from './api';

export const REPORT_TABS = ['Tổng quan', 'Doanh thu & lợi nhuận', 'Công nợ'] as const;

/** Ngày hôm nay theo giờ Việt Nam, dạng yyyy-MM-dd (tham số from / to của API báo cáo) */
export function todayVn(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}

/** Đăng nhập và mở /reports, chờ thanh tab báo cáo */
export async function openReports(page: Page, username: string, password: string): Promise<void> {
  await new LoginPage(page).loginOk(username, password);
  await page.goto('/reports');
  await expect(page.getByRole('navigation', { name: 'Chọn báo cáo' }).getByRole('button', { name: 'Tổng quan' })).toBeVisible();
}

export async function openReportTab(page: Page, name: (typeof REPORT_TABS)[number]): Promise<void> {
  const button = page.getByRole('navigation', { name: 'Chọn báo cáo' }).getByRole('button', { name, exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-current', 'page');
}

interface Paged<T> {
  items: T[];
  totalCount: number;
}

/** Đọc mọi trang của một báo cáo phân trang trong kỳ hôm nay, trả dòng đầu tiên thoả điều kiện */
export async function findReportRow<T>(
  api: ApiSession,
  path: 'revenue-profit' | 'debts',
  params: Record<string, string | number>,
  match: (row: T) => boolean
): Promise<T | undefined> {
  const day = todayVn();
  for (let page = 1; page <= 50; page++) {
    const q = new URLSearchParams({ from: day, to: day, page: String(page), pageSize: '500' });
    for (const [k, v] of Object.entries(params)) q.set(k, String(v));
    const res = await api.get<Paged<T>>(`/api/reports/${path}?${q.toString()}`);
    const hit = res.items.find(match);
    if (hit) return hit;
    if (page * 500 >= res.totalCount) return undefined;
  }
  return undefined;
}

/** Thẻ kho hiển thị giao dịch mới nhất trước. Đọc theo tiêu đề vì các cột có thể đổi vị trí. */
export async function expectStockCard(page: Page, code: string, wh: 'K001' | 'K002',
  expected: { quantity: number; closing: number; cost: number }[]) {
  const products = new ProductsPage(page);
  await products.goto();
  await products.expand(code);
  await page.getByRole('button', { name: 'Thẻ kho', exact: true }).first().click();
  await page.locator('label').filter({ hasText: 'Chi nhánh' }).getByRole('combobox').selectOption({ label: WAREHOUSES[wh].name });
  const table = page.locator('table').filter({ has: page.getByRole('columnheader', { name: 'Tồn cuối' }) }).last();
  // Chờ dữ liệu đúng chi nhánh thay cho dòng tạm "Đang tải" hoặc số liệu kho trước.
  const headers = table.locator('thead th');
  await expect(headers.filter({ hasText: /^Tồn cuối/ })).toBeVisible();
  const labels = await headers.allInnerTexts();
  const columns = ['Số lượng', 'Tồn cuối', 'Giá vốn'].map(name => labels.findIndex(h => h.trim().startsWith(name)));
  expect(columns).not.toContain(-1);
  const [qty, end, cost] = columns;
  const number = (cell: string) => parseFloat(cell.replace(/\./g, '').replace(',', '.'));
  await expect.poll(async () => {
    const rows = await table.locator('tbody tr').evaluateAll(trs =>
      trs.map(tr => Array.from(tr.querySelectorAll('td'), td => td.innerText.trim())));
    return rows.reverse().map(cells => ({
      quantity: number(cells[qty] ?? ''), closing: number(cells[end] ?? ''), cost: number(cells[cost] ?? ''),
    }));
  }, `Thẻ kho ${wh} của ${code}`).toEqual(expected);
}
