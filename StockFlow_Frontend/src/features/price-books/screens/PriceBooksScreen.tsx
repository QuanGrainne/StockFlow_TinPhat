'use client';

import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { CalculatorOutlined, SettingOutlined, DeleteOutlined } from '@ant-design/icons';
import { Table, notification, Popover, Tooltip } from 'antd';
import { FileDown, Plus, Save, Search } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { ColumnsType } from 'antd/es/table';
import PriceBookFilterSidebar from '../components/PriceBookFilterSidebar';
import CreatePriceBookModal from '../components/CreatePriceBookModal';
import AddCategoryToPriceBookModal from '../components/AddCategoryToPriceBookModal';
import InlineFormulaPopover from '../components/InlineFormulaPopover';
import { PriceBook, PriceBookMatrixItem, UpdateProductPriceItemPayload } from '../types';
import { priceBookService } from '../services/priceBookService';
import { apiClient } from '@/lib/api/client';
import { useActiveWarehouse } from '@/lib/warehouse/useActiveWarehouse';
import { ProductCodeLink } from '@/components/links/EntityLinks';
import { formatCost } from '@/lib/utils/cost';
import { MAX_UNIT_PRICE, MAX_UNIT_PRICE_DIGITS, isVndInput, guardUnitPriceKeystroke, indexAfterNDigits } from '@/lib/utils/money';

interface CategoryItem {
  categoryId: number;
  categoryName: string;
}

const currencyFormatter = new Intl.NumberFormat('vi-VN');
const MAX_PRICE_BOOK_PRICE = MAX_UNIT_PRICE; // 10^12 — mốc đơn giá tối đa dùng chung

/** Khóa dòng: hàng = productId; đơn vị quy đổi (cùng productId) = "productId:mãĐơnVị" */
const rowIdOf = (r: PriceBookMatrixItem): string => (r.unitCode ? `${r.productId}:${r.unitCode}` : String(r.productId));

