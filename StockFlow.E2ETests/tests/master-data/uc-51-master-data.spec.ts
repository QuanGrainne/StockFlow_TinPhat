// Report 5.3 – sheet "UC-51 Master Data" (SYS-MST-01..20). Actor Manager = manager01. MST-16 kiểm vị trí lưu kho trên form hàng hóa.
// Kho (/warehouses → /roles/warehouses) thuộc chức năng "Phân quyền kho" chỉ của Admin. Quyết định Round 2 (27/11/2026):
// danh mục Kho do Admin quản lý → MST-01 kiểm Manager bị chặn ở màn Kho; MST-15 / 17 thao tác kho bằng Admin.
import { test, expect, traceTc, newUserContext } from '../../fixtures/test';
import { LoginPage } from '../../pages/LoginPage';
import { BomPage, CustomersAdminPage, ProductsPage, SuppliersPage, fieldAfter } from '../../pages/MasterDataPages';
import { PosPage } from '../../pages/PosPage';
import { SEEDED } from '../../fixtures/accounts';
import { ApiSession } from '../../fixtures/api';
import { addStock, createProduct } from '../../fixtures/data';
import { createCustomer, createInvoice, phoneFrom, setCreditLimit } from '../../fixtures/sales';
import { bomsOfProduct, creditHistory, partnerById, partnersByName, productActive, productByName, productVariantsJson, productsLike, unitConversions } from '../../fixtures/dbq3';
import { backendError, readToast, seeMessage, uiBlocksAction } from '../../fixtures/ui';
import type { Page } from '@playwright/test';
import { queryRows } from '../../fixtures/pg';

const SHEET = 'UC-51 Master Data';
const USER = SEEDED.manager.username;
const NO_WH = 'Bạn không có quyền truy cập chức năng này';

async function login(page: Page, env: { defaultPassword: string }): Promise<void> {
  await new LoginPage(page).loginOk(USER, env.defaultPassword);
}

const num = (s: string | null | undefined): number => Number(s ?? 0);

/** Mở /warehouses và chờ rõ kết quả: bị từ chối (không có chức năng Phân quyền kho) hoặc màn Kho hiện nút "Thêm cơ sở kho" */
async function openWarehouses(page: Page): Promise<boolean> {
  await page.goto('/warehouses');
  const deniedH = page.getByRole('heading', { name: NO_WH });
  await expect(deniedH.or(page.getByRole('button', { name: 'Thêm cơ sở kho' })).first()).toBeVisible();
  return deniedH.isVisible();
}


test.describe(SHEET, () => {
  test('SYS-MST-01 – Mỗi màn danh mục mở được', async ({ page, env }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-01', SHEET);
    testInfo.annotations.push({ type: 'note', description: 'Kết quả lưu của từng màn kiểm ở MST-02, 09, 10, 13, 18' });
    await login(page, env);
    const screens: [string, string][] = [
      ['Hàng hóa', '/products'],
      ['Khách hàng', '/customers'],
      ['Nhà cung cấp', '/suppliers'],
      ['Kho', '/warehouses'],
      ['BOM', '/bom'],
      ['Bảng giá', '/price-books'],
    ];
    const seen: string[] = [];
    for (const [name, url] of screens) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      const denied = await page.getByRole('heading', { name: NO_WH }).count();
      const h1 = (await page.getByRole('heading', { level: 1 }).first().innerText().catch(() => '')).trim();
      seen.push(`${name} ${url} → ${new URL(page.url()).pathname}: ${denied ? 'KHÔNG CÓ QUYỀN' : h1}`);
      // Kho chỉ Admin quản lý (Expected Round 2): Manager phải bị chặn; các danh mục khác mở được
      if (url === '/warehouses') expect.soft(denied, 'màn Kho chặn Manager (chỉ Admin quản lý kho)').toBeGreaterThan(0);
      else expect.soft(denied, `${name} mở được với Manager`).toBe(0);
    }
    testInfo.annotations.push({ type: 'observed', description: seen.join(' | ') });
  });

  test('SYS-MST-02 – Tạo và sửa hàng hóa (mã, tên, nhóm, đơn vị, giá bán, định mức tồn) @p1', async ({ page, env, db, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-02', SHEET);
    const name = `Hàng E2E MST02 ${uid}`;
    await login(page, env);
    const pp = new ProductsPage(page);
    await test.step('1. Tạo hàng hóa', async () => {
      await pp.goto();
      await pp.openCreate();
      await pp.name.fill(name);
      await pp.chooseGroup('Thành phẩm');
      await pp.salePrice.fill('55000');
      await pp.minStock.fill('5');
      testInfo.annotations.push({ type: 'observed', description: `Form không có ô "theo lô" / loại hàng; ô loại hàng: ${await page.getByText(/theo lô|Quản lý lô/i).count()}` });
      const res = await pp.save();
      expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
      await expect(page.getByText(`Tạo mới hàng hóa thành công: ${name}`)).toBeVisible();
      const p = await productByName(db, name);
      expect([num(p?.standard_price), num(p?.min_safe_stock)]).toEqual([55_000, 5]);
    });
    await test.step('2. Sửa giá bán', async () => {
      const p = await productByName(db, name);
      await pp.goto();
      await pp.expand(p?.product_code ?? '');
      await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).first().click();
      await expect(page.getByRole('heading', { name: 'Chỉnh sửa hàng hóa', level: 3 })).toBeVisible();
      await pp.salePrice.fill('58000');
      const res = await pp.save();
      expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
      await expect(page.getByText(`Đã cập nhật hàng hóa: ${name}`)).toBeVisible();
      expect(num((await productByName(db, name))?.standard_price)).toBe(58_000);
    });
  });

  test('SYS-MST-03 – Lưu hàng hóa thiếu tên bị từ chối', async ({ page, env, db, adminApi, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-03', SHEET);
    const expected = 'Tên hàng hóa không được để trống.';
    dialogs.expect(/Tên hàng/);
    await login(page, env);
    const pp = new ProductsPage(page);
    await pp.goto();
    await pp.openCreate();
    await pp.chooseGroup('Thành phẩm');
    expect(await pp.save(3_000)).toBeNull();
    await expect.poll(() => dialogs.seen.map((d) => d.message).join(' | ')).toMatch(/Tên hàng/);
    const shown = dialogs.seen.map((d) => d.message).join(' | ');
    const be = await backendError(() => adminApi.post('/api/products', { code: `E2EX${uid.replace(/\D/g, '')}`, name: '', type: 'FINISHED', categoryId: 1, baseUnitId: 1, standardPrice: 1 }));
    testInfo.annotations.push({ type: 'observed', description: `Thông báo: "${shown}"; backend: "${be}"` });
    expect.soft(shown, 'câu thông báo').toBe(expected);
    expect(await productsLike(db, `%${uid}%`)).toEqual([]);
  });

  test('SYS-MST-04 – Trùng mã hàng hóa bị từ chối', async ({ page, env, db, adminApi, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-04', SHEET);
    const p = await createProduct(adminApi, { suffix: uid, price: 44_000 });
    const expected = `Mã hàng hóa '${p.code}' đã tồn tại trong hệ thống.`;
    dialogs.expect(/đã tồn tại/);
    await login(page, env);
    const pp = new ProductsPage(page);
    await pp.goto();
    await pp.openCreate();
    await pp.code.fill(p.code);
    await pp.name.fill(`Trùng mã ${uid}`);
    await pp.chooseGroup('Thành phẩm');
    const res = await pp.save(4_000);
    const shown = (await expect.poll(() => dialogs.seen.map((d) => d.message).join(' | ')).toMatch(/đã tồn tại/).then(() => dialogs.seen.map((d) => d.message).join(' | ')))
      || (await page.getByText(/đã tồn tại/).first().innerText().catch(() => ''));
    testInfo.annotations.push({ type: 'observed', description: `HTTP ${res?.status() ?? '(không gửi)'}; thông báo: "${shown}"` });
    expect.soft(shown, 'câu thông báo').toBe(expected);
    expect((await productsLike(db, `Trùng mã ${uid}`)).length).toBe(0);
  });

  test('SYS-MST-05 – Xóa hàng đã có giao dịch bị từ chối, gợi ý Ngừng kinh doanh', async ({ page, env, db, adminApi, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-05', SHEET);
    const p = await createProduct(adminApi, { suffix: uid, price: 45_000 + (Number(uid.replace(/\D/g, '').slice(-3)) % 500) * 10 });
    await addStock(adminApi, p.productId, 'K001', 5);
    const c = await createCustomer(adminApi, { suffix: uid });
    await setCreditLimit(adminApi, c.partnerId, 5_000_000);
    const sales = await ApiSession.login(env, SEEDED.sales.username, env.defaultPassword);
    await createInvoice(sales, { partnerId: c.partnerId, lines: [{ productId: p.productId, qty: 1, price: p.standardPrice }], paid: 0, requestId: `mst05-${uid}` });
    await sales.dispose();
    dialogs.expect(/.*/);
    await login(page, env);
    const pp = new ProductsPage(page);
    await pp.goto();
    await pp.search(p.code);
    await pp.row(p.code).getByTitle(/Xóa hàng hóa|chỉ cho phép ngừng kinh doanh/).first().click();
    await expect.poll(() => dialogs.seen.length, { message: 'hộp xác nhận' }).toBeGreaterThanOrEqual(2);
    const msgs = dialogs.seen.map((d) => d.message);
    testInfo.annotations.push({ type: 'observed', description: msgs.join(' || ').slice(0, 600) });
    expect(msgs.some((m) => /Không thể xóa/.test(m) && /Ngừng kinh doanh/.test(m))).toBe(true);
    expect(await productActive(db, p.productId), 'hàng không bị xóa (đồng ý gợi ý → ngừng kinh doanh)').not.toBeNull();
  });

  test('SYS-MST-06 – Ngừng kinh doanh: còn trong lịch sử, POS không bán được', async ({ page, browser, env, db, adminApi, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-06', SHEET);
    const p = await createProduct(adminApi, { suffix: uid, price: 46_000 + (Number(uid.replace(/\D/g, '').slice(-3)) % 500) * 10 });
    await addStock(adminApi, p.productId, 'K001', 5);
    const c = await createCustomer(adminApi, { suffix: uid });
    await setCreditLimit(adminApi, c.partnerId, 5_000_000);
    const sales = await ApiSession.login(env, SEEDED.sales.username, env.defaultPassword);
    const inv = await createInvoice(sales, { partnerId: c.partnerId, lines: [{ productId: p.productId, qty: 1, price: p.standardPrice }], paid: 0, requestId: `mst06-${uid}` });
    dialogs.expect(/Ngừng kinh doanh/);
    await login(page, env);
    const pp = new ProductsPage(page);
    await test.step('1. Ngừng kinh doanh', async () => {
      await pp.goto();
      await pp.expand(p.code);
      await page.getByRole('button', { name: 'Ngừng kinh doanh', exact: true }).first().click();
      await expect(page.getByText(`Đã ngừng kinh doanh ${p.code}`)).toBeVisible();
      expect(await productActive(db, p.productId)).toBe(false);
    });
    await test.step('2a. Chứng từ cũ vẫn hiện hàng', async () => {
      await page.goto(`/orders/${inv.orderId}`);
      await expect(page.getByText(p.code).first()).toBeVisible();
    });
    await test.step('2b. POS không bán được (POS-003)', async () => {
      const ctx = await browser.newContext({ baseURL: testInfo.project.use.baseURL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
      const sp = await ctx.newPage();
      await new LoginPage(sp).loginOk(SEEDED.sales.username, env.defaultPassword);
      const pos = new PosPage(sp);
      await pos.goto();
      const added = await pos.addProduct(p.code).then(() => true).catch(() => false);
      testInfo.annotations.push({ type: 'observed', description: `Tìm ${p.code} trên POS: ${added ? 'thêm được vào giỏ' : 'không có trong kết quả tìm'}` });
      if (!added) {
        const be = await backendError(() => createInvoice(sales, { partnerId: c.partnerId, lines: [{ productId: p.productId, qty: 1, price: p.standardPrice }], paid: 0, requestId: `mst06b-${uid}` }));
        uiBlocksAction(testInfo, 'POS không liệt kê hàng ngừng kinh doanh khi tìm', 'POS-003', be);
      } else {
        const res = await pos.tryPay(6_000);
        testInfo.annotations.push({ type: 'observed', description: `Thanh toán: HTTP ${res?.status()} ${res ? (await res.text()).slice(0, 200) : ''}` });
        expect(res?.status()).toBeGreaterThanOrEqual(400);
      }
      await ctx.close();
    });
    await sales.dispose();
  });

  test('SYS-MST-07 – Đơn vị quy đổi của hàng hóa được lưu', async ({ page, env, db, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-07', SHEET, { mismatch: 'Code: quy đổi chỉ khai trong form hàng hóa (Thiết lập đơn vị tính và thuộc tính).' });
    const name = `Hàng E2E MST07 ${uid}`;
    await login(page, env);
    const pp = new ProductsPage(page);
    await pp.goto();
    await pp.openCreate();
    await pp.name.fill(name);
    await pp.chooseGroup('Thành phẩm');
    await pp.modal.locator('xpath=.//*[contains(normalize-space(text()),"Quản lý theo đơn vị tính và thuộc tính")]/following::button[normalize-space()="Thiết lập"][1]').click();
    await page.getByRole('button', { name: 'Thêm đơn vị' }).click();
    await page.getByPlaceholder('Tự nhập ĐVT (Lốc, Thùng...)').fill('Thùng');
    await page.getByPlaceholder('Tự nhập ĐVT (Lốc, Thùng...)').locator('xpath=following::input[1]').fill('12');
    await page.getByRole('button', { name: 'Lưu đơn vị' }).click();
    await page.getByRole('button', { name: 'Xong', exact: true }).click();
    const res = await pp.save();
    expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
    const p = await productByName(db, name);
    const conv = await unitConversions(db, p?.product_id ?? -1);
    const variants = await productsLike(db, `%MST07 ${uid}%`);
    const json = (await productVariantsJson(db, p?.product_id ?? -1)) ?? '';
    testInfo.annotations.push({ type: 'observed', description: `mst_unit_conversions: ${JSON.stringify(conv)}; hàng hóa sinh ra: ${JSON.stringify(variants)}; variants_json: ${json.slice(0, 300)}` });
    // variants_json do .NET ghi (chữ có dấu dạng \uXXXX): JSON.parse giải mã rồi mới tìm đơn vị Thùng hệ số 12
    let decoded = json;
    try {
      decoded = JSON.stringify(JSON.parse(json || 'null'));
    } catch {
      decoded = json;
    }
    const inJson = /Th.{1,3}ng/.test(decoded) && /"conversionRate":12(\.0+)?\b/i.test(decoded);
    expect(conv.some((x) => num(x.conversion_factor) === 12) || variants.length > 1 || inJson, 'quy đổi 1 Thùng = 12 được lưu cùng hàng hóa').toBe(true);
  });

  test('SYS-MST-08 – Hệ số quy đổi 0 hoặc âm bị từ chối', async ({ page, env, db, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-08', SHEET);
    dialogs.expect(/.*/);
    const name = `Hàng E2E MST08 ${uid}`;
    await login(page, env);
    const pp = new ProductsPage(page);
    await pp.goto();
    await pp.openCreate();
    await pp.name.fill(name);
    await pp.chooseGroup('Thành phẩm');
    await pp.modal.locator('xpath=.//*[contains(normalize-space(text()),"Quản lý theo đơn vị tính và thuộc tính")]/following::button[normalize-space()="Thiết lập"][1]').click();
    await page.getByRole('button', { name: 'Thêm đơn vị' }).click();
    await page.getByPlaceholder('Tự nhập ĐVT (Lốc, Thùng...)').fill('Lốc');
    await page.getByPlaceholder('Tự nhập ĐVT (Lốc, Thùng...)').locator('xpath=following::input[1]').fill('0');
    await page.getByRole('button', { name: 'Lưu đơn vị' }).click();
    const unitRow = (await page.getByText(/Lốc/).first().locator('xpath=ancestor::tr[1]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    const msgs = dialogs.seen.map((d) => d.message).join(' | ');
    testInfo.annotations.push({ type: 'observed', description: `Sau khi lưu đơn vị hệ số 0: dòng "${unitRow}"; thông báo "${msgs}"; toast "${(await page.getByText(/hệ số|quy đổi|lớn hơn 0/i).first().innerText().catch(() => ''))}"` });
    expect.soft(/không hợp lệ|lớn hơn 0|phải > 0/i.test(msgs) || (await page.getByText(/hệ số.*(không hợp lệ|lớn hơn 0)|quy đổi.*(không hợp lệ|lớn hơn 0)/i).count()) > 0, 'hệ số 0 bị từ chối').toBe(true);
    void db;
  });

  test('SYS-MST-09 – Tạo và sửa khách hàng; mã tự sinh khi bỏ trống', async ({ page, env, db, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-09', SHEET, { mismatch: 'Form không có loại khách và kỳ hạn thanh toán (Description).' });
    const name = `KH E2E MST09 ${uid}`;
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.openCreate();
    await cp.fill({ name, phone: phoneFrom(uid, 21) });
    const res = await cp.save();
    expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
    const c = (await partnersByName(db, name))[0];
    expect(c?.partner_code).toMatch(/^KH\d+/);
    await expect(page.getByText(`Đã thêm khách hàng ${c.partner_code}`)).toBeVisible();
    await cp.expand(c.partner_code);
    await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
    await cp.fill({ name: `${name} sửa` });
    const res2 = await cp.save();
    expect(res2?.status(), res2 ? await res2.text() : 'không gửi request').toBeLessThan(300);
    await expect(page.getByText(`Đã cập nhật khách hàng ${c.partner_code}`)).toBeVisible();
    expect((await partnerById(db, c.partner_id))?.partner_name).toBe(`${name} sửa`);
  });

  test('SYS-MST-10 – Tạo và sửa nhà cung cấp', async ({ page, env, db, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-10', SHEET, { mismatch: 'Form không có loại và kỳ hạn thanh toán (Description).' });
    const name = `NCC E2E MST10 ${uid}`;
    await login(page, env);
    const sp = new SuppliersPage(page);
    await sp.goto();
    await sp.openCreate();
    await sp.form.getByPlaceholder('Bắt buộc').fill(name);
    await fieldAfter(sp.form, 'Điện thoại').fill(phoneFrom(uid, 22));
    const res = await sp.save();
    expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
    await expect(page.getByText('Thêm mới Nhà cung cấp thành công!')).toBeVisible();
    const s = (await partnersByName(db, name))[0];
    expect(s?.partner_code).toMatch(/^NCC\d+/);
    await sp.goto();
    await sp.expand(s.partner_code);
    await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
    await sp.form.getByPlaceholder('Bắt buộc').fill(`${name} sửa`);
    const res2 = await sp.save();
    expect(res2?.status(), res2 ? await res2.text() : 'không gửi request').toBeLessThan(300);
    await expect(page.getByText('Cập nhật thông tin Nhà cung cấp thành công!')).toBeVisible();
    expect((await partnerById(db, s.partner_id))?.partner_name).toBe(`${name} sửa`);
  });

  test('SYS-MST-11 – Trùng mã khách hàng bị từ chối', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-11', SHEET);
    const c = await createCustomer(adminApi, { suffix: uid });
    const expected = `Mã khách hàng '${c.code}' đã tồn tại trong hệ thống.`;
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.openCreate();
    await cp.fill({ name: `KH trùng mã ${uid}`, code: c.code, phone: phoneFrom(uid, 23) });
    const res = await cp.save();
    testInfo.annotations.push({ type: 'observed', description: `HTTP ${res?.status() ?? '(không gửi)'}` });
    await expect(cp.form.getByText(expected)).toBeVisible();
    expect(await partnersByName(db, `KH trùng mã ${uid}`)).toEqual([]);
  });

  test('SYS-MST-12 – Xóa khách đã có giao dịch: chuyển Ngừng hoạt động thay vì xóa', async ({ page, env, db, adminApi, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-12', SHEET, { mismatch: 'Note: code ngừng hoạt động khách thay vì báo từ chối.' });
    const p = await createProduct(adminApi, { suffix: uid, price: 47_000 + (Number(uid.replace(/\D/g, '').slice(-3)) % 500) * 10 });
    await addStock(adminApi, p.productId, 'K001', 5);
    const c = await createCustomer(adminApi, { suffix: uid });
    await setCreditLimit(adminApi, c.partnerId, 5_000_000);
    const sales = await ApiSession.login(env, SEEDED.sales.username, env.defaultPassword);
    await createInvoice(sales, { partnerId: c.partnerId, lines: [{ productId: p.productId, qty: 1, price: p.standardPrice }], paid: 0, requestId: `mst12-${uid}` });
    await sales.dispose();
    dialogs.expect(/.*/);
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.expand(c.code);
    await page.getByRole('button', { name: 'Xóa', exact: true }).first().click();
    const confirm = page.getByRole('button', { name: /^(Xóa|Đồng ý|Xác nhận)$/ });
    if (await confirm.count()) await confirm.last().click();
    await expect(page.getByText(`Đã xóa khách hàng ${c.code} (khách đã có giao dịch sẽ chuyển sang Ngừng hoạt động)`)).toBeVisible();
    const row = await partnerById(db, c.partnerId);
    expect(row, 'khách vẫn còn trong DB').toBeDefined();
    expect(row?.is_active).toBe(false);
  });

  test('SYS-MST-13 – Hạn mức mới được lưu, có lịch sử, hiện dư nợ', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-13', SHEET);
    const c = await createCustomer(adminApi, { suffix: uid });
    await setCreditLimit(adminApi, c.partnerId, 10_000_000);
    const reason = `Khách thanh toán đúng hạn ${uid}`;
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.expand(c.code);
    await page.getByRole('button', { name: 'Điều chỉnh hạn mức' }).click();
    await expect(page.getByRole('heading', { name: /^Điều chỉnh hạn mức công nợ/, level: 3 })).toBeVisible();
    await fieldAfter(page.locator('body'), 'Hạn mức mới').fill('15000000');
    await page.getByPlaceholder('VD: Khách thanh toán đúng hạn 6 tháng gần nhất').fill(reason);
    await page.getByRole('button', { name: 'Lưu', exact: true }).last().click();
    await expect(page.getByText('Đã điều chỉnh hạn mức 1 khách hàng')).toBeVisible();
    expect(num((await partnerById(db, c.partnerId))?.credit_limit)).toBe(15_000_000);
    const hist = await creditHistory(db, c.partnerId);
    expect(hist.some((h) => num(h.new_limit) === 15_000_000 && h.reason === reason)).toBe(true);
    await page.getByRole('button', { name: 'Lịch sử hạn mức' }).click();
    await expect(page.getByText(reason).first()).toBeVisible();
    await expect(cp.row(c.code)).toContainText(/\d/);
  });

  test('SYS-MST-14 – Hạn mức âm bị từ chối', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-14', SHEET);
    const expected = 'Hạn mức phải trong khoảng 0 – 999.999.999.999 đ.';
    const c = await createCustomer(adminApi, { suffix: uid });
    await setCreditLimit(adminApi, c.partnerId, 10_000_000);
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.expand(c.code);
    await page.getByRole('button', { name: 'Điều chỉnh hạn mức' }).click();
    const box = fieldAfter(page.locator('body'), 'Hạn mức mới');
    await box.fill('-5000000');
    const shown = await box.inputValue();
    await page.getByPlaceholder('VD: Khách thanh toán đúng hạn 6 tháng gần nhất').fill(`E2E ${uid}`);
    testInfo.annotations.push({ type: 'observed', description: `Nhập -5000000 → ô hiện "${shown}"` });
    if (!shown.includes('-')) {
      const be = await backendError(() => setCreditLimit(adminApi, c.partnerId, -5_000_000));
      uiBlocksAction(testInfo, `ô Hạn mức mới bỏ dấu "−" (nhập -5000000 → "${shown}")`, expected, be);
    } else {
      await page.getByRole('button', { name: 'Lưu', exact: true }).last().click();
      await expect(page.getByText(expected)).toBeVisible();
    }
    expect(num((await partnerById(db, c.partnerId))?.credit_limit)).toBe(10_000_000);
  });

  test('SYS-MST-15 – Tạo và sửa kho', async ({ page, browser, env, adminApi, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-15', SHEET);
    const name = `Kho E2E ${uid}`;
    const renamed = `${name} sửa`;
    await test.step('Manager không vào được màn Kho; API tạo kho trả 403', async () => {
      await login(page, env);
      expect(await openWarehouses(page), 'Manager bị chặn ở màn Kho').toBe(true);
      const mgr = await ApiSession.login(env, USER, env.defaultPassword);
      const be = await backendError(() => mgr.post('/api/warehouses', { warehouseCode: `KE2E${uid.replace(/\D/g, '').slice(-4)}`, warehouseName: name, address: 'E2E' }));
      await mgr.dispose();
      testInfo.annotations.push({ type: 'observed', description: `Manager gọi API tạo kho: "${be}"` });
      expect(be.startsWith('(không lỗi)'), 'API tạo kho từ chối Manager').toBe(false);
    });
    // Admin thao tác ở context riêng (phiên đăng nhập lưu theo tab)
    const admin = await newUserContext(browser, testInfo, dialogs);
    const ap = admin.page;
    await new LoginPage(ap).loginOk(SEEDED.admin.username, env.defaultPassword);
    expect(await openWarehouses(ap), 'Admin mở được màn Kho').toBe(false);
    const card = (text: string) => ap.locator('div.shadow-2xs').filter({ hasText: text });
    try {
      await test.step('1. Admin tạo kho mới → lưu, hiện trong danh sách', async () => {
        await ap.getByRole('button', { name: 'Thêm cơ sở kho' }).click();
        await ap.getByPlaceholder('Vd: Kho Cầu Giấy').fill(name);
        await ap.getByPlaceholder('Vd: Số 10 Duy Tân, Cầu Giấy, Hà Nội').fill(`Địa chỉ E2E ${uid}`);
        await ap.getByRole('button', { name: 'Tạo cơ sở kho' }).click();
        await expect(ap.getByText(new RegExp(`^Đã thêm mới cơ sở kho: ${name} `))).toBeVisible();
        await expect(card(name).first()).toBeVisible();
      });
      await test.step('2. Admin sửa tên kho → lưu thay đổi', async () => {
        await card(name).first().getByTitle('Chỉnh sửa thông tin kho').click();
        await ap.getByPlaceholder('Vd: Kho Tổng Gia Lâm').fill(renamed);
        await ap.getByRole('button', { name: 'Lưu thay đổi' }).click();
        await expect(ap.getByText(new RegExp(`^Đã cập nhật cơ sở kho: ${renamed} `))).toBeVisible();
      });
    } finally {
      // Dọn kho thử để không ảnh hưởng danh sách kho của các ca sau
      const list = await adminApi.get<{ warehouseId?: number; id?: number; warehouseName?: string; name?: string }[]>('/api/warehouses').catch(() => []);
      const w = list.find((x) => (x.warehouseName ?? x.name ?? '').startsWith(name));
      const id = w?.warehouseId ?? w?.id;
      const del = id ? await backendError(() => adminApi.delete(`/api/warehouses/${id}`)) : '(không tìm thấy kho thử)';
      testInfo.annotations.push({ type: 'note', description: `Dọn kho thử: ${del}` });
      void dialogs;
    }
    await admin.context.close();
  });

  test('SYS-MST-16 – Tạo và sửa vị trí lưu kho', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-16', SHEET);
    // Round 2 (27/11/2026): theo Report 3 (UC-49 A49.5) vị trí lưu kho tạo ngay trên form hàng hóa (mục "Vị trí, trọng lượng")
    const p = await createProduct(adminApi, { suffix: uid, price: 48_000 });
    const loc1 = `Kệ E2E ${uid}`;
    const loc2 = `Kệ E2E ${uid} B`;
    const location = async (): Promise<string | null> =>
      (await queryRows<{ v: string | null }>(db, 'SELECT location_name AS v FROM stockflow.mst_products WHERE product_id = $1', [p.productId]))[0]?.v ?? null;
    await login(page, env);
    const pp = new ProductsPage(page);
    const setLocation = async (name: string): Promise<void> => {
      await pp.goto();
      await pp.expand(p.code);
      await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).first().click();
      await expect(page.getByRole('heading', { name: 'Chỉnh sửa hàng hóa', level: 3 })).toBeVisible();
      const accordion = pp.modal.getByRole('button', { name: /Vị trí, trọng lượng/ });
      // Mục có thể đang mở sẵn (nhớ trạng thái lần trước): chỉ bấm mở khi chưa thấy ô chọn vị trí
      const trigger = pp.modal.getByText(/^(Chọn vị trí|Kệ E2E .*)$/).first();
      if (!(await trigger.isVisible())) await accordion.click();
      await trigger.click();
      await pp.modal.getByPlaceholder('Tìm kiếm vị trí...').fill(name);
      await pp.modal.getByRole('button', { name: `Tạo mới “${name}”` }).click();
      await expect(page.getByText(`Đã tạo vị trí "${name}" thành công!`)).toBeVisible();
      const res = await pp.save();
      expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
    };
    await test.step('1. Tạo vị trí mới cho hàng hóa → lưu', async () => {
      await setLocation(loc1);
      expect(await location()).toBe(loc1);
    });
    await test.step('2. Đổi sang vị trí khác → lưu', async () => {
      await setLocation(loc2);
      expect(await location()).toBe(loc2);
    });
  });

  test('SYS-MST-17 – Xóa kho đang có tồn hoặc nhân sự bị từ chối', async ({ page, browser, env, adminApi, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-17', SHEET);
    await test.step('Manager không vào được màn Kho; API xóa kho trả 403', async () => {
      await login(page, env);
      expect(await openWarehouses(page), 'Manager bị chặn ở màn Kho').toBe(true);
      const mgr = await ApiSession.login(env, USER, env.defaultPassword);
      const be = await backendError(() => mgr.delete('/api/warehouses/3'));
      await mgr.dispose();
      expect(be.startsWith('(không lỗi)'), 'API xóa kho từ chối Manager').toBe(false);
    });
    // Admin thao tác ở context riêng (phiên đăng nhập lưu theo tab)
    const admin = await newUserContext(browser, testInfo, dialogs);
    const ap = admin.page;
    await new LoginPage(ap).loginOk(SEEDED.admin.username, env.defaultPassword);
    expect(await openWarehouses(ap), 'Admin mở được màn Kho').toBe(false);
    // Thẻ kho = khối có mã K001 và nút sửa kho (tránh khớp bảng nhân sự cũng chứa tên kho)
    const k001Card = () =>
      ap.locator('div.shadow-2xs').filter({ has: ap.getByText('K001', { exact: true }) }).filter({ has: ap.getByTitle('Chỉnh sửa thông tin kho') }).last();
    await test.step('1. Admin xóa K001 (đang có nhân sự và tồn kho) → bị từ chối', async () => {
      dialogs.expect(/Không thể xóa cơ sở kho/);
      await k001Card().getByTitle(/Không thể xóa|Xóa cơ sở kho/).click();
      await seeMessage(ap, dialogs, /Không thể xóa cơ sở kho "Kho Tổng Gia Lâm" \(K001\) vì hiện đang có \d+ nhân sự trực thuộc/);
      const be = await backendError(() => adminApi.delete('/api/warehouses/3'));
      testInfo.annotations.push({ type: 'observed', description: `API xóa K001 bằng Admin: "${be}"` });
      expect(be).toMatch(/^Không thể xóa cơ sở kho 'Kho Tổng Gia Lâm' vì (đang có \d+ nhân sự|kho đang có hàng tồn kho)/);
    });
    await test.step('KQ. Kho vẫn còn', async () => {
      await ap.reload();
      await expect(k001Card()).toBeVisible();
    });
    await admin.context.close();
  });

  test('SYS-MST-18 – Lưu phiên bản định mức với NVL, định mức, hao hụt', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-18', SHEET);
    const fg = await createProduct(adminApi, { suffix: `${uid}fg`, price: 500_000, namePrefix: 'TP E2E' });
    const rm = await createProduct(adminApi, { suffix: `${uid}rm`, price: 20_000, namePrefix: 'NVL E2E' });
    await login(page, env);
    const bp = new BomPage(page);
    await bp.goto();
    await bp.openCreate();
    await bp.chooseProduct(fg.code);
    await bp.addMaterial(rm.code);
    const inputs = bp.line(rm.code).getByRole('textbox');
    await inputs.nth(0).fill('2,5');
    if ((await inputs.count()) > 1) await inputs.nth(1).fill('5');
    const res = await bp.save();
    expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
    await expect(page.getByText(/^Đã lưu định mức /)).toBeVisible();
    const boms = await bomsOfProduct(db, fg.productId);
    testInfo.annotations.push({ type: 'observed', description: `Định mức: ${JSON.stringify(boms)}` });
    expect(boms.map((b) => num(b.items))).toEqual([1]);
  });

  test('SYS-MST-19 – Áp dụng phiên bản mới thì phiên bản cũ ngừng áp dụng', async ({ page, env, db, adminApi, uid, dialogs }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-19', SHEET);
    dialogs.expect(/.*/);
    const fg = await createProduct(adminApi, { suffix: `${uid}fg`, price: 500_000, namePrefix: 'TP E2E' });
    const rm = await createProduct(adminApi, { suffix: `${uid}rm`, price: 20_000, namePrefix: 'NVL E2E' });
    const v1 = await adminApi.post<{ summary: { bomId: number; bomCode: string } }>('/api/production/boms', { productId: fg.productId, version: '1.0', items: [{ materialId: rm.productId, quantity: 2, wastageRate: 0 }], activate: true });
    const v2 = await adminApi.post<{ summary: { bomId: number; bomCode: string } }>('/api/production/boms', { productId: fg.productId, version: '2.0', items: [{ materialId: rm.productId, quantity: 3, wastageRate: 0 }], activate: false });
    await login(page, env);
    const bp = new BomPage(page);
    await bp.goto();
    await page.getByPlaceholder('Theo mã định mức, mã / tên thành phẩm').fill(fg.code);
    // Từ commit dd6bdab danh sách mặc định chỉ lọc "Đang áp dụng": bật thêm "Ngừng áp dụng" để thấy phiên bản 2.0
    const inactive = page.getByRole('checkbox', { name: 'Ngừng áp dụng' });
    if (!(await inactive.isChecked())) await inactive.check();
    await page.getByRole('row').filter({ hasText: fg.code }).first().click();
    const v2row = page.getByRole('row').filter({ hasText: v2.summary.bomCode }).last();
    await expect(v2row).toBeVisible();
    await v2row.click().catch(() => undefined);
    const apply = page.getByRole('button', { name: 'Áp dụng', exact: true });
    await expect(apply.first()).toBeVisible();
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`/api/production/boms/${v2.summary.bomId}/activate$`).test(new URL(r.url()).pathname)),
      (async () => {
        await apply.last().click();
        const ok = page.getByRole('button', { name: /^(Đồng ý|Xác nhận|Áp dụng)$/ });
        if ((await ok.count()) > 1) await ok.last().click();
      })(),
    ]);
    expect(res.status(), await res.text()).toBeLessThan(300);
    const boms = await bomsOfProduct(db, fg.productId);
    expect(boms.map((b) => [b.bom_id, b.is_active])).toEqual([
      [v1.summary.bomId, false],
      [v2.summary.bomId, true],
    ]);
  });

  test('SYS-MST-20 – Định mức không có NVL bị từ chối', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-20', SHEET);
    // Expected Round 2: thuật ngữ BOM → "định mức" (thống nhất với giao diện / backend)
    const expected = 'Định mức phải có ít nhất một nguyên vật liệu.';
    const fg = await createProduct(adminApi, { suffix: `${uid}fg`, price: 500_000, namePrefix: 'TP E2E' });
    await login(page, env);
    const bp = new BomPage(page);
    await bp.goto();
    await bp.openCreate();
    await bp.chooseProduct(fg.code);
    const msg = page.getByText(/phải có ít nhất một nguyên vật liệu/).first();
    const [res, shown] = await Promise.all([bp.save(4_000), readToast(msg)]);
    testInfo.annotations.push({ type: 'observed', description: `HTTP ${res?.status() ?? '(không gửi)'}; "${shown}"` });
    expect.soft(shown, 'câu thông báo').toBe(expected);
    expect(await bomsOfProduct(db, fg.productId)).toEqual([]);
  });

  // ───── Ca bổ sung 12/12/2026 (VR-05b – chống trùng số điện thoại đối tác): chưa có trong workbook 5.3 ─────

  test('SYS-MST-21 – Trùng số điện thoại khách hàng bị từ chối, báo ngay tại ô Điện thoại', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-21', SHEET);
    const holder = await createCustomer(adminApi, { suffix: uid, namePrefix: 'KH giữ số', salt: 41 });
    const typed = phoneFrom(uid, 41);
    const name = `KH trùng SĐT ${uid}`;
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.openCreate();
    await cp.fill({ name, phone: typed });

    const res = await cp.save();

    testInfo.annotations.push({ type: 'observed', description: `HTTP ${res?.status() ?? '(không gửi)'}; khách giữ số ${holder.code}` });
    // Backend trả "PHONE_EXISTS:..." để frontend bóc tiền tố, tô đỏ và focus đúng ô Điện thoại 1
    await expect(cp.form.getByText(`Số điện thoại '${typed}' đã tồn tại trong hệ thống.`)).toBeVisible();
    await expect(cp.form.getByText('PHONE_EXISTS:')).toHaveCount(0);
    expect(await partnersByName(db, name)).toEqual([]);
  });

  test('SYS-MST-22 – Trùng SĐT dù gõ khác cách (dấu cách / +84) vẫn bị từ chối', async ({ page, env, db, adminApi, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-22', SHEET);
    const holder = await createCustomer(adminApi, { suffix: uid, namePrefix: 'KH giữ số', salt: 42 });
    const plain = phoneFrom(uid, 42);                                   // 09xxxxxxxx
    const spaced = `${plain.slice(0, 4)} ${plain.slice(4, 7)} ${plain.slice(7)}`;  // 09xx xxx xxx
    const name = `KH trùng SĐT cách gõ ${uid}`;
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.openCreate();
    await cp.fill({ name });
    // Ô giới hạn 11 ký tự và loại dấu cách sau mỗi phím. fill() sẽ cắt mất số cuối.
    const phone = fieldAfter(cp.form, 'Điện thoại 1');
    await phone.pressSequentially(spaced);
    await expect(phone).toHaveValue(plain);

    const res = await cp.save();

    testInfo.annotations.push({ type: 'observed', description: `gõ "${spaced}" so với số đã có "${plain}" (${holder.code}); HTTP ${res?.status() ?? '(không gửi)'}` });
    await expect(cp.form.getByText(/đã tồn tại trong hệ thống/)).toBeVisible();
    expect(await partnersByName(db, name)).toEqual([]);
  });

  test('SYS-MST-23 – Điện thoại 1 trùng Điện thoại 2 bị chặn ngay ở frontend', async ({ page, env, db, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-23', SHEET);
    const phone = phoneFrom(uid, 43);
    const name = `KH hai ô trùng nhau ${uid}`;
    await login(page, env);
    const cp = new CustomersAdminPage(page);
    await cp.goto();
    await cp.openCreate();
    await cp.fill({ name, phone, phone2: phone });

    // Luật cục bộ của CustomerFormModal: chặn trước khi gửi request
    const res = await cp.save(3_000);

    testInfo.annotations.push({ type: 'observed', description: `HTTP ${res?.status() ?? '(không gửi request – đúng mong đợi)'}` });
    await expect(cp.form.getByText('Điện thoại 1 và Điện thoại 2 không được trùng nhau.')).toBeVisible();
    expect(await partnersByName(db, name)).toEqual([]);
  });

  test('SYS-MST-24 – Trùng số điện thoại nhà cung cấp bị từ chối', async ({ page, env, db, uid }, testInfo) => {
    traceTc(testInfo, 'SYS-MST-24', SHEET);
    const phone = phoneFrom(uid, 44);
    const first = `NCC giữ số ${uid}`;
    const second = `NCC trùng SĐT ${uid}`;
    await login(page, env);
    const sp = new SuppliersPage(page);
    await sp.goto();

    await test.step('1. Tạo NCC giữ số', async () => {
      await sp.openCreate();
      await sp.form.getByPlaceholder('Bắt buộc').fill(first);
      await fieldAfter(sp.form, 'Điện thoại').fill(phone);
      const res = await sp.save();
      expect(res?.status(), res ? await res.text() : 'không gửi request').toBeLessThan(300);
    });

    await test.step('2. Tạo NCC thứ hai cùng số: bị từ chối', async () => {
      await sp.goto();
      await sp.openCreate();
      await sp.form.getByPlaceholder('Bắt buộc').fill(second);
      await fieldAfter(sp.form, 'Điện thoại').fill(phone);
      const res = await sp.save();
      testInfo.annotations.push({ type: 'observed', description: `HTTP ${res?.status() ?? '(không gửi)'}` });
      await expect(page.getByText(/đã tồn tại trong hệ thống/).first()).toBeVisible();
      expect(await partnersByName(db, second)).toEqual([]);
    });
  });
});