export default function PriceBooksClient() {
  const [api, contextHolder] = notification.useNotification();

  // Price Books & Lookups
  const [priceBooks, setPriceBooks] = useState<PriceBook[]>([]);
  const [selectedPriceBookIds, setSelectedPriceBookIds] = useState<number[]>([]);
  const hasInitSelectionRef = useRef(false);
  // Giá vốn / tồn kho lấy theo chi nhánh đang chọn trên Header (giống Danh mục hàng hóa)
  const { activeWarehouse } = useActiveWarehouse();
  const activeWarehouseId = activeWarehouse?.warehouseId;
  const [categories, setCategories] = useState<CategoryItem[]>([]);

  // Filters
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [stockCondition, setStockCondition] = useState<string>('ALL');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [pageIndex, setPageIndex] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(15);

  // Data & Table State
  const [matrixItems, setMatrixItems] = useState<PriceBookMatrixItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);

  // Inline edited prices: key is `${productId}_${priceBookId}` => newPrice
  const [editedPrices, setEditedPrices] = useState<Record<string, number | null>>({});
  const editVersions = useRef(new Map<number, string | null>());
  const editedCosts = useRef(new Map<string, number>());
  const [savingPrices, setSavingPrices] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);

  // Chặn ký tự ngay lúc gõ khi vượt MAX_UNIT_PRICE cho ô giá trên lưới: mỗi ô là 1 input riêng
  // theo editKey (`${productId}_${priceBookId}`), nên dùng Map ref thay vì useRef cố định.
  const priceInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const pricePendingCaret = useRef<Map<string, number>>(new Map());
  useLayoutEffect(() => {
    if (pricePendingCaret.current.size === 0) return;
    pricePendingCaret.current.forEach((digits, key) => {
      const el = priceInputRefs.current.get(key);
      if (!el) return;
      const val = editedPrices[key] ?? 0;
      const formatted = val ? currencyFormatter.format(val) : '0';
      const pos = indexAfterNDigits(formatted, digits);
      el.setSelectionRange(pos, pos);
    });
    pricePendingCaret.current.clear();
  }, [editedPrices]);

  // Modals
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingPriceBook, setEditingPriceBook] = useState<PriceBook | null>(null);
  const [isAddCategoryModalOpen, setIsAddCategoryModalOpen] = useState<boolean>(false);
  const [formulaPopoverCell, setFormulaPopoverCell] = useState<{ productId: number; bookId: number } | null>(null);
  const [focusedCell, setFocusedCell] = useState<string | null>(null);

  // Load initial lookups
  useEffect(() => {
    // Categories
    apiClient.get<CategoryItem[]>('/api/products/categories')
      .then(res => setCategories(Array.isArray(res) ? res : []))
      .catch(() => {});

    // Price Books
    loadPriceBooks();
  }, []);

  const defaultBook = useMemo(() => {
    return priceBooks.find(b => b.isDefault) || priceBooks[0];
  }, [priceBooks]);
  const defaultBookId = defaultBook?.priceBookId;

  const activeCustomBook = useMemo(() => {
    return priceBooks.find(b => selectedPriceBookIds.includes(b.priceBookId) && !b.isDefault) || null;
  }, [priceBooks, selectedPriceBookIds]);

  // Quy tắc hiển thị bảng giá:
  // 1. Khi không chọn bảng giá nào: displayedBookIds = [] (hiện Chưa có bảng giá)
  // 2. Khi chọn bảng giá chung: hiện bảng giá chung
  // 3. Khi chọn bảng giá nam (hoặc bảng giá khác): phải hiện bảng giá chung cạnh nhưng không được mất đi
  const displayedBookIds = useMemo(() => {
    if (selectedPriceBookIds.length === 0) return [];
    if (!defaultBookId) return selectedPriceBookIds;

    const customIds = selectedPriceBookIds.filter(id => id !== defaultBookId);
    return [defaultBookId, ...customIds];
  }, [selectedPriceBookIds, defaultBookId]);

  // Khai báo dạng function để dùng được trong useEffect ở trên (const arrow chưa tồn tại lúc effect được khai báo)
  async function loadPriceBooks() {
    try {
      const data = await priceBookService.getPriceBooks();
      setPriceBooks(data);
      // Lần đầu mở màn hình: mặc định lọc theo "Bảng giá chung"
      if (!hasInitSelectionRef.current) {
        hasInitSelectionRef.current = true;
        const def = data.find(b => b.isDefault) || data[0];
        if (def) {
          setSelectedPriceBookIds(prev => (prev.length === 0 ? [def.priceBookId] : prev));
        }
      }
    } catch {
      api.error({
        title: 'Lỗi nạp dữ liệu',
        description: 'Không thể tải danh sách bảng giá từ máy chủ.',
      });
    }
  }

  // Fetch Matrix Data
  const loadMatrix = useCallback(async () => {
    if (displayedBookIds.length === 0) {
      setMatrixItems([]);
      setTotalCount(0);
      setLoading(false);
      return;
    }
    setLoading(true);

    try {
      const res = await priceBookService.getPriceMatrix({
        warehouseId: activeWarehouseId,
        search: searchKeyword.trim() || undefined,
        categoryId: selectedCategoryId ?? undefined,
        stockCondition,
        priceBookIds: displayedBookIds,
        page: pageIndex,
        pageSize,
      });

      setMatrixItems(res.items);
      setTotalCount(res.totalCount);
    } catch {
      api.error({
        title: 'Lỗi tải bảng giá',
        description: 'Không thể nạp dữ liệu ma trận giá sản phẩm.',
      });
    } finally {
      setLoading(false);
    }
  }, [searchKeyword, selectedCategoryId, stockCondition, displayedBookIds, pageIndex, pageSize, api, activeWarehouseId]);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  // Track Inline price edit (rowId: productId, hoặc "productId:mãĐơnVị" với dòng đơn vị quy đổi)
  const handlePriceChange = (row: PriceBookMatrixItem, bookId: number, value: number | null) => {
    const key = `${rowIdOf(row)}_${bookId}`;
    if (!editVersions.current.has(bookId)) {
      editVersions.current.set(bookId, priceBooks.find(b => b.priceBookId === bookId)?.updatedAt ?? null);
    }
    editedCosts.current.set(key, row.costPrice);
    setEditedPrices(prev => ({ ...prev, [key]: value }));
  };

  // Save Inline Edits
  const handleSavePrices = async () => {
    const keys = Object.keys(editedPrices);
    if (keys.length === 0) return;

    for (const k of keys) {
      const price = editedPrices[k];
      if (price === null) {
        api.warning({ title: 'Vui lòng nhập đơn giá. Nếu bán với giá 0, hãy nhập số 0.' });
        priceInputRefs.current.get(k)?.focus();
        return;
      }
      if (!Number.isSafeInteger(price) || price < 0 || price > MAX_PRICE_BOOK_PRICE) {
        api.warning({
          title: 'Đơn giá không hợp lệ',
          description: `Đơn giá phải từ 0 đến ${MAX_PRICE_BOOK_PRICE.toLocaleString('vi-VN')} đ.`,
        });
        return;
      }
    }

    const risky = keys.filter(k => editedPrices[k] === 0 || editedPrices[k]! < (editedCosts.current.get(k) ?? 0));
    if (risky.length && !window.confirm(`Có ${risky.length} đơn giá bằng 0 hoặc thấp hơn giá vốn. Bạn vẫn muốn lưu?`)) return;
    setSavingPrices(true);
    try {
      // Group by priceBookId
      const grouped: Record<number, UpdateProductPriceItemPayload[]> = {};
      for (const k of keys) {
        const sep = k.lastIndexOf('_');
        const [prodIdStr, unitCode] = k.slice(0, sep).split(':');
        const prodId = Number(prodIdStr);
        const bookId = Number(k.slice(sep + 1));
        if (!grouped[bookId]) grouped[bookId] = [];
        grouped[bookId].push(
          unitCode ? { productId: prodId, price: editedPrices[k]!, unitCode } : { productId: prodId, price: editedPrices[k]! }
        );
      }

      await priceBookService.savePriceBatch(
        Object.entries(grouped).map(([id, items]) => ({ priceBookId: Number(id), expectedUpdatedAt: editVersions.current.get(Number(id)), items }))
      );

      // Đồng bộ vào localStorage để màn hình Danh mục hàng hóa cập nhật giá bán mới tức thì
      try {
        const defaultBook = priceBooks.find(b => b.isDefault) || priceBooks[0];
        const defaultBookId = defaultBook?.priceBookId;
        const storedStr = localStorage.getItem('stockflow_goods_catalog_v1');
        if (storedStr && defaultBookId) {
          const items = JSON.parse(storedStr);
          if (Array.isArray(items)) {
            let changed = false;
            items.forEach((it: { productId?: number; id?: number; standardPrice?: number }) => {
              const k = `${it.productId || it.id}_${defaultBookId}`;
              if (editedPrices[k] != null) {
                it.standardPrice = editedPrices[k];
                changed = true;
              }
            });
            if (changed) {
              localStorage.setItem('stockflow_goods_catalog_v1', JSON.stringify(items));
            }
          }
        }
      } catch (err) {
        console.warn('Lỗi đồng bộ giá vào localStorage:', err);
      }

      // Bắn event để các tab hoặc màn hình khác cập nhật
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('stockflow:prices_updated'));
      }

      api.success({
        title: 'Lưu thành công',
        description: `Đã cập nhật đơn giá và tự động tính toán lại các bảng giá liên kết theo công thức.`,
      });

      editVersions.current.clear();
      editedCosts.current.clear();
      setEditedPrices({});
      await Promise.all([loadPriceBooks(), loadMatrix()]);
    } catch (err: unknown) {
      api.error({
        title: 'Lỗi lưu giá',
        description: err instanceof Error && err.message ? err.message : 'Không thể lưu các thay đổi giá. Vui lòng thử lại.',
      });
    } finally {
      setSavingPrices(false);
    }
  };

  // Thêm tất cả hàng hóa vào bảng giá tùy biến
  const handleAddAllProducts = async () => {
    if (!activeCustomBook) return;
    setLoading(true);
    try {
      await priceBookService.applyFormula(activeCustomBook.priceBookId, { allProducts: true });
      api.success({
        title: 'Cập nhật thành công',
        description: `Đã thêm tất cả hàng hóa vào bảng giá "${activeCustomBook.priceBookName}".`,
      });
      await loadPriceBooks();
      await loadMatrix();
    } catch {
      api.error({
        title: 'Lỗi',
        description: 'Không thể thêm hàng hóa vào bảng giá.',
      });
    } finally {
      setLoading(false);
    }
  };

  // Thêm theo nhóm hàng đã chọn vào bảng giá tùy biến
  const handleConfirmAddCategories = async (catIds: number[]) => {
    if (!activeCustomBook || catIds.length === 0) return;
    setLoading(true);
    try {
      await priceBookService.applyFormula(activeCustomBook.priceBookId, { categoryIds: catIds });
      api.success({
        title: 'Cập nhật dữ liệu thành công',
        description: `Đã thêm các nhóm hàng vào bảng giá "${activeCustomBook.priceBookName}".`,
      });
      await loadPriceBooks();
      await loadMatrix();
    } catch {
      api.error({
        title: 'Lỗi',
        description: 'Không thể thêm nhóm hàng vào bảng giá.',
      });
    } finally {
      setLoading(false);
    }
  };

  // Apply Formula for selected price books
  const handleApplyFormulaForActiveBook = async (bookId: number) => {
    const targetBook = priceBooks.find(b => b.priceBookId === bookId);
    if (!targetBook?.formulaBaseType) {
      api.warning({
        title: 'Chưa cấu hình công thức',
        description: `Bảng giá "${targetBook?.priceBookName}" chưa có công thức giá tự động. Vui lòng chỉnh sửa bảng giá để thiết lập.`,
      });
      return;
    }

    try {
      await priceBookService.applyFormula(bookId);
      api.success({
        title: 'Áp dụng công thức thành công',
        description: `Đã tính toán và cập nhật lại toàn bộ giá cho bảng giá "${targetBook.priceBookName}".`,
      });
      loadMatrix();
    } catch {
      api.error({
        title: 'Lỗi tính giá',
        description: 'Có lỗi xảy ra khi áp dụng công thức giá.',
      });
    }
  };

  // Delete Price Book
  const handleDeletePriceBook = async (id: number) => {
    const target = priceBooks.find(b => b.priceBookId === id);
    if (!target) return;
    if (target.isDefault) {
      api.error({
        title: 'Không thể xóa',
        description: 'Không thể xóa Bảng giá chung mặc định của hệ thống.',
      });
      return;
    }

    if (!window.confirm(`Bạn có chắc chắn muốn xóa bảng giá "${target.priceBookName}" không? Thao tác này không thể hoàn tác.`)) {
      return;
    }

    try {
      await priceBookService.deletePriceBook(id);
      api.success({
        title: 'Đã xóa bảng giá',
        description: `Bảng giá "${target.priceBookName}" đã được xóa thành công.`,
      });

      setIsModalOpen(false);
      setEditingPriceBook(null);

      setSelectedPriceBookIds(prev => prev.filter(x => x !== id));
      await loadPriceBooks();
      await loadMatrix();
    } catch (err) {
      api.error({
        title: 'Lỗi xóa bảng giá',
        description: err instanceof Error && err.message ? err.message : 'Không thể xóa bảng giá này. Vui lòng thử lại.',
      });
    }
  };

  // Construct Ant Design Table Columns
  const columns: ColumnsType<PriceBookMatrixItem> = useMemo(() => {
    const baseCols: ColumnsType<PriceBookMatrixItem> = [
      {
        title: 'Mã hàng',
        dataIndex: 'productCode',
        key: 'productCode',
        width: 120,
        fixed: 'left',
        render: (code: string, record: PriceBookMatrixItem) => (
          <ProductCodeLink code={code} productId={record.productId} className="font-mono text-xs font-semibold" />
        ),
      },
      {
        title: 'Tên hàng hóa',
        dataIndex: 'productName',
        key: 'productName',
        width: 260,
        ellipsis: true,
        render: (name: string, record) => (
          <div>
            <div className="font-medium text-slate-800 text-xs">{name}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{record.categoryName}</div>
          </div>
        ),
      },
      {
        title: 'ĐVT',
        dataIndex: 'unitName',
        key: 'unitName',
        width: 70,
        align: 'center',
        render: (u: string) => <span className="text-xs text-slate-600">{u}</span>,
      },
      {
        title: 'Giá vốn',
        dataIndex: 'costPrice',
        key: 'costPrice',
        width: 120,
        align: 'right',
        render: (val: number) => (
          <span className="text-xs font-medium text-slate-700">{val === undefined || val === null ? '—' : `${formatCost(val)} ₫`}</span>
        ),
      },
    ];

    // Dynamic columns for each displayed Price Book (luôn đảm bảo Bảng giá chung ở đầu nếu có bảng giá được chọn)
    displayedBookIds.forEach(bookId => {
      const book = priceBooks.find(b => b.priceBookId === bookId);
      const bookName = book?.priceBookName ?? `Bảng giá #${bookId}`;
      const isDefaultBook = book?.isDefault === true || bookId === defaultBookId;

      baseCols.push({
        title: (
          <div className="flex items-center justify-between gap-1.5 w-full select-none">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold text-[#0071BA] text-xs whitespace-nowrap">
                {bookName}
              </span>
              {isDefaultBook ? (
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0071BA] border border-blue-200 whitespace-nowrap">
                  Giá chung
                </span>
              ) : book?.formulaOperator && book?.formulaValue ? (
                <span
                  className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200 whitespace-nowrap"
                  title={`Công thức: ${book.formulaOperator} ${book.formulaValue}${book.formulaUnit === 'PERCENT' ? '%' : '₫'}`}
                >
                  {book.formulaOperator}{book.formulaValue}{book.formulaUnit === 'PERCENT' ? '%' : '₫'}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-0.5 shrink-0 opacity-70 hover:opacity-100">
              {book?.formulaBaseType && (
                <button
                  type="button"
                  title="Tính toán lại theo công thức"
                  onClick={() => handleApplyFormulaForActiveBook(bookId)}
                  className="p-1 hover:text-[#0071BA] text-slate-400 rounded hover:bg-blue-50 transition cursor-pointer"
                >
                  <CalculatorOutlined style={{ fontSize: 12 }} />
                </button>
              )}
              <button
                type="button"
                title="Chỉnh sửa bảng giá này"
                onClick={() => {
                  setEditingPriceBook(book || null);
                  setIsModalOpen(true);
                }}
                className="p-1 hover:text-[#0071BA] text-slate-400 rounded hover:bg-blue-50 transition cursor-pointer"
              >
                <SettingOutlined style={{ fontSize: 12 }} />
              </button>
              {!isDefaultBook && (
                <button
                  type="button"
                  title="Xóa bảng giá này"
                  onClick={() => handleDeletePriceBook(bookId)}
                  className="p-1 hover:text-rose-600 text-slate-400 rounded hover:bg-rose-50 transition cursor-pointer"
                >
                  <DeleteOutlined style={{ fontSize: 12 }} />
                </button>
              )}
            </div>
          </div>
        ),
        key: `price_book_${bookId}`,
        width: 220,
        align: 'right',
        render: (_, record) => {
          const rowId = rowIdOf(record);
          // Dòng đơn vị quy đổi ở bảng giá khác Bảng giá chung: giá = giá bán của đơn vị (sửa ở Bảng giá chung),
          // chưa thiết lập thì giá đơn vị cơ bản × quy đổi — giống màn Bán hàng
          if (record.unitCode && !isDefaultBook) {
            return (
              <div
                className="h-8 w-full rounded border border-slate-200 bg-slate-50/90 px-2.5 flex items-center justify-end text-xs font-semibold text-slate-600 cursor-not-allowed"
                title="Giá theo đơn vị quy đổi lấy từ giá bán của đơn vị ở Bảng giá chung"
              >
                <span>{currencyFormatter.format(record.prices[bookId] ?? 0)} ₫</span>
              </div>
            );
          }
          const isAutoUpdate = !isDefaultBook && Boolean(book?.formulaBaseType);

          // 1. Nếu đang BẬT "Tự động cập nhật theo giá chung" (isAutoUpdate = true):
          // Giá tự động tính theo công thức từ Bảng giá chung, CHƯA ĐƯỢC PHÉP SỬA TRỰC TIẾP
          if (isAutoUpdate) {
            // Use the saved result unless its source has a pending inline edit.
            const sourceId = book?.formulaBaseType === 'PRICE_BOOK'
              ? book.formulaBasePriceBookId
              : book?.formulaBaseType === 'STANDARD' ? defaultBookId : null;
            const sourceEdit = sourceId ? editedPrices[`${record.productId}_${sourceId}`] : null;
            let computedPrice = record.prices[bookId] ?? 0;
            if (sourceEdit != null && book) {
              const value = book.formulaValue ?? 0;
              const delta = book.formulaUnit === 'PERCENT' ? sourceEdit * (value / 100) : value;
              computedPrice = Math.max(0, Math.round(book.formulaOperator === '-' ? sourceEdit - delta : sourceEdit + delta));
            }

            const isLoss = !isDefaultBook && record.costPrice > 0 && computedPrice > 0 && computedPrice < record.costPrice;

            return (
              <div
                className={`h-8 w-full rounded border px-2.5 flex items-center justify-end text-right text-xs font-semibold select-all cursor-not-allowed group/locked ${
                  isLoss
                    ? 'border-rose-300 bg-rose-50/80 text-rose-600 font-bold'
                    : 'border-slate-200 bg-slate-50/90 text-slate-600'
                }`}
                title={
                  isLoss
                    ? `Cảnh báo bán lỗ: Giá bán (${currencyFormatter.format(computedPrice)} ₫) thấp hơn giá vốn (${currencyFormatter.format(record.costPrice)} ₫)`
                    : 'Bảng giá đang tự động cập nhật theo Bảng giá chung. Bấm vào biểu tượng ⚙️ ở tiêu đề cột để tắt tự động cập nhật nếu muốn sửa giá tay.'
                }
              >
                <span>{currencyFormatter.format(computedPrice)} ₫</span>
              </div>
            );
          }

          // 2. Nếu là Bảng giá chung hoặc ĐÃ TẮT tự động cập nhật:
          // ĐƯỢC PHÉP CHỈNH SỬA TRỰC TIẾP!
          const editKey = `${rowId}_${bookId}`;
          const isEdited = editKey in editedPrices;
          const blank = editedPrices[editKey] === null;
          const currentVal = editedPrices[editKey] ?? record.prices[bookId] ?? 0;
          const isLoss = !isDefaultBook && record.costPrice > 0 && currentVal > 0 && currentVal < record.costPrice;
          const isOverLimit = currentVal > MAX_PRICE_BOOK_PRICE;
          const isPopoverOpen = formulaPopoverCell?.productId === record.productId && formulaPopoverCell?.bookId === bookId;
          const isFocused = focusedCell === editKey;

          return (
            <Popover
              open={!isDefaultBook && isPopoverOpen}
              onOpenChange={visible => {
                if (!visible) setFormulaPopoverCell(null);
              }}
              trigger="click"
              placement="bottomRight"
              destroyOnHidden
              styles={{ container: { padding: 0 } }}
              getPopupContainer={() => document.body}
              content={
                !isDefaultBook && isPopoverOpen && book ? (
                  <InlineFormulaPopover
                    isOpen={isPopoverOpen}
                    onClose={() => setFormulaPopoverCell(null)}
                    product={record}
                    priceBook={book}
                    existingPriceBooks={priceBooks}
                    totalCount={totalCount}
                    onApplySingle={newPrice => {
                      handlePriceChange(record, bookId, newPrice);
                    }}
                    onApplyAll={async formula => {
                      await priceBookService.updatePriceBook(bookId, {
                        ...book,
                        ...formula,
                        recalculateFormula: true,
                      });
                      api.success({
                        title: 'Áp dụng công thức thành công',
                        description: `Đã cập nhật công thức và tính lại giá cho các hàng hóa trong "${book.priceBookName}".`,
                      });
                      await loadPriceBooks();
                      await loadMatrix();
                    }}
                  />
                ) : null
              }
            >
              <div className="relative">
                <Tooltip
                  open={!isDefaultBook && isFocused && !isPopoverOpen}
                  placement="bottomRight"
                  getPopupContainer={() => document.body}
                  color="#0f172a"
                  title={
                    <div className="flex items-center gap-1.5 py-0.5 text-xs text-white">
                      {isLoss && (
                        <span className="rounded bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider">
                          Bán lỗ
                        </span>
                      )}
                      <span>Hoặc sử dụng</span>
                      <button
                        type="button"
                        onMouseDown={e => {
                          e.preventDefault();
                          e.stopPropagation();
                          setFormulaPopoverCell({ productId: record.productId, bookId });
                        }}
                        className="font-bold text-sky-400 hover:text-sky-300 underline cursor-pointer"
                      >
                        Công thức
                      </button>
                    </div>
                  }
                >
                  <input
                    ref={el => {
                      if (el) priceInputRefs.current.set(editKey, el);
                      else priceInputRefs.current.delete(editKey);
                    }}
                    type="text"
                    value={blank ? '' : currencyFormatter.format(currentVal)}
                    disabled={savingPrices}
                    aria-invalid={blank || isOverLimit}
                    onPaste={e => {
                      if (!isVndInput(e.clipboardData.getData('text'))) {
                        e.preventDefault();
                        api.warning({ title: 'Đơn giá phải là số nguyên không âm, ví dụ 100.000.' });
                      }
                    }}
                    onBeforeInput={e => {
                      const data = (e.nativeEvent as InputEvent).data;
                      if (data && /[^0-9]/.test(data) && (e.nativeEvent as InputEvent).inputType === 'insertText') e.preventDefault();
                    }}
                    onFocus={() => setFocusedCell(editKey)}
                    onBlur={() => setTimeout(() => setFocusedCell(prev => prev === editKey ? null : prev), 250)}
                    onChange={e => {
                      // Chặn ký tự ngay lúc gõ nếu vượt mốc đơn giá 10^12
                      if (!e.target.value) return handlePriceChange(record, bookId, null);
                      if (/[^0-9.]/.test(e.target.value)) return;
                      const result = guardUnitPriceKeystroke(e.target, currentVal, MAX_UNIT_PRICE_DIGITS);
                      if (!result) return; // bị chặn, DOM đã tự khôi phục, không đổi state
                      pricePendingCaret.current.set(editKey, result.digitsBeforeCaret);
                      handlePriceChange(record, bookId, result.numericValue);
                    }}
                    className={`h-8 w-full rounded border px-2.5 text-right text-xs font-semibold outline-none transition ${
                      blank || isOverLimit
                        ? 'border-rose-500 bg-rose-50 text-rose-700 font-bold ring-1 ring-rose-400 focus:border-rose-600 focus:ring-rose-300'
                        : isLoss
                        ? 'border-rose-400 bg-rose-50 text-rose-600 font-bold ring-1 ring-rose-300 focus:border-rose-500 focus:ring-rose-200'
                        : isEdited
                        ? 'border-emerald-500 bg-emerald-50/50 text-emerald-800 ring-1 ring-emerald-300'
                        : 'border-slate-300 bg-white text-slate-800 focus:border-[#0071BA] focus:ring-1 focus:ring-blue-100 hover:border-slate-400'
                    }`}
                    placeholder="0"
                    title={
                      isOverLimit
                        ? `Đơn giá không được vượt quá ${MAX_PRICE_BOOK_PRICE.toLocaleString('vi-VN')} đ.`
                        : isLoss
                        ? `Cảnh báo bán lỗ: Giá bán (${currencyFormatter.format(currentVal)} ₫) thấp hơn giá vốn (${currencyFormatter.format(record.costPrice)} ₫)`
                        : undefined
                    }
                  />
                </Tooltip>
              </div>
            </Popover>
          );
        },
      });
    });

    return baseCols;
  }, [displayedBookIds, defaultBookId, priceBooks, savingPrices, api, editedPrices, formulaPopoverCell, focusedCell, totalCount]);

  const editedCount = Object.keys(editedPrices).length;

  // Giá hiển thị của 1 hàng trên 1 bảng giá (giống ô trên bảng): bảng tự động theo công thức thì tính lại từ giá chung / giá vốn
  const priceFor = (record: PriceBookMatrixItem, bookId: number): number => {
    const book = priceBooks.find(b => b.priceBookId === bookId);
    const isDefaultBook = book?.isDefault === true || bookId === defaultBookId;
    if (!isDefaultBook && book?.formulaBaseType && book.formulaOperator && book.formulaValue) {
      const base =
        book.formulaBaseType === 'COST' ? record.costPrice : defaultBookId ? (record.prices[defaultBookId] ?? 0) : 0;
      const delta = book.formulaUnit === 'PERCENT' ? base * (book.formulaValue / 100) : book.formulaValue;
      return Math.max(0, Math.round(book.formulaOperator === '-' ? base - delta : base + delta));
    }
    return record.prices[bookId] ?? 0;
  };

  // Xuất file Excel toàn bộ hàng hóa theo bộ lọc đang chọn (mọi trang), mỗi bảng giá 1 cột
  const handleExportExcel = async () => {
    if (displayedBookIds.length === 0) {
      api.warning({ title: 'Chưa chọn bảng giá', description: 'Vui lòng chọn ít nhất một bảng giá để xuất file.' });
      return;
    }
    setExporting(true);
    try {
      const all: PriceBookMatrixItem[] = [];
      for (let page = 1; page <= 200; page++) {
        const res = await priceBookService.getPriceMatrix({
          warehouseId: activeWarehouseId,
          search: searchKeyword.trim() || undefined,
          categoryId: selectedCategoryId ?? undefined,
          stockCondition,
          priceBookIds: displayedBookIds,
          page,
          pageSize: 100,
        });
        all.push(...res.items);
        if (all.length >= res.totalCount || res.items.length === 0) break;
      }
      const rows = all.map(it => {
        const row: Record<string, string | number> = {
          'Mã hàng': it.productCode,
          'Tên hàng': it.productName,
          'Nhóm hàng': it.categoryName,
          'ĐVT': it.unitName,
          'Giá vốn': Math.round(it.costPrice),
        };
        displayedBookIds.forEach(id => {
          const name = priceBooks.find(b => b.priceBookId === id)?.priceBookName ?? `Bảng giá #${id}`;
          row[name] = priceFor(it, id);
        });
        return row;
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'ThietLapGia');
      XLSX.writeFile(wb, `ThietLapGia_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch {
      api.error({ title: 'Lỗi xuất file', description: 'Không thể tải dữ liệu bảng giá để xuất file.' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col bg-transparent overflow-hidden text-[13px] text-[#15171a] font-sans">
      {contextHolder}

      {/* 1. Header: tiêu đề + tìm kiếm | + Bảng giá, Xuất file (giống Nhập hàng / Trả hàng nhập) */}
      <header className="min-h-12 bg-white/84 backdrop-blur-[2px] border-b border-slate-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0">
        <div className="flex items-center gap-4 flex-1 basis-[320px] min-w-[260px] max-w-xl">
          <h1 className="text-[20px] font-bold leading-7 tracking-tight whitespace-nowrap">Thiết lập giá</h1>
          <div className="relative flex-1">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#677484] pointer-events-none" />
            <input
              type="text"
              maxLength={255}
              value={searchKeyword}
              onChange={e => {
                setSearchKeyword(e.target.value);
                setPageIndex(1);
              }}
              placeholder="Theo mã, tên hàng hóa"
              className="w-full h-8 pl-8 pr-3 rounded-full bg-[#f7f8f9] border border-slate-200 text-[13px] placeholder-[#677484] focus:outline-none focus:border-[#0070f4] focus:bg-white transition"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {editedCount > 0 && (
            <button
              type="button"
              disabled={savingPrices}
              onClick={handleSavePrices}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-[8px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[13px] cursor-pointer disabled:opacity-60"
            >
              <Save size={14} />
              <span>{savingPrices ? 'Đang lưu...' : `Lưu thay đổi (${editedCount})`}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditingPriceBook(null);
              setIsModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white font-semibold text-[13px] shadow-xs transition cursor-pointer"
          >
            <Plus size={15} className="stroke-[2.5]" />
            <span>Bảng giá</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1 px-3 h-8 rounded-[8px] border border-slate-300 hover:bg-[#f7f8f9] font-medium text-[13px] bg-white cursor-pointer disabled:opacity-60"
          >
            <FileDown size={14} className="text-[#677484]" />
            <span>{exporting ? 'Đang xuất...' : 'Xuất file'}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* 2. Bộ lọc */}
      <PriceBookFilterSidebar
        priceBooks={priceBooks}
        selectedPriceBookIds={selectedPriceBookIds}
        onSelectPriceBooks={setSelectedPriceBookIds}
        onOpenCreateModal={() => {
          setEditingPriceBook(null);
          setIsModalOpen(true);
        }}
        onEditPriceBook={pb => {
          setEditingPriceBook(pb);
          setIsModalOpen(true);
        }}
        onDeletePriceBook={handleDeletePriceBook}
        categories={categories}
        selectedCategoryId={selectedCategoryId}
        onSelectCategory={id => {
          setSelectedCategoryId(id);
          setPageIndex(1);
        }}
        stockCondition={stockCondition}
        onSelectStockCondition={cond => {
          setStockCondition(cond);
          setPageIndex(1);
        }}
      />

      {/* 3. Bảng giá */}
      <main className="min-w-0 flex-1 flex flex-col bg-white/62 overflow-hidden">
        {activeCustomBook && (
          <div className="px-4 py-2 border-b border-slate-200 text-[12px] text-[#677484]">
            Đang xem bảng giá <strong className="text-[#15171a]">{activeCustomBook.priceBookName}</strong> ({totalCount} hàng hóa)
          </div>
        )}
        {/* Table Area */}
        <div className="flex-1 min-h-0 overflow-auto">
          <div>
            <Table<PriceBookMatrixItem>
              columns={columns}
              dataSource={displayedBookIds.length === 0 ? [] : matrixItems}
              rowKey={rowIdOf}
              loading={loading}
              locale={{
                emptyText: displayedBookIds.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center select-none">
                    <div className="w-24 h-24 rounded-full bg-blue-50/80 flex items-center justify-center mb-3">
                      <svg
                        className="w-12 h-12 text-[#0071BA]"
                        viewBox="0 0 48 48"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <rect x="8" y="14" width="32" height="24" rx="4" stroke="#0071BA" strokeWidth="2.5" fill="#e0f2fe" />
                        <path d="M8 24h10l3 5h14l3-5h2" stroke="#0071BA" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="white" />
                        <line x1="16" y1="19" x2="32" y2="19" stroke="#0071BA" strokeWidth="2.5" strokeLinecap="round" />
                      </svg>
                    </div>
                    <span className="text-sm font-semibold text-slate-800">Chưa có bảng giá</span>
                  </div>
                ) : activeCustomBook && matrixItems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center select-none">
                    <div className="w-24 h-24 rounded-full bg-blue-50/80 flex items-center justify-center mb-3">
                      <svg
                        className="w-12 h-12 text-[#0071BA]"
                        viewBox="0 0 48 48"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <rect x="8" y="14" width="32" height="24" rx="4" stroke="#0071BA" strokeWidth="2.5" fill="#e0f2fe" />
                        <path d="M8 24h10l3 5h14l3-5h2" stroke="#0071BA" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="white" />
                        <line x1="16" y1="19" x2="32" y2="19" stroke="#0071BA" strokeWidth="2.5" strokeLinecap="round" />
                      </svg>
                    </div>
                    <span className="text-sm font-bold text-slate-800 mb-1">
                      Chưa có hàng hóa trong bảng giá
                    </span>
                    <p className="text-xs text-slate-500 mb-4 max-w-sm">
                      Bạn có thể thêm hàng hóa cụ thể hoặc thêm nhanh theo nhóm hàng
                    </p>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleAddAllProducts}
                        className="h-8 px-4 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer shadow-2xs"
                      >
                        Thêm tất cả hàng hóa
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsAddCategoryModalOpen(true)}
                        className="h-8 px-4 rounded-md bg-[#0071BA] hover:bg-[#005f9d] text-xs font-semibold text-white transition cursor-pointer shadow-xs"
                      >
                        Thêm theo nhóm hàng
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="py-12 text-slate-400 text-xs">Không tìm thấy hàng hóa nào phù hợp</div>
                ),
              }}
              pagination={displayedBookIds.length === 0 ? false : {
                current: pageIndex,
                pageSize: pageSize,
                total: totalCount,
                showSizeChanger: true,
                pageSizeOptions: ['15', '20', '50', '100'],
                onChange: (page, pSize) => {
                  setPageIndex(page);
                  setPageSize(pSize);
                },
                showTotal: (total, range) => `${range[0]}-${range[1]} trong ${total} hàng hóa`,
              }}
              scroll={{ x: 'max-content' }}
              size="middle"
              className="stockflow-pricebooks-table"
            />
          </div>
        </div>
      </main>
      </div>

      {/* CREATE / EDIT PRICE BOOK MODAL – chỉ gắn khi mở, key theo bảng giá để mỗi lần mở là form mới */}
      {isModalOpen && (
      <CreatePriceBookModal
        key={editingPriceBook?.priceBookId ?? 'new'}
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingPriceBook(null);
        }}
        onSuccess={saved => {
          api.success({
            title: 'Thành công',
            description: `Bảng giá "${saved.priceBookName}" đã được lưu.`,
          });
          // Tự động chọn bảng giá mới này trên sidebar
          setSelectedPriceBookIds([saved.priceBookId]);
          loadPriceBooks();
          loadMatrix();
        }}
        onDelete={handleDeletePriceBook}
        editingPriceBook={editingPriceBook}
        existingPriceBooks={priceBooks}
      />
      )}

      {/* MODAL CHỌN NHÓM HÀNG VÀO BẢNG GIÁ */}
      <AddCategoryToPriceBookModal
        isOpen={isAddCategoryModalOpen}
        onClose={() => setIsAddCategoryModalOpen(false)}
        categories={categories}
        priceBookName={activeCustomBook?.priceBookName || ''}
        onConfirm={handleConfirmAddCategories}
      />
    </div>
  );
}
