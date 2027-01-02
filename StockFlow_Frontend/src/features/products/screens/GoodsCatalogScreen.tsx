// src/features/products/screens/GoodsCatalogScreen.tsx
// Màn hình Danh mục Hàng hóa & Tồn kho Master Data cho toàn bộ các Role trong hệ thống
// Hỗ trợ thiết kế Tạo hàng hóa StockFlow chuẩn với Đơn vị tính, Thuộc tính và Ma trận biến thể
// Hỗ trợ cả TỰ NHẬP (free text) và TỰ CHỌN (dropdown suggestions) cho tất cả các trường dữ liệu

import { logApiError } from '@/lib/api/client';
import MasterCodeInput from '@/components/MasterCodeInput';
import { masterCodeError } from '@/utils/masterCode';
import { tabSession } from '@/lib/auth/tabSession';
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { readDocumentLink, scrollToWhenReady } from '@/lib/navigation/documentLink';
import {
  Package,
  Boxes,
  Search,
  Filter,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Edit2,
  Trash2,
  Plus,
  ArrowUpRight,
  Layers,
  FileSpreadsheet,
  Printer,
  X,
  ShieldCheck,
  Warehouse,
  Clock,
  ChevronDown,
  ChevronUp,
  History,
  QrCode,
  Image as ImageIcon,
  Copy,
  Info,
  Check,
  Sliders,
  Camera,
  RefreshCw,
  Star,
  Minus,
  MoreHorizontal,
  ExternalLink,
  Store,
  ArrowDownToLine,
  Inbox,
} from 'lucide-react';
import { productService, type ProductCategoryItem, type ProductTextField } from '../services/goodsCatalogService';
import { EditCategoryModal } from '../components/catalog/EditCategoryModal';
import { adminService } from '@/features/admin/services/adminService';
import { WarehouseFacility } from '@/features/admin/types';
import { getActiveWarehouse, useActiveWarehouse, useAuthorizedWarehouses } from '@/lib/warehouse/useActiveWarehouse';
import ViewPriceBooksModal from '../components/ViewPriceBooksModal';
import GoodsExportModal from '../components/GoodsExportModal';
import GoodsExportDownloadDock from '../components/GoodsExportDownloadDock';
import GoodsImportModal from '../components/GoodsImportModal';
import { ImageLightbox } from '@/components/ImageLightbox';
import { ProductThumb } from '@/components/ProductThumb';
import { StockCardTab, type StockCardWarehouseOption } from '../components/StockCardTab';
import ProductFilterSidebar, {
  FilterSidebarState,
  INITIAL_FILTER_STATE,
} from '@/features/products/components/ProductFilterSidebar';
import { SlidersHorizontal, RotateCcw, Lock, Unlock } from 'lucide-react';
import { normalizeProductName, productNameError, barcodeError, combinationError, configError, dimensionUnits, rangeError, tooMany, weightFactors } from '../utils/productFormValidation';
import type { GoodsItem, GoodsVariantItem, GoodsUnitConversion, GoodsAttributeDef } from '../types/goodsCatalog';
import {
  calculateDaysUntilOutOfStock,
  STOCKFLOW_GOODS_STORAGE_KEY,
  formatRealDateTime,
  formatThousands,
  parseCleanNumber,
  parseQuantityNumber,
  getItemCreatedTime,
  parseDateToComparable,
} from '../components/catalog/goodsCatalogUtils';
import { CustomCombobox } from '../components/catalog/CustomCombobox';
import { SearchableCreatableSelect } from '../components/catalog/SearchableCreatableSelect';
import { QuickCreateCategoryModal } from '../components/catalog/QuickCreateCategoryModal';
import { QuickCreateLocationModal } from '../components/catalog/QuickCreateLocationModal';
import { EditOptionNameModal } from '../components/catalog/EditOptionNameModal';
import { QuickCreateBrandModal } from '../components/catalog/QuickCreateBrandModal';
import { GoodsCatalogPagination } from '../components/catalog/GoodsCatalogPagination';
import { CostScopeConfirmModal } from '../components/catalog/CostScopeConfirmModal';
import { formatCost, formatCostDraft, formatCostInputValue, readCostKeystroke, costCaretIndex, roundCost } from '@/lib/utils/cost';
import {
  attributeValueOf,
  buildCatalogEntries,
  buildVariantsJson,
  groupDisplayName,
  includesValue,
  splitSameTypeConfig,
  stripValueSuffix,
  uniqueValues,
  unitSuggestionsOf,
  type UnitSuggestion,
} from '../utils/sameTypeGroups';
import { MAX_UNIT_PRICE, MAX_UNIT_PRICE_DIGITS, MAX_QUANTITY, QUANTITY_DECIMALS, isVndInput, guardUnitPriceKeystroke, indexAfterNDigits } from '@/lib/utils/money';
import { DecimalInput } from '@/components/inputs/DecimalInput';

/** Hiển thị số lượng tồn: dấu chấm nghìn, phẩy thập phân, tối đa 2 số lẻ (vd 1.234,5) */
const formatStockQty = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: QUANTITY_DECIMALS });

// T19 lát 1: re-export để các file đang import từ màn hình này (GoodsItem...) không phải sửa.
export type { GoodsItem, GoodsVariantItem, GoodsUnitConversion, GoodsAttributeDef } from '../types/goodsCatalog';
export type { DaysUntilOutOfStockResult } from '../components/catalog/goodsCatalogUtils';
export {
  calculateDaysUntilOutOfStock,
  STOCKFLOW_GOODS_STORAGE_KEY,
  getNextProductCode,
  formatRealDateTime,
  formatThousands,
  parseCleanNumber,
  getItemCreatedTime,
} from '../components/catalog/goodsCatalogUtils';

interface GoodsCatalogScreenProps {
  onNavigate?: (screenId: string) => void;
  currentRole?: string;
}

/** Một dòng tab "Hàng hóa cùng loại": hàng trong nhóm + đơn vị quy đổi (null = chính hàng đó, chưa có đơn vị) */
interface SameTypeRow {
  key: string;
  product: GoodsItem;
  variant: GoodsVariantItem | null;
}

// Khung viền xanh của nhóm hàng cùng loại đang mở trong danh sách (vẽ bằng inset box-shadow trên ô bảng,
// vì viền của <tr>/<tbody> hiển thị không ổn định). Hàng con có thêm dải nhạt bên trái để thấy thụt vào trong nhóm.
const GROUP_EDGE_TOP_LEFT = 'shadow-[inset_2px_2px_0_#0070f4]';
const GROUP_EDGE_TOP = 'shadow-[inset_0_2px_0_#0070f4]';
const GROUP_EDGE_TOP_RIGHT = 'shadow-[inset_-2px_2px_0_#0070f4]';
const GROUP_CHILD_FIRST = 'shadow-[inset_2px_0_0_#0070f4,inset_18px_0_0_#eaf3ff]';
const GROUP_EDGE_RIGHT = 'shadow-[inset_-2px_0_0_#0070f4]';
const GROUP_EDGE_SIDES = 'shadow-[inset_2px_0_0_#0070f4,inset_-2px_0_0_#0070f4]';
const GROUP_EDGE_BOTTOM = 'shadow-[inset_2px_0_0_#0070f4,inset_-2px_0_0_#0070f4,inset_0_-2px_0_#0070f4]';

/** Số tăng dần làm id tạm cho dòng hàng cùng loại mới sinh trong modal (không đọc giờ hệ thống trong component) */
let variantStampSeq = 0;
function nextVariantStamp(): number {
  variantStampSeq += 1;
  return variantStampSeq;
}

/** Tổng tồn mọi kho của hàng (theo tồn từng kho lấy từ DB, không có thì tồn tổng) */
function totalStockOf(item: GoodsItem): number {
  const byWh = item.stockByWarehouse ?? [];
  return byWh.length > 0 ? byWh.reduce((s, w) => s + (Number(w.actualStock) || 0), 0) : Number(item.stockQuantity) || 0;
}

/** Gom tên (thương hiệu, ĐVT, thuộc tính...) lấy từ dữ liệu thật: bỏ trống, bỏ khoảng trắng thừa, không phân biệt hoa thường */
function uniqueNames(names: (string | undefined | null)[]): string[] {
  const byKey = new Map<string, string>();
  names.forEach((n) => {
    const trimmed = (n ?? '').trim().replace(/\s+/g, ' ');
    if (trimmed && !byKey.has(trimmed.toLowerCase())) byKey.set(trimmed.toLowerCase(), trimmed);
  });
  return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'vi'));
}

/** Dữ liệu để mở modal Thiết lập ĐVT & thuộc tính cho một hàng hóa */
interface ConfigModalSource {
  units: GoodsUnitConversion[];
  attributes: GoodsAttributeDef[];
  variants: GoodsVariantItem[];
  cost: number;
  price: number;
  stock: number;
  code: string;
  uom: string;
  /** Hàng đang sửa (để biết các hàng cùng nhóm); không có = hàng đang tạo mới */
  item?: GoodsItem;
}

/**
 * Bỏ các đơn vị (khác đơn vị cơ bản) không còn dòng hàng cùng loại nào.
 * Chỉ áp dụng khi đã có danh sách hàng cùng loại; hàng chưa thiết lập thì giữ nguyên.
 */
function pruneUnitsWithoutVariants(units: GoodsUnitConversion[], variants: GoodsVariantItem[]): GoodsUnitConversion[] {
  if (variants.length === 0) return units;
  return units.filter((u) => u.isBase || variants.some((v) => v.unitName === u.name));
}

/**
 * Vế phải công thức quy đổi để hiển thị: "10 túi" nếu đơn vị được đặt theo đơn vị khác (và đơn vị đó còn),
 * ngược lại "100 chùm" theo đơn vị cơ bản như bình thường.
 */
function unitRateLabel(u: GoodsUnitConversion, units: GoodsUnitConversion[], baseName: string): string {
  if (u.refUnitName && u.refRate && units.some((x) => x.name === u.refUnitName)) {
    return `${u.refRate.toLocaleString('vi-VN')} ${u.refUnitName}`;
  }
  return `${u.conversionRate.toLocaleString('vi-VN')} ${baseName}`;
}

/** Đơn vị, thuộc tính, hàng cùng loại gửi lên API (lưu trong variants_json của hàng hóa) */
function toApiUnitConfig(units: GoodsUnitConversion[], attributes: GoodsAttributeDef[], variants: GoodsVariantItem[]) {
  return {
    units: units.map((u) => ({
      name: u.name,
      conversionRate: u.conversionRate,
      isBase: u.isBase,
      isDirectSale: u.isDirectSale ?? true,
      refUnitName: u.refUnitName,
      refRate: u.refRate,
    })),
    attributes: attributes.map((a) => ({ name: a.name, values: a.values })),
    variants: variants.map((v) => ({
      attributeValue: v.attributeValue,
      unitName: v.unitName,
      conversionRate: v.conversionRate,
      code: v.code,
      barcode: v.barcode,
      costPrice: v.costPrice,
      salePrice: v.salePrice,
      stock: v.stock,
    })),
  };
}

// currentRole (prop) giữ lại cho nơi gọi nhưng không còn dùng: màn không gán cứng quyền theo vai trò
// (quyền do Phân quyền chức năng + backend quyết định)
export const GoodsCatalogScreen: React.FC<GoodsCatalogScreenProps> = ({
  onNavigate,
}) => {

  const [goods, setGoods] = useState<GoodsItem[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(STOCKFLOW_GOODS_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            // Sắp xếp hàng hóa mới tạo sau luôn ở trên cùng (ID lớn hơn / mới hơn ở trên)
            parsed.sort((a: any, b: any) => {
              const numA = a.productId || (Number(a.id) ? Number(a.id) : 0);
              const numB = b.productId || (Number(b.id) ? Number(b.id) : 0);
              if (numA !== numB) return numB - numA;
              return (b.id || '').localeCompare(a.id || '');
            });
            return parsed;
          }
        }
      } catch {}
    }
    // Chưa có bản lưu: để trống chờ tải từ DB, không hiện hàng mẫu (dữ liệu giả không dùng trên màn hình thật)
    return [];
  });
  // Link mở thẳng 1 hàng hóa (?code=SP...&id=..., VD bấm mã hàng trong phiếu nhập / chuyển / kiểm kho...)
  const searchParams = useSearchParams();
  const [productLink] = useState(() => readDocumentLink(searchParams));
  // Link chỉ có mã (không có id): mở chi tiết sau khi tải xong danh sách hàng
  const pendingProductCodeRef = useRef<string | null>(productLink && !productLink.id ? productLink.code : null);
  const [search, setSearch] = useState(() => productLink?.code ?? '');
  // Dropdown gợi ý hàng hóa dưới ô tìm kiếm (giống ô tìm hàng của form chuyển hàng / nhập hàng)
  const [showSearchSuggest, setShowSearchSuggest] = useState(false);
  const [suggestActiveIdx, setSuggestActiveIdx] = useState(0);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'LOW_STOCK' | 'STARRED'>('ALL');

  // Phân trang danh mục hàng hóa chuẩn mẫu (15 dòng/trang, điều hướng |<< < [1] > >>|)
  const [pageSize, setPageSize] = useState<number>(15);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageInput, setPageInput] = useState<string>('1');
  const [dbReloadTrigger, setDbReloadTrigger] = useState<number>(0);

  // Bộ lọc bên trái nâng cao kiểu StockFlow (Ảnh 2 & 3)
  // Mở từ link (bấm mã hàng ở phiếu / hóa đơn / đơn đặt): bỏ lọc "đang kinh doanh" để hàng đã ngừng kinh doanh vẫn hiện
  const [filterSidebarState, setFilterSidebarState] = useState<FilterSidebarState>(() =>
    productLink ? { ...INITIAL_FILTER_STATE, businessStatus: 'all' } : INITIAL_FILTER_STATE
  );
  const [isFilterSidebarCollapsed, setIsFilterSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('stockflow_goods_filter_collapsed');
        if (stored !== null) return stored === 'true';
      } catch {}
    }
    return false; // Mặc định mở rộng để thấy ngay bộ lọc như ảnh 2 & 3
  });

  const handleToggleSidebar = () => {
    setIsFilterSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('stockflow_goods_filter_collapsed', String(next));
      } catch {}
      return next;
    });
  };

  const handleResetSidebarFilters = () => {
    setFilterSidebarState(INITIAL_FILTER_STATE);
    showToast('Đã đặt lại tất cả bộ lọc');
  };

  // Đếm số lượng tiêu chí lọc nâng cao đang áp dụng
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (filterSidebarState.category || (filterSidebarState.categories?.length ?? 0) > 0) count++;
    if (filterSidebarState.stockCriteria !== 'all') count++;
    if (filterSidebarState.expectedOutOfStockType !== 'all' || (filterSidebarState.expectedOutOfStockPeriod && filterSidebarState.expectedOutOfStockPeriod !== 'Toàn thời gian')) count++;
    if (filterSidebarState.createdDateType !== 'all' || (filterSidebarState.createdPeriod && filterSidebarState.createdPeriod !== 'Toàn thời gian')) count++;
    if (Object.values(filterSidebarState.attrValues ?? {}).some((v) => v.trim())) count++;
    if ((filterSidebarState.suppliers?.length ?? 0) > 0 || filterSidebarState.supplier?.trim()) count++;
    if ((filterSidebarState.locations?.length ?? 0) > 0 || filterSidebarState.location?.trim()) count++;
    if (filterSidebarState.directSale !== 'all') count++;
    if (filterSidebarState.businessStatus !== 'active') count++; // mặc định = đang kinh doanh
    return count;
  }, [filterSidebarState]);

  // Danh sách các danh mục, nhà cung cấp, vị trí trích xuất tự động từ dữ liệu thực
  // Quản lý danh mục & thương hiệu bổ sung linh hoạt
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [customBrands, setCustomBrands] = useState<string[]>([]);
  const [isQuickCategoryModalOpen, setIsQuickCategoryModalOpen] = useState(false);
  const [isQuickBrandModalOpen, setIsQuickBrandModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [newBrandName, setNewBrandName] = useState('');

  // Nhóm hàng thật trong DB (có id) → nút sửa / xóa ở bộ lọc Nhóm hàng
  const [dbCategories, setDbCategories] = useState<ProductCategoryItem[]>([]);
  const [categoriesReloadTick, setCategoriesReloadTick] = useState(0);
  const [editingCategory, setEditingCategory] = useState<ProductCategoryItem | null>(null);

  const handleOpenEditCategory = (name: string) => {
    const cat = dbCategories.find((c) => c.categoryName.trim().toLowerCase() === name.trim().toLowerCase());
    if (cat) setEditingCategory(cat);
  };

  /** Sau khi đổi tên / xóa nhóm: bỏ tên cũ khỏi danh sách + bộ lọc, tải lại nhóm và hàng hóa (tên nhóm trên từng hàng) */
  const handleCategoryChanged = (oldName: string, newName: string | null) => {
    const same = (a: string) => a.trim().toLowerCase() === oldName.trim().toLowerCase();
    setCustomCategories((prev) => {
      const kept = prev.filter((c) => !same(c));
      return newName ? Array.from(new Set([...kept, newName])) : kept;
    });
    setFilterSidebarState((prev) => {
      const picked = prev.categories ?? [];
      if (!picked.some(same)) return prev;
      const next = picked.filter((c) => !same(c)).concat(newName ? [newName] : []);
      return { ...prev, categories: next, category: next.length === 1 ? next[0] : undefined };
    });
    setEditingCategory(null);
    setCategoriesReloadTick((t) => t + 1);
    setProductsReloadTick((t) => t + 1);
  };

  // Tải danh mục hiện có từ backend database
  useEffect(() => {
    productService.getCategories().then((cats) => {
      if (Array.isArray(cats)) {
        setDbCategories(cats);
        const names = cats.map((c) => c.categoryName).filter(Boolean);
        if (names.length > 0) setCustomCategories((prev) => Array.from(new Set([...prev, ...names])));
      }
    }).catch(() => {});
  }, [dbReloadTrigger, categoriesReloadTick]);

  // Chỉ nhóm hàng thật: nhóm trong DB + nhóm đang gắn trên hàng hóa. Không thêm danh sách gợi ý viết cứng
  // (trước đây "Nẹp trang trí", "Bánh kẹo & Nước ngọt"... luôn hiện với số 0, không sửa / xóa được) và không
  // thêm loại hàng (Thành phẩm / Nguyên vật liệu – đã có bộ lọc "Loại hàng" riêng).
  const categoriesList = useMemo(() => {
    const set = new Set<string>();
    goods.forEach((g) => {
      if (g.subCategory) set.add(g.subCategory);
    });
    customCategories.forEach((c) => set.add(c));
    return Array.from(set).filter(Boolean);
  }, [goods, customCategories]);

  // Chỉ thương hiệu đang gán cho hàng hóa (+ thương hiệu vừa tạo nhanh); không thêm danh sách mẫu viết cứng
  const brandsList = useMemo(
    () => uniqueNames([...goods.map((g) => g.brand), ...customBrands]),
    [goods, customBrands]
  );

  // Gợi ý ĐVT: các đơn vị đang dùng trên hàng hóa (đơn vị cơ bản + đơn vị quy đổi); ô vẫn cho gõ tự do
  const uomOptions = useMemo(
    () => uniqueNames(goods.flatMap((g) => [g.uom, ...(g.units ?? []).map((u) => u.name)])),
    [goods]
  );

  // Tên thuộc tính đang dùng trên hàng hóa (VD MÀU SẮC, SIZE): gợi ý khi thiết lập thuộc tính + ô lọc ở bộ lọc
  const attributeNames = useMemo(
    () => uniqueNames(goods.flatMap((g) => (g.attributes ?? []).map((a) => a.name))),
    [goods]
  );

  // NCC lấy từ các phiếu nhập đã hoàn thành (trường chỉ đọc, dạng "NCC A, NCC B")
  const suppliersList = useMemo(() => {
    const set = new Set<string>();
    goods.forEach((g) => {
      (g.supplier || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .forEach((x) => set.add(x));
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [goods]);

  // Quản lý vị trí kho tùy chỉnh
  const [customLocations, setCustomLocations] = useState<string[]>([]);
  const [isQuickLocationModalOpen, setIsQuickLocationModalOpen] = useState(false);
  const [newLocationName, setNewLocationName] = useState('');

  // Chỉ lấy vị trí thật đang gán cho hàng hóa (+ vị trí vừa tạo nhanh chưa lưu); gộp các cách viết hoa/thường khác nhau
  const locationsList = useMemo(() => {
    const byKey = new Map<string, string>();
    const add = (name?: string) => {
      const trimmed = (name ?? '').trim().replace(/\s+/g, ' ');
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, trimmed);
    };
    goods.forEach((g) => add(g.locationName));
    customLocations.forEach(add);
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [goods, customLocations]);

  // Sửa / xóa một vị trí hoặc thương hiệu (bút chì trong ô chọn) – đều là ô chữ trên hàng hóa, không có bảng riêng
  const [editingTextValue, setEditingTextValue] = useState<{ field: ProductTextField; name: string } | null>(null);

  // Thống kê số lượng sản phẩm theo từng nhóm hàng (Ảnh 1)
  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = {};
    goods.forEach((g) => {
      const cat = g.subCategory || g.category;
      if (cat) {
        map[cat] = (map[cat] || 0) + 1;
      }
    });
    return map;
  }, [goods]);
  // Số hiện cạnh từng nhóm ở bộ lọc: chỉ đếm hàng đúng trạng thái đang lọc (mặc định: đang kinh doanh),
  // để số trên nhóm khớp số dòng hiện ra khi chọn nhóm. categoryCounts (đếm cả hàng ngừng kinh doanh) giữ cho hộp Sửa nhóm.
  const { businessStatus } = filterSidebarState;
  const categoryCountsByStatus = useMemo(() => {
    const map: Record<string, number> = {};
    goods.forEach((g) => {
      if (businessStatus === 'active' && g.status !== 'ACTIVE') return;
      if (businessStatus === 'inactive' && g.status !== 'DISCONTINUED') return;
      const cat = g.subCategory || g.category;
      if (cat) map[cat] = (map[cat] || 0) + 1;
    });
    return map;
  }, [goods, businessStatus]);
  // Quản lý tích ô vuông các mặt hàng được chọn
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  // Đang ngừng kinh doanh hàng loạt (khóa nút để không bấm hai lần)
  const [isBulkUpdatingStatus, setIsBulkUpdatingStatus] = useState(false);
  const router = useRouter();
  // Menu thao tác hàng loạt
  const [bulkActionMenuOpen, setBulkActionMenuOpen] = useState(false);

  // Modal Tùy chọn cột xuất Excel & Floating Dock (Ảnh 1, 2, 3)
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [itemsToExport, setItemsToExport] = useState<GoodsItem[]>([]);
  const [lastExportedFile, setLastExportedFile] = useState<{
    fileName: string;
    workbook: any;
  } | null>(null);
  const [isExportDockOpen, setIsExportDockOpen] = useState(false);

  // Modal Nhập hàng hóa từ file dữ liệu (Ảnh 2, 3)
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  
  // Đồng bộ chi nhánh kho từ Header / useActiveWarehouse / localStorage (Mặc định kho vật lý cụ thể, KHÔNG dùng "ALL")
  const [warehouseFilter, setWarehouseFilter] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const activeWh = getActiveWarehouse();
      if (activeWh && activeWh.name) return activeWh.name;
      const stored = tabSession.get('stockflow_selected_branch');
      if (stored && stored !== 'ALL') return stored;
    }
    // Chưa biết kho làm việc: để trống, effect bên dưới tự chọn kho đầu tiên được phân quyền (lấy từ DB)
    return '';
  });

  // Danh sách các cơ sở kho thực tế (lấy động từ Database qua adminService)
  const [facilities, setFacilities] = useState<WarehouseFacility[]>([]);
  const { warehouses: authorizedWarehouses } = useAuthorizedWarehouses();
  // Kho làm việc đang chọn trên Header (import "Toàn hệ thống" nhập tồn vào kho này)
  const { activeWarehouse: activeWorkingWarehouse } = useActiveWarehouse();

  // Phân bổ tồn kho theo chi nhánh trong Form Thêm/Sửa
  const [formWarehouseStocks, setFormWarehouseStocks] = useState<Record<string, number>>({});

  // Master-Detail Row Expansion (Ảnh 5)
  const [expandedRowId, setExpandedRowId] = useState<string | null>(() =>
    productLink?.id ? String(productLink.id) : 'G-00'
  );

  // Mở từ link có id: cuộn tới dòng hàng hóa
  useEffect(() => {
    if (!productLink?.id) return;
    return scrollToWhenReady(`[data-goods-row="${productLink.id}"]`);
  }, [productLink]);
  const [expandedTab, setExpandedTab] = useState<'info' | 'desc' | 'stockCard' | 'stockByWh' | 'variants'>('info');
  const [hoveredImageId, setHoveredImageId] = useState<string | null>(null);
  // Xem ảnh hàng hóa phóng to (bấm vào ảnh ở phần chi tiết)
  const [lightbox, setLightbox] = useState<{ images: string[]; alt: string } | null>(null);

  // Modal Chi tiết & Thẻ kho (Pop-up cũ vẫn hỗ trợ)
  const [selectedItem, setSelectedItem] = useState<GoodsItem | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);

  // Modal 1: Thêm mới / Chỉnh sửa Hàng hóa (Chuẩn StockFlow - Ảnh 1)
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [modalTab, setModalTab] = useState<'info' | 'desc' | 'branch'>('info');
  const [editingItem, setEditingItem] = useState<GoodsItem | null>(null);

  // Modal Xác nhận phạm vi áp dụng giá vốn (Chuẩn StockFlow - Ảnh 2)
  const [costConfirmModalOpen, setCostConfirmModalOpen] = useState(false);
  const [costScope, setCostScope] = useState<'ALL' | 'BRANCH'>('ALL');
  const [costSelectedBranches, setCostSelectedBranches] = useState<string[]>([]);
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
  const [pendingKeepOpen, setPendingKeepOpen] = useState(false);
  const [editInitialSnapshot, setEditInitialSnapshot] = useState<any>(null);
  const [costBranchSearch, setCostBranchSearch] = useState('');
  const branchSelectDropdownRef = useRef<HTMLDivElement>(null);

  // Form Fields - Modal 1 (Hỗ trợ TỰ NHẬP tự do hoặc TỰ CHỌN từ danh sách)
  const [formCode, setFormCode] = useState('');
  const isProductCodeDuplicate =
    modalMode === 'create' && formCode.trim()
      ? goods.some((g) => g.code?.toUpperCase() === formCode.trim().toUpperCase())
      : false;
  const [formBarcode, setFormBarcode] = useState('');
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState<'Thành phẩm' | 'Nguyên vật liệu'>('Thành phẩm');
  const [formSubCategory, setFormSubCategory] = useState('');
  const [formBrand, setFormBrand] = useState('');
  const [formUom, setFormUom] = useState('');
  const [formSpec, setFormSpec] = useState('');
  const [formWarehouse, setFormWarehouse] = useState('');
  const [formCostPrice, setFormCostPrice] = useState<number | string>(0);
  const [formStandardPrice, setFormStandardPrice] = useState<number | string>(0);
  // Chặn ký tự ngay lúc gõ khi vượt MAX_UNIT_PRICE (Giá vốn/Giá bán): ref ô nhập + vị trí con trỏ cần khôi phục sau re-render
  const formCostPriceRef = useRef<HTMLInputElement | null>(null);
  // Giá vốn nhập được số lẻ (VD 4.055,56): lúc đang gõ giữ chuỗi nháp ("4055," dở dang), rời ô thì hiện theo số
  const [formCostDraft, setFormCostDraft] = useState<string | null>(null);
  const formCostPricePendingCaret = useRef<{ digits: number; afterComma: boolean } | null>(null);
  const formStandardPriceRef = useRef<HTMLInputElement | null>(null);
  const formStandardPricePendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (formCostPricePendingCaret.current !== null && formCostPriceRef.current) {
      const formatted = formCostDraft !== null ? formatCostDraft(formCostDraft) : formatCostInputValue(formCostPrice);
      const { digits, afterComma } = formCostPricePendingCaret.current;
      const pos = costCaretIndex(formatted, digits, afterComma);
      formCostPriceRef.current.setSelectionRange(pos, pos);
      formCostPricePendingCaret.current = null;
    }
  }, [formCostPrice, formCostDraft]);
  useLayoutEffect(() => {
    if (formStandardPricePendingCaret.current !== null && formStandardPriceRef.current) {
      const formatted = formatThousands(formStandardPrice);
      const pos = indexAfterNDigits(formatted, formStandardPricePendingCaret.current);
      formStandardPriceRef.current.setSelectionRange(pos, pos);
      formStandardPricePendingCaret.current = null;
    }
  }, [formStandardPrice]);
  const [formStockQuantity, setFormStockQuantity] = useState<number | string>(0);
  const [formMinSafe, setFormMinSafe] = useState<number | string>(0);
  const [formMaxSafe, setFormMaxSafe] = useState<number | string>(999999999);
  // MRP: thời gian giao (ngày lịch từ lúc đặt tới lúc hàng vào kho); '' = chưa khai báo
  const [formLeadTime, setFormLeadTime] = useState<number | ''>('');
  const [formHasRewardPoints, setFormHasRewardPoints] = useState(true);
  const [formIsDirectSale, setFormIsDirectSale] = useState(true);
  const [formLocation, setFormLocation] = useState('');
  const [formWeight, setFormWeight] = useState<number | string>(0);
  const [formWeightUnit, setFormWeightUnit] = useState<string>('g');
  const [formWidth, setFormWidth] = useState<number | string>('');
  const [formLength, setFormLength] = useState<number | string>('');
  const [formDimensionUnit, setFormDimensionUnit] = useState<string>('m');
  const [formImageUrl, setFormImageUrl] = useState('');
  const [formImages, setFormImages] = useState<string[]>([]);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [blocked, setBlocked] = useState('');
  const blockedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warn = (message: string) => {
    setBlocked(message);
    if (blockedTimer.current) clearTimeout(blockedTimer.current);
    blockedTimer.current = setTimeout(() => setBlocked(''), 3500);
  };
  const allowText = (value: string, label: string, max: number) => {
    if (value.length <= max) return true;
    warn(label + ' tối đa ' + max + ' ký tự.');
    return false;
  };
  const enterProductName = (raw: string) => {
    // Giữ nguyên chữ đang gõ: chuẩn hoá (NFC, gộp khoảng trắng) trong lúc gõ làm hỏng bộ gõ tiếng Việt;
    // việc chuẩn hoá làm khi rời ô (onBlur) và khi Lưu.
    const error = productNameError(raw, true);
    if (error) return warn(error);
    setFormName(raw);
  };

  const confirmProductNames = (names: string[]) => {
    const used = new Set(goods.filter(item => item.id !== editingItem?.id)
      .map(item => normalizeProductName(item.name).toLowerCase()));
    const duplicates = new Set<string>();
    for (const name of names) {
      const normalized = normalizeProductName(name);
      const error = productNameError(normalized);
      if (error) {
        alert(error + '\nTên cần kiểm tra: ' + normalized);
        return false;
      }
      const key = normalized.toLowerCase();
      if (used.has(key)) duplicates.add(normalized);
      used.add(key);
    }
    if (!duplicates.size) return true;
    const list = Array.from(duplicates).slice(0, 5).join('\n');
    const extra = duplicates.size > 5 ? '\nVà ' + (duplicates.size - 5) + ' tên khác.' : '';
    return window.confirm('Tên hàng hóa đã tồn tại hoặc bị trùng trong lần lưu này:\n' + list + extra + '\nBạn vẫn muốn lưu?');
  };

  const enterBarcode = (value: string, apply: (v: string) => void) => {
    const error = barcodeError(value);
    if (error) return warn(error);
    apply(value);
  };
  const grams = Number((Number(formWeight) * (weightFactors.get(formWeightUnit) ?? NaN)).toFixed(5));
  const invalidRange = Number(formMinSafe) > (formMaxSafe === '' ? 999999999 : Number(formMaxSafe));
  const invalidSize = (formWidth !== '' || formLength !== '') &&
    (!(Number(formWidth) > 0) || !(Number(formLength) > 0) || Number(formWidth) > MAX_QUANTITY || Number(formLength) > MAX_QUANTITY);
  const enterDecimal = (raw: string, apply: (v: string) => void, factor = 1) => {
    const value = raw.replace(',', '.');
    if (!/^\d*(?:\.\d{0,2})?$/.test(value) || value === '.') return warn('Chỉ nhập số không âm với tối đa 2 chữ số thập phân.');
    if (Number(value) * factor > MAX_QUANTITY) return warn('Giá trị sau quy đổi vượt quá ' + MAX_QUANTITY.toLocaleString('vi-VN') + '.');
    apply(value);
  };

  const handleProcessImageFile = (file: File) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return warn('Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP.');
    if (!file.size || file.size > 5 * 1024 * 1024) return warn('Ảnh phải có dữ liệu và dung lượng tối đa 5 MB.');
    const reader = new FileReader();
    reader.onerror = () => warn('Không đọc được ảnh.');
    reader.onload = async (e) => {
      const dataUrl = e.target?.result as string;
      if (dataUrl) {
        const preview = new window.Image();
        preview.src = dataUrl;
        try { await preview.decode(); } catch { return warn('Ảnh bị hỏng hoặc không đọc được.'); }
        setFormImageUrl(dataUrl);
        setFormImages((prev) => {
          if (prev.includes(dataUrl)) return prev;
          return [dataUrl, ...prev].slice(0, 4);
        });
        showToast(`Đã tải ảnh "${file.name}" từ máy tính thành công!`);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      handleProcessImageFile(e.target.files[0]);
    }
    e.target.value = '';
  };
  const [formDescription, setFormDescription] = useState('');

  // Accordion Toggles Modal 1
  const [priceAccordionOpen, setPriceAccordionOpen] = useState(true);
  const [stockAccordionOpen, setStockAccordionOpen] = useState(true);
  const [specAccordionOpen, setSpecAccordionOpen] = useState(true);

  // Modal 2: Thiết lập đơn vị tính & thuộc tính (Chuẩn StockFlow - Ảnh 2, 3, 4)
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [formUnits, setFormUnits] = useState<GoodsUnitConversion[]>([
    { name: '', conversionRate: 1, isBase: true, isDirectSale: true },
  ]);
  const [formAttributes, setFormAttributes] = useState<GoodsAttributeDef[]>([]);
  const [formVariants, setFormVariants] = useState<GoodsVariantItem[]>([]);

  // State tạm bên trong Modal 2
  const [tempUnits, setTempUnits] = useState<GoodsUnitConversion[]>([]);
  const [tempAttributes, setTempAttributes] = useState<GoodsAttributeDef[]>([]);
  const [tempVariants, setTempVariants] = useState<GoodsVariantItem[]>([]);
  const [showAddUnitInline, setShowAddUnitInline] = useState(false);
  const [newUnitName, setNewUnitName] = useState('');
  // Ô nhập dạng chuỗi để không hiện số 0 thừa ("010")
  const [newUnitRate, setNewUnitRate] = useState<string>('');
  // Đơn vị đích của công thức quy đổi (rỗng = đơn vị cơ bản), VD 1 thùng = 10 túi
  const [newUnitRefName, setNewUnitRefName] = useState<string>('');
  const [unitFormError, setUnitFormError] = useState<string | null>(null);
  const [savingUnitConfig, setSavingUnitConfig] = useState(false);
  const [activeQuickTagAttrIndex, setActiveQuickTagAttrIndex] = useState<number | null>(null);
  // Hàng cùng loại: mỗi giá trị thuộc tính là một hàng riêng. Khi mở modal cho một hàng đã có:
  // - giá trị của chính hàng đó (khóa, không xóa ở đây)
  // - giá trị của các hàng khác cùng nhóm (khóa, không sinh dòng: sửa ở chính hàng đó)
  const [configOwnValue, setConfigOwnValue] = useState<string | undefined>(undefined);
  const [configSiblingValues, setConfigSiblingValues] = useState<string[]>([]);
  // Chữ đang gõ trong ô giá trị thuộc tính (chưa Enter) — được ghi nhận khi rời ô hoặc bấm Xong
  const [attrDrafts, setAttrDrafts] = useState<Record<number, string>>({});
  // Dòng cha (nhóm hàng cùng loại) đang mở trong danh sách
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<string[]>([]);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingDb, setIsLoadingDb] = useState(false);
  // Lỗi tải danh sách hàng hóa từ API (DEF-E2E-09): hiện thông báo + nút Thử lại thay vì chỉ ghi console
  const [loadError, setLoadError] = useState<string | null>(null);
  // Tăng để tải lại toàn bộ hàng hóa từ DB (VD sau khi import file)
  const [productsReloadTick, setProductsReloadTick] = useState(0);
  const [viewingPriceBookItem, setViewingPriceBookItem] = useState<GoodsItem | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  // ─── 1. Khôi phục hàng hóa đã lưu từ LocalStorage khi mount component ───
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem(STOCKFLOW_GOODS_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Sắp xếp hàng hóa mới tạo sau luôn ở trên cùng
          parsed.sort((a: any, b: any) => {
            const numA = a.productId || (Number(a.id) ? Number(a.id) : 0);
            const numB = b.productId || (Number(b.id) ? Number(b.id) : 0);
            if (numA !== numB) return numB - numA;
            return (b.id || '').localeCompare(a.id || '');
          });
          setGoods(parsed);
          return;
        }
      }
    } catch (e) {
      console.warn('Lỗi đọc hàng hóa từ localStorage:', e);
    }
  }, []);

  // ─── 2. Tự động đồng bộ và nạp trực tiếp toàn bộ hàng hóa từ Database Backend ASP.NET Core ───
  useEffect(() => {
    let isMounted = true;
    const fetchApiProducts = async () => {
      setIsLoadingDb(true);
      setLoadError(null);
      try {
        const apiProducts = await productService.getProductsOrThrow();
        if (!isMounted || !apiProducts) return;
        if (apiProducts.length === 0) {
          // DB chưa có hàng hóa: hiện danh sách trống và xoá bản lưu cũ, không giữ hàng mẫu / hàng đã xoá
          setGoods([]);
          try {
            localStorage.removeItem(STOCKFLOW_GOODS_STORAGE_KEY);
          } catch {}
          return;
        }

        const dbItems: GoodsItem[] = apiProducts.map((p: any) => {
          let parsedUnits = p.units;
          let parsedAttributes = p.attributes;
          let parsedVariants = p.variants;
          let parsedGroupCode: string | undefined;
          const parsedSupplier: string | undefined = p.supplier || undefined;
          if (p.variantsJson) {
            try {
              const vObj = JSON.parse(p.variantsJson);
              if (vObj.units) {
                parsedUnits = vObj.units.map((u: any) => ({
                  name: u.Name || u.name,
                  conversionRate: u.ConversionRate ?? u.conversionRate ?? 1,
                  isBase: u.IsBase ?? u.isBase ?? false,
                  isDirectSale: u.IsDirectSale ?? u.isDirectSale ?? true,
                  refUnitName: u.RefUnitName ?? u.refUnitName ?? undefined,
                  refRate: u.RefRate ?? u.refRate ?? undefined,
                }));
              }
              if (vObj.attributes) {
                parsedAttributes = vObj.attributes.map((a: any) => ({
                  name: a.Name || a.name,
                  values: a.Values || a.values || [],
                }));
              }
              if (vObj.variants) {
                parsedVariants = vObj.variants.map((v: any, idx: number) => ({
                  id: v.Id || v.id || `V-${idx + 1}`,
                  attributeValue: v.AttributeValue || v.attributeValue,
                  unitName: v.UnitName || v.unitName,
                  conversionRate: v.ConversionRate ?? v.conversionRate ?? 1,
                  code: v.Code || v.code || '',
                  barcode: v.Barcode || v.barcode,
                  costPrice: Number(v.CostPrice ?? v.costPrice) || 0,
                  salePrice: Number(v.SalePrice ?? v.salePrice) || 0,
                  stock: Number(v.Stock ?? v.stock) || 0,
                }));
              }
              const gc: unknown = vObj.groupCode ?? vObj.GroupCode;
              if (typeof gc === 'string' && gc.trim()) parsedGroupCode = gc.trim();
            } catch {}
          }

          let parsedDims = p.dimensions;
          if (typeof p.dimensions === 'string') {
            try {
              parsedDims = JSON.parse(p.dimensions);
            } catch {
              parsedDims = undefined;
            }
          }

          return {
            id: String(p.id || p.productId),
            productId: p.productId || (Number(p.id) ? Number(p.id) : undefined),
            code: p.code || p.productCode,
            name: p.name || p.productName,
            category: (p.type === 'RAW_MATERIAL' || p.categoryName === 'Nguyên vật liệu') ? 'Nguyên vật liệu' : 'Thành phẩm',
            subCategory: p.categoryName || '',
            brand: p.brand || undefined,
            uom: p.uom || 'Cái',
            specification: p.description || '',
            // Ô "Mô tả" của form sửa đọc trường này: thiếu thì form hiện trống và bấm Lưu sẽ xoá mô tả đang có trong DB
            description: p.description || undefined,
            // DB chưa lưu "kho tạo" của hàng hóa: để trống → dùng kho chính (kho đang hoạt động đầu tiên, xem creationWarehouseOf)
            warehouse: '',
            stockQuantity: Number(p.stockQuantity) || 0,
            reservedQuantity: 0,
            availableQuantity: Number(p.stockQuantity) || 0,
            minSafeStock: Number(p.minSafeStock ?? p.reorderPoint) || 0,
            maxSafeStock: Number(p.maxSafeStock ?? 999999999),
            leadTimeDays: typeof p.leadTimeDays === 'number' ? p.leadTimeDays : null,
            standardPrice: Number(p.standardPrice) || 0,
            costPrice: Number(p.costPrice) || 0,
            barcode: p.barcode || '',
            status: p.status === 'INACTIVE' ? 'DISCONTINUED' : 'ACTIVE',
            createdAt: p.createdAt ? formatRealDateTime(p.createdAt) : undefined,
            supplier: p.supplier || parsedSupplier,
            weight: Number(p.weight) || 0,
            dimensions: parsedDims,
            locationName: p.locationName || undefined,
            isDirectSale: p.isDirectSale ?? true,
            // Chỉ ảnh thật đã lưu; không gán ảnh mẫu theo mã hàng
            imageUrl: p.imageUrl || undefined,
            units: parsedUnits,
            attributes: parsedAttributes,
            variants: parsedVariants,
            groupCode: parsedGroupCode,
            // Tồn kho theo từng kho lấy từ DB (ProductDto.warehouses = Σ trx_inventory_balances theo kho).
            // Trước đây gán số cố định theo mã hàng hoặc dồn toàn bộ tổng tồn vào "Kho Tổng Gia Lâm" → hiển thị sai.
            stockByWarehouse: (Array.isArray(p.warehouses) ? p.warehouses : []).map(
              (w: { warehouseId?: number; warehouseCode?: string; warehouseName?: string; quantity?: number; unitCost?: number; reservedQuantity?: number }) => ({
                warehouseId: typeof w.warehouseId === 'number' ? w.warehouseId : undefined,
                warehouseName: w.warehouseName || '',
                warehouseCode: w.warehouseCode || undefined,
                actualStock: Number(w.quantity) || 0,
                // Có thể bán = tồn thực tế − khách đặt (đơn đặt hàng còn mở chưa giao)
                availableStock: (Number(w.quantity) || 0) - (Number(w.reservedQuantity) || 0),
                costPrice: w.unitCost !== undefined && w.unitCost !== null ? Number(w.unitCost) || 0 : undefined,
              })
            ),
            // Thẻ kho thật xem ở tab "Thẻ kho" (API); không dùng dữ liệu mẫu
            stockCardRecent: [],
          };
        });

        if (dbItems.length > 0) {
          // Nạp dữ liệu từ localStorage để merge phân bổ kho & sản phẩm mới (không bị đè mất kho vừa tạo)
          const storedStr = typeof window !== 'undefined' ? localStorage.getItem(STOCKFLOW_GOODS_STORAGE_KEY) : null;
          const localItemsMap = new Map<string, GoodsItem>();
          if (storedStr) {
            try {
              const parsed = JSON.parse(storedStr);
              if (Array.isArray(parsed)) {
                parsed.forEach((it: GoodsItem) => {
                  if (it.code) localItemsMap.set(it.code.toUpperCase(), it);
                  if (it.id) localItemsMap.set(String(it.id), it);
                  if (it.productId) localItemsMap.set(String(it.productId), it);
                });
              }
            } catch {}
          }

          const mergedDbItems: GoodsItem[] = dbItems.map((dbItem): GoodsItem => {
            const localMatch =
              localItemsMap.get(dbItem.code.toUpperCase()) ||
              localItemsMap.get(String(dbItem.id)) ||
              (dbItem.productId ? localItemsMap.get(String(dbItem.productId)) : undefined);

            const finalCreatedAt = dbItem.createdAt || (localMatch?.createdAt && localMatch.createdAt !== '23/09/2026 10:28' ? localMatch.createdAt : undefined);
            const isStarred = localMatch?.isStarred ?? dbItem.isStarred ?? false;
            const finalSupplier = dbItem.supplier;

            if (localMatch) {
              return {
                ...dbItem,
                supplier: finalSupplier,
                createdAt: finalCreatedAt || dbItem.createdAt,
                isStarred,
                // Tồn kho & giá vốn luôn lấy từ DB, không dùng bản lưu cũ trong localStorage (gây lệch số)
                stockByWarehouse: dbItem.stockByWarehouse,
                costPrice: dbItem.costPrice || localMatch.costPrice,
                standardPrice: (dbItem.standardPrice !== undefined && dbItem.standardPrice !== null && dbItem.standardPrice > 0) ? dbItem.standardPrice : (localMatch.standardPrice || 0),
                stockQuantity: dbItem.stockQuantity,
                availableQuantity: dbItem.availableQuantity,
              };
            }
            return {
              ...dbItem,
              supplier: finalSupplier,
              createdAt: finalCreatedAt || dbItem.createdAt,
              isStarred,
            };
          });

          // DB là nguồn dữ liệu duy nhất: hàng chỉ còn trong localStorage (đã bị xóa trên DB) không được
          // hiển thị lại hay tự tạo lại vào DB. Bản cache bên dưới được ghi đè bằng danh sách từ DB.

          // SẮP XẾP SẢN PHẨM MỚI TẠO SAU LUÔN Ở TRÊN CÙNG (ProductId hoặc Id lớn hơn nằm trước)
          mergedDbItems.sort((a, b) => {
            const numA = a.productId || (Number(a.id) ? Number(a.id) : 0);
            const numB = b.productId || (Number(b.id) ? Number(b.id) : 0);
            if (numA !== numB) {
              return numB - numA;
            }
            return (b.id || '').localeCompare(a.id || '');
          });

          setGoods(mergedDbItems);
          if (pendingProductCodeRef.current) {
            const code = pendingProductCodeRef.current.toUpperCase();
            const linked = mergedDbItems.find((g) => g.code.toUpperCase() === code);
            pendingProductCodeRef.current = null;
            if (linked) {
              setExpandedRowId(linked.id);
              setExpandedTab('info');
            }
          }
          if (typeof window !== 'undefined') {
            try {
              localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(mergedDbItems));
            } catch {}
          }
        }
      } catch (err) {
        console.warn('Lỗi lấy hàng hóa từ database:', err);
        if (isMounted) {
          setLoadError('Không tải được danh sách hàng hóa. Vui lòng kiểm tra kết nối đến máy chủ rồi thử lại.');
        }
      } finally {
        if (isMounted) setIsLoadingDb(false);
      }
    };

    fetchApiProducts();

    // Tải danh sách cơ sở kho thực tế từ DB/Cache
    adminService.getWarehouseFacilities().then((facs) => {
      if (facs && facs.length > 0) {
        setFacilities(facs);
      }
    });

    // Lắng nghe sự kiện đổi chi nhánh từ Header và useActiveWarehouse
    const handleBranchSync = (e: any) => {
      const branchName = e.detail?.name || e.detail?.branch;
      if (branchName && branchName !== 'ALL') {
        setWarehouseFilter(branchName);
      }
    };
    window.addEventListener('stockflow_branch_changed', handleBranchSync);
    window.addEventListener('stockflow:warehouse-changed', handleBranchSync);

    return () => {
      isMounted = false;
      window.removeEventListener('stockflow_branch_changed', handleBranchSync);
      window.removeEventListener('stockflow:warehouse-changed', handleBranchSync);
    };
  }, [productsReloadTick]);

  // Xác định quyền Admin
  const rawRole = typeof window !== 'undefined' ? tabSession.get('stockflow_current_role') : null;
  const rawUserStr = typeof window !== 'undefined' ? tabSession.get('stockflow_user') : null;
  let parsedUser: any = null;
  try {
    if (rawUserStr) parsedUser = JSON.parse(rawUserStr);
  } catch {}

  const isAdmin =
    rawRole?.toUpperCase() === 'ADMIN' ||
    parsedUser?.roles?.some((r: string) => String(r).toUpperCase().includes('ADMIN')) ||
    parsedUser?.code === 'NV-ADMIN' ||
    parsedUser?.username?.toLowerCase() === 'admin';

  // Danh sách kho ĐƯỢC PHÂN QUYỀN (Data Isolation): lấy từ server theo tài khoản của tab này,
  // nên Admin đổi phân quyền là màn này nhận ngay (không phải đăng xuất / đăng nhập lại).
  const permittedFacilities = useMemo(() => {
    if (facilities.length === 0) return [];
    const allowedIds = new Set(authorizedWarehouses.map((w) => w.warehouseId));
    return facilities.filter((fac) => fac.warehouseId !== undefined && allowedIds.has(fac.warehouseId));
  }, [facilities, authorizedWarehouses]);

  // Auto-validate và đồng bộ warehouseFilter theo danh sách kho có quyền
  useEffect(() => {
    if (facilities.length === 0 || permittedFacilities.length === 0) return;

    const isValid = permittedFacilities.some(
      (f) =>
        f.name === warehouseFilter ||
        f.code === warehouseFilter ||
        (warehouseFilter && (warehouseFilter.includes(f.name) || warehouseFilter.includes(f.code)))
    );

    if (!isValid) {
      const firstBranch = permittedFacilities[0].name;
      setWarehouseFilter(firstBranch);
      if (typeof window !== 'undefined') {
        tabSession.set('stockflow_selected_branch', firstBranch);
      }
    }
  }, [permittedFacilities, facilities.length, warehouseFilter]);

  // Đóng dropdown chọn nhiều chi nhánh khi bấm ra ngoài
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (branchSelectDropdownRef.current && !branchSelectDropdownRef.current.contains(e.target as Node)) {
        setBranchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // "Kho tạo" của hàng hóa (kho áp dụng định mức tồn). Hàng lấy từ DB chưa lưu kho tạo → kho chính = kho đang hoạt động
  // đầu tiên trong DB (danh sách /api/warehouses xếp theo id), không gán cứng tên kho.
  const creationWarehouseOf = (item: GoodsItem): string => item.warehouse || facilities[0]?.name || '';

  // Tìm kho (theo tên hoặc mã) trong danh sách cơ sở kho lấy từ DB
  const findFacility = (whNameOrCode: string): WarehouseFacility | undefined => {
    const key = whNameOrCode.trim().toLowerCase();
    return facilities.find(
      (f) => f.name.trim().toLowerCase() === key || (f.code && f.code.trim().toLowerCase() === key)
    );
  };

  // Ghép 1 dòng tồn theo kho (từ API) với 1 kho: ưu tiên warehouseId, rồi mã kho, rồi tên kho (khớp chính xác).
  // Không dò theo tên địa danh cố định (Gia Lâm / Đông Anh...) vì tên, mã kho do người dùng đặt.
  const matchWarehouseStock = (
    w: GoodsItem['stockByWarehouse'][number],
    target: { warehouseId?: number; code?: string; name?: string }
  ): boolean => {
    if (target.warehouseId !== undefined && w.warehouseId !== undefined) return w.warehouseId === target.warehouseId;
    const wCode = (w.warehouseCode || '').trim().toLowerCase();
    const wName = (w.warehouseName || '').trim().toLowerCase();
    const tCode = (target.code || '').trim().toLowerCase();
    const tName = (target.name || '').trim().toLowerCase();
    return (!!tCode && wCode === tCode) || (!!tName && wName === tName);
  };

  // Thiếu hàng cho đơn đặt tại 1 kho = Khách đặt − Tồn thực tế (tồn âm coi như 0). Chỉ cảnh báo.
  // Nhiều kho: cộng phần thiếu từng kho, không lấy tổng đặt − tổng tồn (kho thừa không bù cho kho thiếu).
  const bookingShortageOf = (actual: number, reserved: number): number =>
    Math.max(0, Math.round((reserved - Math.max(0, actual)) * 100) / 100);

  // Helper tính toán số lượng tồn kho và giá vốn theo chi nhánh kho đang chọn
  const getProductStockForWarehouse = (item: GoodsItem, whCodeOrName: string) => {
    const targetWh = (!whCodeOrName || whCodeOrName === 'ALL')
      ? (warehouseFilter && warehouseFilter !== 'ALL' ? warehouseFilter : getActiveWarehouse().name)
      : whCodeOrName;

    const norm = targetWh.trim().toLowerCase();
    const targetFac = findFacility(targetWh);
    const entry = item.stockByWarehouse?.find((w) =>
      matchWarehouseStock(w, {
        warehouseId: targetFac?.warehouseId,
        code: targetFac?.code ?? targetWh,
        name: targetFac?.name ?? targetWh,
      })
    );

    const isCreationWh = norm === creationWarehouseOf(item).trim().toLowerCase();
    const hasWarehouseList = item.stockByWarehouse && item.stockByWarehouse.length > 0;
    const actual = entry
      ? Number(entry.actualStock) || 0
      : (!hasWarehouseList && isCreationWh ? Number(item.stockQuantity) || 0 : 0);
    const available = entry
      ? Number(entry.availableStock) || 0
      : (!hasWarehouseList && isCreationWh ? Number(item.availableQuantity ?? item.stockQuantity) || 0 : 0);
    const reserved = Math.max(0, actual - available);
    // Nếu kho này chưa có tồn kho và không có giá vốn riêng, giá vốn = 0 theo chuẩn kho độc lập
    const costPrice = entry?.costPrice !== undefined
      ? Number(entry.costPrice) || 0
      : (actual > 0 ? (item.costPrice || 0) : 0);
    const standardPrice = entry?.standardPrice !== undefined
      ? Number(entry.standardPrice) || 0
      : (item.standardPrice || 0);

    // Định mức tồn kho: chỉ áp dụng cho kho tạo/kho được thiết lập, các kho khác mặc định = 0
    const minSafe = isCreationWh
      ? (entry?.minSafeStock !== undefined ? Number(entry.minSafeStock) || 0 : (item.minSafeStock || 0))
      : (entry?.minSafeStock !== undefined && entry.minSafeStock !== item.minSafeStock ? Number(entry.minSafeStock) || 0 : 0);
    const maxSafe = isCreationWh
      ? (entry?.maxSafeStock !== undefined ? Number(entry.maxSafeStock ?? 999999999) : (item.maxSafeStock ?? 999999999))
      : (entry?.maxSafeStock !== undefined && entry.maxSafeStock !== item.maxSafeStock ? Number(entry.maxSafeStock ?? 999999999) : 999999999);

    return {
      actual,
      available,
      reserved,
      costPrice,
      standardPrice,
      minSafe,
      maxSafe,
      isAll: false,
      warehouseName: entry ? entry.warehouseName : targetWh,
      breakdown: item.stockByWarehouse || [],
    };
  };

  // Lấy productId số của hàng hóa (dữ liệu cũ trong cache có thể chỉ có mã)
  const resolveNumericProductId = async (item: GoodsItem): Promise<number | undefined> => {
    if (item.productId) return item.productId;
    if (Number(item.id)) return Number(item.id);
    try {
      const found = await productService.getProducts({ search: item.code });
      const exact = found.find((p) => (p.code || '').toUpperCase() === item.code.toUpperCase()) as
        | ((typeof found)[number] & { productId?: number })
        | undefined;
      return exact?.productId || (exact && Number(exact.id) ? Number(exact.id) : undefined);
    } catch {
      return undefined;
    }
  };

  // Nhập hàng các hàng đã tick: mở màn Tạo phiếu nhập với sẵn danh sách hàng
  const handleBulkPurchase = () => {
    const ids = goods
      .filter((g) => selectedItemIds.includes(g.id))
      .map((g) => g.productId ?? Number(g.id))
      .filter((id): id is number => Number.isInteger(id) && id > 0);
    if (ids.length === 0) {
      showToast('Các hàng hóa đã chọn chưa được lưu trên hệ thống, không thể nhập hàng.');
      return;
    }
    router.push(`/purchases/create?products=${Array.from(new Set(ids)).join(',')}`);
  };

  // Đóng dropdown gợi ý khi bấm ra ngoài ô tìm kiếm
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSearchSuggest(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  // Chọn 1 dòng gợi ý (một đơn vị của hàng): lọc bảng theo mã đơn vị đó, mở chi tiết hàng chứa nó và cuộn tới
  const handleSelectSearchSuggestion = (row: UnitSuggestion) => {
    const item = row.item;
    setSearch(row.code);
    setShowSearchSuggest(false);
    // Đơn vị quy đổi (mã riêng) hiện thành dòng riêng → mở dòng đó; còn lại mở dòng hàng
    const isUnitRow = row.rate !== 1 && row.code.toUpperCase() !== item.code.toUpperCase();
    const rowKey = isUnitRow ? `${item.id}::${row.code}` : item.id;
    setExpandedRowId(rowKey);
    setExpandedTab('info');
    setTimeout(() => {
      const el =
        document.querySelector(`[data-goods-row="${CSS.escape(rowKey)}"]`) ??
        document.querySelector(`[data-goods-row="${CSS.escape(item.id)}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
  };

  // Thẻ kho: các chi nhánh được xem (có id trong DB) và chi nhánh mở mặc định
  const stockCardWarehouses: StockCardWarehouseOption[] = (permittedFacilities.length > 0 ? permittedFacilities : facilities)
    .filter((f): f is WarehouseFacility & { warehouseId: number } => typeof f.warehouseId === 'number' && f.warehouseId > 0)
    .map((f) => ({ warehouseId: f.warehouseId, name: f.name }));
  const stockCardDefaultWarehouseId =
    (warehouseFilter && warehouseFilter !== 'ALL' ? findFacility(warehouseFilter)?.warehouseId : undefined) ??
    findFacility(getActiveWarehouse().name)?.warehouseId ??
    stockCardWarehouses[0]?.warehouseId;

  // Quyền hạn RBAC
  // Giá vốn: không còn gán cứng theo vai trò (trước đây chỉ Admin / Quản lý) — ai vào được màn Hàng hóa đều xem được,
  // thống nhất với màn Nhập hàng / Thẻ kho (vai trò nào vào màn do Phân quyền chức năng quyết định).
  // Không gán cứng quyền theo vai trò (trước đây: chỉ Admin/Quản lý/Bán hàng thấy giá bán ở gợi ý tìm kiếm; chỉ
  // Admin/Quản lý/Thủ kho thấy nút Thêm mới). Vào được màn này = có chức năng "Danh mục hàng hóa" trong Phân quyền,
  // backend suy ra quyền GOODS tương ứng và tự kiểm khi tạo / sửa (RequirePermission).
  const canDelete = true; // Mở nút xóa với cơ chế kiểm tra thông minh theo nghiệp vụ

  // Hàm sinh bảng hàng cùng loại trong modal: (giá trị thuộc tính của hàng này + giá trị mới) × đơn vị tính.
  // Giá trị đã là hàng riêng khác trong nhóm (ctx.siblings) không sinh dòng: sửa ở chính hàng đó.
  // Giá trị mới sẽ thành hàng riêng khi bấm Xong / Lưu: mã để trống (tự sinh), tồn ban đầu 0.
  const generateVariantMatrix = (
    units: GoodsUnitConversion[],
    attrs: GoodsAttributeDef[],
    currentVars: GoodsVariantItem[],
    cost: number,
    price: number,
    stock: number,
    parentCode: string,
    ctx: { own?: string; siblings: string[] } = { own: configOwnValue, siblings: configSiblingValues }
  ): GoodsVariantItem[] => {
    const effectiveUnits = units.length > 0 ? units : [{ name: formUom || 'Cái', conversionRate: 1, isBase: true, isDirectSale: true }];
    const sameVal = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
    const { ownValue } = splitSameTypeConfig(attrs, [], ctx.siblings, ctx.own);
    const newValues = (attrs[0]?.values ?? []).filter((v) => !sameVal(v, ownValue) && !includesValue(ctx.siblings, v));
    const stamp = nextVariantStamp();
    const result: GoodsVariantItem[] = [];

    // Dòng của chính hàng này: giữ mã / mã vạch / giá bán đã có (kể cả dòng cũ chưa gắn thuộc tính).
    // Giá vốn, tồn KHÔNG lấy số đã lưu trong variants_json (chỉ là số chụp lúc tạo đơn vị, không đổi khi nhập hàng làm
    // giá vốn bình quân thay đổi) mà luôn tính lại từ giá vốn / tồn hiện tại của hàng tại kho đang làm việc × / ÷ quy đổi.
    effectiveUnits.forEach((u, uIdx) => {
      const existing =
        currentVars.find((v) => v.unitName === u.name && sameVal(v.attributeValue, ownValue)) ??
        currentVars.find((v) => v.unitName === u.name && !v.attributeValue);
      result.push({
        id: existing?.id || `VAR-0-${uIdx}-${stamp}`,
        attributeValue: ownValue,
        unitName: u.name,
        conversionRate: u.conversionRate,
        // Đơn vị mới: để trống, khi lưu cấp mã SP tiếp theo (không ghép đuôi -ĐƠN VỊ)
        code: u.isBase ? parentCode : existing?.code || '',
        barcode: existing?.barcode || '',
        costPrice: roundCost(cost * u.conversionRate),
        // Đơn vị cơ bản: giá bán = Giá bán của hàng (bảng giá chung, cũng là giá màn Bán hàng dùng), không lấy số chụp cũ
        // trong variants_json. Đơn vị quy đổi giữ giá đã thiết lập riêng (Thiết lập giá cũng ghi vào đây).
        salePrice: u.isBase ? Math.round(price) : existing ? existing.salePrice : Math.round(price * u.conversionRate),
        stock: u.isBase ? stock : Math.floor(stock / u.conversionRate),
      });
    });

    // Giá trị mới → hàng mới cùng loại
    newValues.forEach((val, aIdx) => {
      effectiveUnits.forEach((u, uIdx) => {
        const existing = currentVars.find((v) => sameVal(v.attributeValue, val) && v.unitName === u.name);
        result.push({
          id: existing?.id || `VAR-${aIdx + 1}-${uIdx}-${stamp}`,
          attributeValue: val,
          unitName: u.name,
          conversionRate: u.conversionRate,
          code: existing?.code ?? '',
          barcode: existing?.barcode || '',
          costPrice: existing ? existing.costPrice : roundCost(cost * u.conversionRate),
          salePrice: existing ? existing.salePrice : Math.round(price * u.conversionRate),
          stock: existing ? existing.stock : 0,
        });
      });
    });

    return result;
  };

  // Nhóm hàng cùng loại theo mã nhóm (import danh mục: "Mã HH Liên quan"), sắp theo mã hàng
  const groupMembersByCode = useMemo(() => {
    const map = new Map<string, GoodsItem[]>();
    goods.forEach((g) => {
      if (!g.groupCode) return;
      const key = g.groupCode.toUpperCase();
      map.set(key, [...(map.get(key) ?? []), g]);
    });
    map.forEach((list) => list.sort((a, b) => a.code.localeCompare(b.code)));
    return map;
  }, [goods]);

  /** Các dòng tab "Hàng hóa cùng loại": đơn vị quy đổi của từng hàng trong nhóm (hàng chưa có thì 1 dòng chính nó) */
  const sameTypeRowsOf = (item: GoodsItem): { members: GoodsItem[]; rows: SameTypeRow[] } => {
    const members = (item.groupCode && groupMembersByCode.get(item.groupCode.toUpperCase())) || [item];
    const rows = members.flatMap((m): SameTypeRow[] =>
      m.variants && m.variants.length > 0
        ? m.variants.map((v, i) => ({ key: `${m.id}-${v.code || i}`, product: m, variant: v }))
        : [{ key: m.id, product: m, variant: null }]
    );
    return { members, rows };
  };

  const handleOpenDetail = (item: GoodsItem) => {
    setSelectedItem(item);
    setDetailModalOpen(true);
  };

  const handleSaveQuickCategory = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return;

    setIsSavingCategory(true);
    try {
      await productService.createCategory({
        categoryName: name,
        description: newCategoryDesc.trim() || undefined,
      });
    } catch (err) {
      return warn(err instanceof Error ? err.message : 'Không tạo được nhóm hàng.');
    } finally {
      setIsSavingCategory(false);
    }

    setCustomCategories((prev) => Array.from(new Set([...prev, name])));
    setFormSubCategory(name);
    setFormCategory(name as any);
    setIsQuickCategoryModalOpen(false);
    setNewCategoryName('');
    setNewCategoryDesc('');
    showToast('Đã tạo nhóm hàng "' + name + '" thành công!');
  };

  const handleQuickCreateCategoryDirect = async (name: string) => {
    if (!name.trim()) return;
    const trimmed = name.trim();
    if (!allowText(trimmed, 'Tên', 100)) return;
    try {
      await productService.createCategory({
        categoryName: trimmed,
      });
    } catch (err) {
      return warn(err instanceof Error ? err.message : 'Không tạo được nhóm hàng.');
    }
    setCustomCategories((prev) => Array.from(new Set([...prev, trimmed])));
    setFormSubCategory(trimmed);
    showToast('Đã tạo nhóm hàng "' + trimmed + '" thành công!');
  };

  const handleSaveQuickBrand = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const name = newBrandName.trim();
    if (!name) return;

    setCustomBrands((prev) => Array.from(new Set([...prev, name])));
    setFormBrand(name);
    setIsQuickBrandModalOpen(false);
    setNewBrandName('');
    showToast('Đã tạo thương hiệu "' + name + '" thành công!');
  };

  const handleQuickCreateBrandDirect = (name: string) => {
    if (!name.trim()) return;
    const trimmed = name.trim();
    if (!allowText(trimmed, 'Tên', 100)) return;
    setCustomBrands((prev) => Array.from(new Set([...prev, trimmed])));
    setFormBrand(trimmed);
    showToast('Đã tạo thương hiệu "' + trimmed + '" thành công!');
  };

  const handleSaveQuickLocation = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const name = newLocationName.trim();
    if (!name) return;

    setCustomLocations((prev) => Array.from(new Set([...prev, name])));
    setFormLocation(name);
    setIsQuickLocationModalOpen(false);
    setNewLocationName('');
    showToast('Đã tạo vị trí "' + name + '" thành công!');
  };

  const handleQuickCreateLocationDirect = (name: string) => {
    if (!name.trim()) return;
    const trimmed = name.trim();
    if (!allowText(trimmed, 'Tên', 100)) return;
    setCustomLocations((prev) => Array.from(new Set([...prev, trimmed])));
    setFormLocation(trimmed);
    showToast('Đã tạo vị trí "' + trimmed + '" thành công!');
  };

  /** So sánh vị trí / thương hiệu giống backend: bỏ khoảng trắng thừa, không phân biệt hoa thường */
  const textValueKey = (v?: string) => (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const textValueOf = (g: GoodsItem, field: ProductTextField) => (field === 'locations' ? g.locationName : g.brand);
  const countGoodsUsing = (field: ProductTextField, name: string) =>
    goods.filter((g) => textValueKey(textValueOf(g, field)) === textValueKey(name)).length;

  /**
   * Sau khi đổi tên (newName) / xóa (null) vị trí hoặc thương hiệu: cập nhật giá trị tạo nhanh chưa lưu,
   * ô đang nhập trong form, bộ lọc vị trí; tải lại hàng hóa nếu DB có thay đổi.
   */
  const applyTextValueChange = (field: ProductTextField, oldName: string, newName: string | null, dbChanged: boolean) => {
    const same = (a?: string) => !!a && textValueKey(a) === textValueKey(oldName);
    const replaceIn = (prev: string[]) => {
      const kept = prev.filter((x) => !same(x));
      return newName ? Array.from(new Set([...kept, newName])) : kept;
    };
    if (field === 'locations') {
      setCustomLocations(replaceIn);
      if (same(formLocation)) setFormLocation(newName ?? '');
      setFilterSidebarState((prev) => {
        const picked = prev.locations ?? [];
        if (!picked.some((l) => same(l))) return prev;
        const next = replaceIn(picked);
        return { ...prev, locations: next, location: next[0] };
      });
    } else {
      setCustomBrands(replaceIn);
      if (same(formBrand)) setFormBrand(newName ?? '');
    }
    if (dbChanged) setProductsReloadTick((t) => t + 1);
  };

  const handleSaveTextValue = async (newName: string) => {
    if (!editingTextValue) return;
    const { field, name } = editingTextValue;
    const noun = field === 'locations' ? 'vị trí' : 'thương hiệu';
    // Trùng (không phân biệt hoa thường) với giá trị khác đang có → gộp, dùng đúng cách viết đang có
    const existing = (field === 'locations' ? locationsList : brandsList).find(
      (x) => textValueKey(x) === textValueKey(newName) && textValueKey(x) !== textValueKey(name)
    );
    const target = existing ?? newName;
    // Giá trị chưa gắn hàng hóa nào (mới "Tạo mới", chưa lưu) thì chỉ sửa trên màn hình
    const count = countGoodsUsing(field, name) > 0 ? await productService.renameTextValue(field, name, target) : 0;
    applyTextValueChange(field, name, target, count > 0);
    setEditingTextValue(null);
    showToast(
      count > 0
        ? `Đã đổi ${noun} "${name}" thành "${target}" cho ${count.toLocaleString('vi-VN')} hàng hóa`
        : `Đã đổi ${noun} "${name}" thành "${target}"`
    );
  };

  const handleDeleteTextValue = async () => {
    if (!editingTextValue) return;
    const { field, name } = editingTextValue;
    const noun = field === 'locations' ? 'vị trí' : 'thương hiệu';
    const count = countGoodsUsing(field, name) > 0 ? await productService.deleteTextValue(field, name) : 0;
    applyTextValueChange(field, name, null, count > 0);
    setEditingTextValue(null);
    showToast(
      count > 0
        ? `Đã xóa ${noun} "${name}" (${count.toLocaleString('vi-VN')} hàng hóa để trống ${noun})`
        : `Đã xóa ${noun} "${name}"`
    );
  };

  const handleOpenCreate = () => {
    setModalMode('create');
    setEditingItem(null);
    setModalTab('info');
    setFormCode('');
    setFormBarcode('');
    setFormName('');
    setFormCategory('Thành phẩm');
    setFormSubCategory('');
    setFormBrand('');
    setFormUom('');
    setFormSpec('');
    const validFacs = permittedFacilities.length > 0 ? permittedFacilities : facilities;
    const activeWh = warehouseFilter && warehouseFilter !== 'ALL' && validFacs.some((f) => f.name === warehouseFilter || f.code === warehouseFilter)
      ? warehouseFilter
      : (validFacs[0]?.name || '');
    setFormWarehouse(activeWh);
    setFormStandardPrice(0);
    setFormCostPrice(0);
    setFormCostDraft(null);
    setFormStockQuantity(0);
    setFormMinSafe(0);
    setFormMaxSafe(999999999);
    setFormLeadTime('');
    setFormHasRewardPoints(true);
    setFormIsDirectSale(true);
    setFormLocation('');
    setFormWeight(0);
    setFormWeightUnit('g');
    setFormWidth('');
    setFormLength('');
    setFormDimensionUnit('m');
    setFormImageUrl('');
    setFormImages([]);
    setFormDescription('');
    setFormUnits([{ name: '', conversionRate: 1, isBase: true, isDirectSale: true }]);
    setFormAttributes([]);
    setFormVariants([]);

    // Khởi tạo phân bổ tồn kho ban đầu cho từng kho có quyền = 0
    const initialStocks: Record<string, number> = {};
    validFacs.forEach((f) => {
      initialStocks[f.name] = 0;
    });
    setFormWarehouseStocks(initialStocks);
    setEditInitialSnapshot(null);
    setEditModalOpen(true);
  };

  // Đồng bộ số lượng nhập vào với kho hiện đang chọn
  const handleStockQuantityChange = (val: string | number) => {
    setFormStockQuantity(val);
    const num = parseQuantityNumber(val);
    const activeWh = formWarehouse || warehouseFilter || facilities[0]?.name || '';
    setFormWarehouseStocks((prev) => ({
      ...prev,
      [activeWh]: num,
    }));
  };

  /**
   * Sao chép: mở form THÊM MỚI điền sẵn thông tin của hàng đang xem (như "Sao chép" của KiotViet).
   * Mã hàng, mã vạch để trống (hệ thống tự sinh mã), tồn kho = 0, giá vốn = 0 (giá vốn hình thành khi nhập hàng).
   * Không chép đơn vị quy đổi / thuộc tính / hàng cùng loại vì mỗi dòng đó là một hàng hóa có mã riêng.
   */
  const handleOpenCopy = (item: GoodsItem) => {
    handleOpenCreate();
    setFormName(item.name);
    setFormCategory(item.category);
    setFormSubCategory(item.subCategory);
    setFormBrand(item.brand || '');
    setFormUom(item.uom);
    setFormUnits([{ name: item.uom, conversionRate: 1, isBase: true, isDirectSale: true }]);
    setFormSpec(item.specification);
    setFormStandardPrice(item.standardPrice || 0);
    setFormMinSafe(item.minSafeStock || 0);
    setFormMaxSafe(item.maxSafeStock ?? 999999999);
    setFormLeadTime(item.leadTimeDays ?? '');
    setFormHasRewardPoints(item.hasRewardPoints ?? true);
    setFormIsDirectSale(item.isDirectSale ?? true);
    setFormLocation(item.locationName || '');
    setFormWeightUnit('g');
    setFormWeight(item.weight || 0);
    setFormWidth(item.dimensions?.width || '');
    setFormLength(item.dimensions?.length || '');
    if (item.dimensions?.unit) setFormDimensionUnit(item.dimensions.unit as typeof formDimensionUnit);
    setFormImageUrl(item.imageUrl || '');
    setFormImages(item.imageUrl ? [item.imageUrl] : []);
    setFormDescription(item.description || '');
    showToast(`Đã sao chép thông tin từ ${item.code}. Kiểm tra rồi bấm Lưu để tạo hàng mới.`);
  };

  const handleOpenEdit = (item: GoodsItem) => {
    setModalMode('edit');
    setEditingItem(item);
    setModalTab('info');
    setFormCode(item.code);
    setFormBarcode(item.barcode || '');
    setFormName(item.name);
    setFormCategory(item.category);
    setFormSubCategory(item.subCategory);
    setFormBrand(item.brand || '');
    setFormUom(item.uom);
    setFormSpec(item.specification);

    // Xác định kho làm việc hiện tại mà người dùng đang đứng
    const activeWh = warehouseFilter && warehouseFilter !== 'ALL'
      ? warehouseFilter
      : creationWarehouseOf(item);
    setFormWarehouse(activeWh);

    // Lấy thông tin tồn kho và giá vốn riêng biệt của chi nhánh kho này
    const match = item.stockByWarehouse?.find(
      (w) =>
        w.warehouseName.trim().toLowerCase() === activeWh.trim().toLowerCase() ||
        (w.warehouseCode && w.warehouseCode.trim().toLowerCase() === activeWh.trim().toLowerCase())
    );

    const branchStock = match ? Number(match.actualStock) || 0 : 0;
    // Nếu kho này chưa nhập tồn (tồn 0), giá vốn hiển thị về 0 đúng thực tế từng kho
    const branchCost = match?.costPrice !== undefined
      ? Number(match.costPrice) || 0
      : (branchStock > 0 ? (item.costPrice || 0) : 0);
    // Giá bán: đồng bộ theo giá bán chung chuẩn của sản phẩm (30.000đ ở mọi kho)
    setFormStandardPrice(item.standardPrice || 0);
    setFormCostPrice(branchCost);
    setFormCostDraft(null);
    setFormStockQuantity(branchStock);

    // Định mức tồn kho: ở các kho khác ngoài kho tạo, định mức tồn về 0 theo yêu cầu người dùng
    const isCreationWh = activeWh.trim().toLowerCase() === creationWarehouseOf(item).trim().toLowerCase();
    const branchMinSafe = isCreationWh
      ? (match?.minSafeStock !== undefined ? Number(match.minSafeStock) || 0 : (item.minSafeStock || 0))
      : (match?.minSafeStock !== undefined && match.minSafeStock !== item.minSafeStock ? Number(match.minSafeStock) || 0 : 0);
    const branchMaxSafe = isCreationWh
      ? (match?.maxSafeStock !== undefined ? Number(match.maxSafeStock ?? 999999999) : (item.maxSafeStock ?? 999999999))
      : (match?.maxSafeStock !== undefined && match.maxSafeStock !== item.maxSafeStock ? Number(match.maxSafeStock ?? 999999999) : 999999999);

    setFormMinSafe(branchMinSafe);
    setFormMaxSafe(branchMaxSafe);
    setFormLeadTime(item.leadTimeDays ?? '');
    setFormHasRewardPoints(item.hasRewardPoints ?? true);
    setFormIsDirectSale(item.isDirectSale ?? true);
    setFormLocation(item.locationName || '');
    setFormWeightUnit('g');
    setFormWeight(item.weight || 0);
    setFormWidth(item.dimensions?.width || '');
    setFormLength(item.dimensions?.length || '');
    setFormDimensionUnit((item.dimensions?.unit as any) || 'm');
    setFormImageUrl(item.imageUrl || '');
    setFormImages(item.imageUrl ? [item.imageUrl] : []);
    setFormDescription(item.description || '');
    // Bỏ đơn vị đã xoá hết dòng hàng cùng loại (dữ liệu cũ còn sót, VD "thùng" đã xoá nhưng vẫn nằm trong danh sách đơn vị)
    const curUnits = pruneUnitsWithoutVariants(
      item.units && item.units.length > 0 ? item.units : [{ name: item.uom, conversionRate: 1, isBase: true, isDirectSale: true }],
      item.variants || []
    );
    setFormUnits(curUnits);
    setFormAttributes(item.attributes || []);
    setFormVariants(item.variants || []);

    // Điền số lượng tồn kho từng kho vào form (chỉ kho có quyền)
    const currentStocks: Record<string, number> = {};
    const validFacs = permittedFacilities.length > 0 ? permittedFacilities : facilities;
    validFacs.forEach((f) => {
      const whMatch = item.stockByWarehouse?.find(
        (w) =>
          w.warehouseName.toLowerCase() === f.name.toLowerCase() ||
          (w.warehouseCode && w.warehouseCode.toLowerCase() === f.code.toLowerCase())
      );
      currentStocks[f.name] = whMatch ? Number(whMatch.actualStock) || 0 : 0;
    });
    currentStocks[activeWh] = branchStock;
    setFormWarehouseStocks(currentStocks);

    // Lưu snapshot dữ liệu gốc để nhận diện người dùng có thực sự thay đổi dữ liệu hay không
    setEditInitialSnapshot({
      name: item.name,
      code: item.code,
      barcode: item.barcode || '',
      category: item.category,
      subCategory: item.subCategory,
      brand: item.brand || '',
      uom: item.uom,
      spec: item.specification,
      standardPrice: item.standardPrice || 0,
      costPrice: branchCost,
      stockQuantity: branchStock,
      minSafe: branchMinSafe,
      maxSafe: branchMaxSafe,
      hasRewardPoints: item.hasRewardPoints ?? true,
      isDirectSale: item.isDirectSale ?? true,
      location: item.locationName || '',
      weight: item.weight || 0,
      width: item.dimensions?.width || '',
      length: item.dimensions?.length || '',
      dimensionUnit: (item.dimensions?.unit as any) || 'm',
      imageUrl: item.imageUrl || '',
      description: item.description || '',
      units: curUnits,
      attributes: item.attributes || [],
      variants: item.variants || [],
      stocks: { ...currentStocks },
    });

    setEditModalOpen(true);

    // Trả dữ liệu của chính hàng này để mở ngay modal Thiết lập ĐVT (state form chỉ cập nhật ở lần render sau)
    const source: ConfigModalSource = {
      units: curUnits,
      attributes: item.attributes || [],
      variants: item.variants || [],
      cost: branchCost,
      price: item.standardPrice || 0,
      stock: branchStock,
      code: item.code,
      uom: item.uom,
      item,
    };
    return source;
  };

  // Mở Modal 2 Thiết lập ĐVT & Thuộc tính (Ảnh 2, 3, 4).
  // Không truyền source = lấy từ form đang mở; nút "Thêm hàng hóa cùng loại" ở danh sách truyền dữ liệu của hàng đó.
  const handleOpenConfigModal = (source?: ConfigModalSource) => {
    const src: ConfigModalSource = source ?? {
      units: formUnits,
      attributes: formAttributes,
      variants: formVariants,
      cost: Number(formCostPrice) || 0,
      price: Number(formStandardPrice) || 0,
      stock: Number(formStockQuantity) || 0,
      code: formCode,
      uom: formUom,
    };
    // Tên đơn vị cơ bản luôn theo ô ĐVT cơ bản trên form (giống lúc Lưu): dữ liệu cũ có thể ghi lệch
    // (đơn vị cơ bản "Cây" nhưng variants_json ghi "kg") → đổi tên đơn vị cơ bản và các dòng hệ số 1 cho khớp
    const uomName = src.uom?.trim();
    const oldBaseName = src.units.find((u) => u.isBase)?.name;
    // Ô ĐVT trùng tên một đơn vị quy đổi đang có thì giữ nguyên dữ liệu, không đổi tên
    const sync = !!uomName && !src.units.some((u) => !u.isBase && u.name.trim().toLowerCase() === uomName.toLowerCase());
    const srcUnits = sync && oldBaseName !== uomName ? src.units.map((u) => (u.isBase ? { ...u, name: uomName } : u)) : src.units;
    const srcVariants = sync ? src.variants.map((v) => (v.conversionRate === 1 ? { ...v, unitName: uomName } : v)) : src.variants;
    const allUnits = srcUnits.length > 0 ? [...srcUnits] : [{ name: src.uom || 'Cái', conversionRate: 1, isBase: true, isDirectSale: true }];
    // Đơn vị đã xoá hết dòng hàng cùng loại thì không sinh lại (dữ liệu cũ còn sót đơn vị trong danh sách)
    const curUnits = pruneUnitsWithoutVariants(allUnits, srcVariants);
    let curAttrs = [...src.attributes];

    // Hàng đã có: giá trị thuộc tính của nó và của các hàng cùng nhóm (mỗi giá trị là một hàng riêng)
    const baseItem = src.item ?? (modalMode === 'edit' ? editingItem ?? undefined : undefined);
    let own: string | undefined;
    let siblings: string[] = [];
    if (baseItem) {
      const others = sameTypeRowsOf(baseItem).members.filter((m) => m.id !== baseItem.id);
      const groupName = others.length > 0 ? groupDisplayName([baseItem, ...others]) : undefined;
      own = attributeValueOf(baseItem, groupName);
      siblings = uniqueValues(others.map((m) => attributeValueOf(m, groupName))).filter((v) => !includesValue(own ? [own] : [], v));
      if (own || siblings.length > 0) {
        const attrName =
          curAttrs[0]?.name || others.find((m) => m.attributes?.[0]?.name)?.attributes?.[0]?.name || 'THUỘC TÍNH';
        const values = uniqueValues([own, ...siblings, ...(curAttrs[0]?.values ?? [])]);
        curAttrs = [{ name: attrName, values }, ...curAttrs.slice(1)];
      }
    }
    setConfigOwnValue(own);
    setConfigSiblingValues(siblings);
    setAttrDrafts({});
    setTempUnits(curUnits);
    setTempAttributes(curAttrs);

    const generated = generateVariantMatrix(
      curUnits,
      curAttrs,
      srcVariants,
      src.cost,
      src.price,
      src.stock,
      src.code,
      { own, siblings }
    );
    setTempVariants(generated);
    setShowAddUnitInline(false);
    setNewUnitName('');
    setNewUnitRate('');
    setNewUnitRefName('');
    setActiveQuickTagAttrIndex(null);
    setConfigModalOpen(true);
  };

  // Đưa cấu hình ĐVT / thuộc tính / hàng cùng loại về form chỉnh sửa (và snapshot nếu đã lưu DB)
  const applyUnitConfigToForm = (
    units: GoodsUnitConversion[],
    attrs: GoodsAttributeDef[],
    variants: GoodsVariantItem[],
    savedToDb: boolean
  ) => {
    setFormUnits(units);
    setFormAttributes(attrs);
    setFormVariants(variants);
    const baseU = units.find((u) => u.isBase);
    if (baseU) setFormUom(baseU.name);
    // Giá dòng đơn vị cơ bản = Giá bán của hàng
    const basePrice = variants.find((v) => v.conversionRate === 1)?.salePrice;
    if (basePrice !== undefined) setFormStandardPrice(Math.round(basePrice));
    if (savedToDb && editingItem) {
      // Đã lưu DB: cập nhật mốc so sánh của form và dòng trong danh sách để không phải lưu thêm lượt nữa
      const standardPrice = basePrice !== undefined ? Math.round(basePrice) : editingItem.standardPrice;
      setEditInitialSnapshot((prev: Record<string, unknown> | null) =>
        prev ? { ...prev, units, attributes: attrs, variants, uom: baseU?.name ?? prev.uom, standardPrice } : prev
      );
      const patch = { units, attributes: attrs, variants, uom: baseU?.name ?? editingItem.uom, standardPrice };
      setEditingItem({ ...editingItem, ...patch });
      setGoods((prev) => prev.map((g) => (g.id === editingItem.id ? { ...g, ...patch } : g)));
    }
  };

  const validateCodes = (rows: GoodsVariantItem[]) => {
    const parentError = masterCodeError(formCode, 'product', editingItem?.code);
    if (parentError) return parentError;
    const used = new Set<string>();
    for (const item of goods) {
      if (item.id === editingItem?.id) continue;
      used.add(item.code.toUpperCase());
      for (const row of item.variants ?? []) if (row.code) used.add(row.code.toUpperCase());
    }
    const parent = (formCode || editingItem?.code || '').toUpperCase();
    if (parent && used.has(parent)) return 'Mã hàng đã được sử dụng.';
    if (parent) used.add(parent);
    const base = rows.find((r) => r.conversionRate === 1);
    for (const row of rows) {
      if (row === base || !row.code) continue;
      const original = editingItem?.variants?.find((v) => v.id === row.id)?.code;
      const error = masterCodeError(row.code, 'product', original);
      if (error) return row.unitName + ': ' + error;
      const code = row.code.toUpperCase();
      if (used.has(code)) return 'Mã hàng ' + code + ' đã được sử dụng.';
      used.add(code);
    }
    return null;
  };

  const savedCodes = (rows: GoodsVariantItem[], json?: string | null) => {
    if (!json) return rows;
    const saved: { Code?: string; code?: string }[] = JSON.parse(json).variants ?? [];
    return rows.map((r, i) => ({ ...r, code: saved[i]?.Code ?? saved[i]?.code ?? r.code }));
  };

  // Khi sửa, lưu cấu hình ngay và sử dụng mã đơn vị được API cấp.
  const confirmPrices = (rows: GoodsVariantItem[], includeMain: boolean) => {
    const belowCost = (includeMain && Number(formStandardPrice) < Number(formCostPrice)) || rows.some(v => v.salePrice < v.costPrice);
    const zeroSale = formIsDirectSale && ((includeMain && !Number(formStandardPrice)) || rows.some(v => !v.salePrice));
    const warnings = [belowCost && 'Giá bán thấp hơn giá vốn.', zeroSale && 'Hàng bán trực tiếp có giá bán bằng 0.'].filter(Boolean);
    return !warnings.length || window.confirm(warnings.join(' ') + ' Bạn có muốn tiếp tục?');
  };

  const persistUnitConfig = async (
    units: GoodsUnitConversion[],
    attrs: GoodsAttributeDef[],
    variants: GoodsVariantItem[],
    extra?: { groupCode?: string; name?: string }
  ): Promise<GoodsVariantItem[] | null> => {
    if (modalMode !== 'edit' || !editingItem) return null;
    const id = await resolveNumericProductId(editingItem);
    if (!id) return null;
    // Chỉ lưu phần của chính hàng này; giá trị thuộc tính mới thành hàng riêng (createSameTypeProducts)
    const split = splitSameTypeConfig(attrs, variants, configSiblingValues, configOwnValue);
    const ownRows = split.ownRows.map((row) => row.conversionRate === 1 ? { ...row, code: editingItem.code } : row);
    // Giá dòng đơn vị cơ bản là Giá bán của hàng: sửa trong bảng thì lưu luôn (backend đồng bộ bảng giá chung)
    const basePrice = ownRows.find((r) => r.conversionRate === 1)?.salePrice;
    const priceChanged = basePrice !== undefined && Math.round(basePrice) !== Math.round(editingItem.standardPrice || 0);
    const result = await productService.updateProduct(id, {
      ...(extra?.name ? { name: extra.name } : {}),
      ...(priceChanged ? { standardPrice: Math.round(basePrice) } : {}),
      variantsJson: buildVariantsJson({
        units,
        attributes: split.ownAttributes,
        variants: ownRows,
        supplier: editingItem.supplier,
        groupCode: extra?.groupCode ?? editingItem.groupCode,
      }),
    });
    return savedCodes(ownRows, (result as { variantsJson?: string }).variantsJson);
  };

  /** Ghép mã vừa cấp (theo id dòng) vào bảng trong modal */
  const withSavedCodes = (rows: GoodsVariantItem[], saved: GoodsVariantItem[]) =>
    rows.map((r) => {
      const hit = saved.find((x) => x.id === r.id);
      return hit && !r.code.trim() ? { ...r, code: hit.code } : r;
    });

  /**
   * Tạo các hàng cùng loại mới (mỗi giá trị thuộc tính một hàng) chung mã nhóm với hàng mẫu.
   * Mã để trống (hàng và từng đơn vị quy đổi) được cấp số SP tiếp theo chưa dùng, VD SP004658, SP004659.
   * Tồn ở dòng đơn vị cơ bản (nếu > 0) được ghi là tồn ban đầu tại kho đang làm việc (có thẻ kho).
   */
  const createSameTypeProducts = async (
    template: GoodsItem,
    groups: { value: string; rows: GoodsVariantItem[] }[],
    opts: { units: GoodsUnitConversion[]; attrName: string; groupCode: string; baseName: string }
  ): Promise<{ codes: string[]; errors: string[] }> => {
    const codes: string[] = [];
    const errors: string[] = [];
    const baseUnit = opts.units.find((u) => u.isBase) ?? opts.units[0];
    const wh = findFacility(activeWorkingWarehouse.name || formWarehouse || warehouseFilter || facilities[0]?.name || '');
    for (const g of groups) {
      const firstBase = g.rows.find((r) => r.conversionRate === 1) ?? g.rows[0];
      const productCode = firstBase.code.trim().toUpperCase();
      const rows = g.rows;
      const baseRow = rows[g.rows.indexOf(firstBase)];
      const name = normalizeProductName(`${opts.baseName} - ${g.value}`);
      const jsonOf = (rows: GoodsVariantItem[]) =>
        buildVariantsJson({
          units: opts.units,
          attributes: [{ name: opts.attrName, values: [g.value] }],
          variants: rows,
          supplier: template.supplier,
          groupCode: opts.groupCode,
        });
      try {
        const qty = Number(baseRow.stock) || 0;
        if (qty > 0 && !wh?.warehouseId) throw new Error('Vui lòng chọn kho nhập tồn ban đầu.');
        const created = (await productService.createProduct({
          warehouseStocks: qty > 0 && wh?.warehouseId ? [{ warehouseId: wh.warehouseId, quantity: qty }] : [],
          code: productCode,
          name,
          type: template.category === 'Nguyên vật liệu' ? 'RAW_MATERIAL' : 'FINISHED',
          categoryName: template.subCategory || template.category,
          uom: baseUnit?.name || template.uom,
          standardPrice: baseRow.salePrice,
          costPrice: baseRow.costPrice,
          minSafeStock: template.minSafeStock,
          maxSafeStock: template.maxSafeStock,
          barcode: baseRow.barcode || undefined,
          brand: template.brand,
          weight: template.weight,
          dimensions: template.dimensions ? JSON.stringify(template.dimensions) : undefined,
          locationName: template.locationName,
          isDirectSale: template.isDirectSale,
          hasRewardPoints: template.hasRewardPoints,
          imageUrl: template.imageUrl,
          description: template.description,
          supplier: template.supplier,
          variantsJson: jsonOf(rows),
          createdAt: new Date().toISOString(),
        })) as Partial<{ id: string; productId: number; code: string }> | null;
        const newCode = created?.code || productCode;
        codes.push(newCode || name);
      } catch (err) {
        errors.push(`${name}: ${err instanceof Error ? err.message : 'lỗi không xác định'}`);
      }
    }
    return { codes, errors };
  };

  /** Ghi nhận chữ đang gõ dở trong ô giá trị thuộc tính (chưa Enter); cách nhau bằng dấu phẩy được nhiều giá trị */
  const commitAttrDrafts = (): { attrs: GoodsAttributeDef[]; variants: GoodsVariantItem[] } => {
    const pending = Object.values(attrDrafts).some((text) => text.trim());
    if (!pending) return { attrs: tempAttributes, variants: tempVariants };
    const attrs = tempAttributes.map((a, idx) => {
      const text = attrDrafts[idx];
      if (!text?.trim()) return a;
      return { ...a, values: uniqueValues([...a.values, ...text.split(',')]) };
    });
    const variants = generateVariantMatrix(
      tempUnits,
      attrs,
      tempVariants,
      Number(formCostPrice) || 0,
      Number(formStandardPrice) || 0,
      Number(formStockQuantity) || 0,
      formCode
    );
    setTempAttributes(attrs);
    setTempVariants(variants);
    setAttrDrafts({});
    return { attrs, variants };
  };

  // Bấm Xong: lưu cấu hình (đang sửa hàng đã có thì lưu thẳng DB, giá trị thuộc tính mới tạo thành hàng riêng)
  const handleApplyConfigModal = async () => {
    const pending = tempAttributes.map((a, i) => ({ ...a, values: uniqueValues([...a.values, ...(attrDrafts[i] ?? '').split(',')]) }));
    if (tooMany(tempUnits, pending)) return warn(combinationError);
    const { attrs, variants } = commitAttrDrafts();
    const units = pruneUnitsWithoutVariants(tempUnits, variants);
    const codeError = configError(units, attrs, variants, formBarcode, goods, editingItem?.id) || validateCodes(variants);
    if (codeError) return alert(codeError);
    if (editingItem && !confirmPrices(variants, false)) return;
    setSavingUnitConfig(true);
    try {
      if (modalMode !== 'edit' || !editingItem) {
        // Hàng đang tạo mới: giữ cả bảng, tách thành từng hàng lúc bấm Lưu hàng hóa
        applyUnitConfigToForm(units, attrs, variants, false);
        setConfigModalOpen(false);
        showToast('Đã cập nhật đơn vị tính & thuộc tính, sẽ lưu cùng hàng hóa.');
        return;
      }
      const split = splitSameTypeConfig(attrs, variants, configSiblingValues, configOwnValue);
      const creating = split.newGroups.length > 0;
      const groupCode = editingItem.groupCode ?? (creating ? editingItem.code : undefined);
      const others = sameTypeRowsOf(editingItem).members.filter((m) => m.id !== editingItem.id);
      // Tên gốc cho hàng mới: tên hàng này bỏ đuôi giá trị của nó ("Set ... - áo trắng" → "Set ..."),
      // không có đuôi thì lấy tên chung của nhóm, chưa có nhóm thì dùng nguyên tên
      const stripped = stripValueSuffix(editingItem.name, configOwnValue);
      const baseName =
        stripped !== editingItem.name.trim()
          ? stripped
          : others.length > 0
            ? groupDisplayName([editingItem, ...others])
            : editingItem.name.trim();
      // Hàng chưa có thuộc tính nay tách thành nhiều hàng: thêm giá trị của nó vào tên (VD "Thẻ cắm - xanh")
      const rename =
        creating && split.ownValue && !configOwnValue && !editingItem.name.toLowerCase().includes(split.ownValue.toLowerCase())
          ? normalizeProductName(`${editingItem.name} - ${split.ownValue}`)
          : undefined;

      if (creating && !confirmProductNames([rename ?? editingItem.name, ...split.newGroups.map(g => baseName + ' - ' + g.value)])) return;
      const savedRows = await persistUnitConfig(units, attrs, variants, { groupCode, name: rename });
      if (!savedRows) throw new Error('không tìm thấy hàng hóa trong cơ sở dữ liệu');
      applyUnitConfigToForm(units, split.ownAttributes, savedRows, true);
      if (rename) {
        setFormName(rename);
        setEditInitialSnapshot((prev: Record<string, unknown> | null) => (prev ? { ...prev, name: rename } : prev));
      }

      let createdNote = '';
      if (creating && groupCode) {
        const res = await createSameTypeProducts(
          { ...editingItem, units },
          split.newGroups,
          { units, attrName: attrs[0]?.name || 'THUỘC TÍNH', groupCode, baseName }
        );
        setProductsReloadTick((t) => t + 1);
        if (res.codes.length > 0) createdNote = ` Đã tạo ${res.codes.length} hàng cùng loại: ${res.codes.join(', ')}.`;
        if (res.errors.length > 0) alert(`Không tạo được một số hàng cùng loại:\n${res.errors.join('\n')}`);
      }
      setConfigModalOpen(false);
      showToast(`Đã lưu đơn vị tính & thuộc tính.${createdNote}`);
    } catch (err) {
      showToast(`Không lưu được đơn vị tính: ${err instanceof Error ? err.message : 'lỗi không xác định'}`);
    } finally {
      setSavingUnitConfig(false);
    }
  };

  // Thêm đơn vị quy đổi mới trong Modal 2.
  // Quy đổi theo đơn vị chọn (VD 1 thùng = 10 túi), lưu ra số đơn vị cơ bản: 10 × (1 túi = 10 chùm) = 100 chùm.
  const handleAddUnit = async () => {
    const name = newUnitName.trim();
    if (!name) {
      setUnitFormError('Vui lòng nhập tên đơn vị tính.');
      return;
    }
    if (tempUnits.some((u) => u.name.trim().toLowerCase() === name.toLowerCase())) {
      setUnitFormError(`Đơn vị "${name}" đã có trong danh sách.`);
      return;
    }
    const rate = Number(newUnitRate);
    if (!Number.isFinite(rate) || rate <= 0) {
      setUnitFormError('Số lượng quy đổi phải lớn hơn 0.');
      return;
    }
    const baseUnit = tempUnits.find((u) => u.isBase);
    const refUnit = tempUnits.find((u) => u.name === newUnitRefName) ?? baseUnit;
    const conversionRate = rate * (refUnit?.conversionRate ?? 1);
    if (name.length > 50) return setUnitFormError('Đơn vị tính tối đa 50 ký tự.');
    if (conversionRate > MAX_QUANTITY || rate > MAX_QUANTITY) return setUnitFormError('Hệ số quy đổi vượt giới hạn.');
    if (conversionRate === 1) {
      setUnitFormError(`Đơn vị mới phải khác đơn vị cơ bản (1 ${name} đang bằng 1 ${baseUnit?.name ?? 'đơn vị cơ bản'}).`);
      return;
    }
    // Đặt theo đơn vị khác đơn vị cơ bản thì nhớ công thức gốc để hiển thị "1 thùng = 10 túi"
    const newUnit: GoodsUnitConversion = { name, conversionRate, isBase: false, isDirectSale: true };
    if (refUnit && !refUnit.isBase) {
      newUnit.refUnitName = refUnit.name;
      newUnit.refRate = rate;
    }
    const updatedUnits: GoodsUnitConversion[] = [...tempUnits, newUnit];

    if (tooMany(updatedUnits, tempAttributes)) return setUnitFormError(combinationError);
    // Tự sinh lại biến thể
    const gen = generateVariantMatrix(
      updatedUnits,
      tempAttributes,
      tempVariants,
      Number(formCostPrice) || 0,
      Number(formStandardPrice) || 0,
      Number(formStockQuantity) || 0,
      formCode
    );

    const codeError = configError(updatedUnits, tempAttributes, gen, formBarcode, goods, editingItem?.id) || validateCodes(gen);
    if (codeError) return setUnitFormError(codeError);
    if (editingItem && !confirmPrices(gen, false)) return;
    // Bấm "Lưu đơn vị" là lưu luôn (hàng đã có trong DB), không phải bấm Lưu hàng hóa thêm lượt nữa
    setSavingUnitConfig(true);
    try {
      const savedRows = await persistUnitConfig(updatedUnits, tempAttributes, gen);
      setTempUnits(updatedUnits);
      setTempVariants(savedRows ? withSavedCodes(gen, savedRows) : gen);
      if (savedRows) {
        // Hàng đã lưu DB: form chỉ giữ phần của chính hàng (giá trị mới thành hàng riêng khi bấm Xong)
        const split = splitSameTypeConfig(tempAttributes, gen, configSiblingValues, configOwnValue);
        applyUnitConfigToForm(updatedUnits, split.ownAttributes, savedRows, true);
      } else {
        applyUnitConfigToForm(updatedUnits, tempAttributes, gen, false);
      }
      setNewUnitName('');
      setNewUnitRate('');
      setNewUnitRefName('');
      setUnitFormError(null);
      setShowAddUnitInline(false);
      showToast(savedRows ? `Đã lưu đơn vị "${name}".` : `Đã thêm đơn vị "${name}", sẽ lưu cùng hàng hóa.`);
    } catch (err) {
      setUnitFormError(`Không lưu được đơn vị: ${err instanceof Error ? err.message : 'lỗi không xác định'}`);
    } finally {
      setSavingUnitConfig(false);
    }
  };

  // Thêm thuộc tính mới trong Modal 2
  const handleAddAttribute = () => {
    const updatedAttrs: GoodsAttributeDef[] = [
      ...tempAttributes,
      { name: tempAttributes.length === 0 ? 'HƯƠNG VỊ' : 'MÀU SẮC', values: [] },
    ];
    setTempAttributes(updatedAttrs);
  };

  // Thêm tag giá trị thuộc tính (vd: Dâu, Vani)
  const handleAddTagToAttribute = (attrIndex: number, tagValue: string) => {
    const vals = uniqueValues(tagValue.split(','));
    if (vals.length === 0) return;
    const updated = tempAttributes.map((attr, idx) => {
      if (idx !== attrIndex) return attr;
      return { ...attr, values: uniqueValues([...attr.values, ...vals]) };
    });
    if (vals.some(v => v.length > 100)) return warn('Giá trị thuộc tính tối đa 100 ký tự.');
    if (tooMany(tempUnits, updated)) return warn(combinationError);
    setTempAttributes(updated);

    const gen = generateVariantMatrix(
      tempUnits,
      updated,
      tempVariants,
      Number(formCostPrice) || 0,
      Number(formStandardPrice) || 0,
      Number(formStockQuantity) || 0,
      formCode
    );
    setTempVariants(gen);
  };

  // Xóa tag giá trị thuộc tính
  const handleRemoveTag = (attrIndex: number, tagVal: string) => {
    if (attrIndex === 0 && includesValue([...(configOwnValue ? [configOwnValue] : []), ...configSiblingValues], tagVal)) return;
    const updated = tempAttributes.map((attr, idx) => {
      if (idx !== attrIndex) return attr;
      return { ...attr, values: attr.values.filter((v) => v !== tagVal) };
    });
    setTempAttributes(updated);

    const gen = generateVariantMatrix(
      tempUnits,
      updated,
      tempVariants,
      Number(formCostPrice) || 0,
      Number(formStandardPrice) || 0,
      Number(formStockQuantity) || 0,
      formCode
    );
    setTempVariants(gen);
  };

  // Xóa một hàng thuộc tính
  const handleRemoveAttribute = (attrIndex: number) => {
    if (attrIndex === 0 && (configOwnValue || configSiblingValues.length > 0)) {
      showToast('Thuộc tính này đã gắn với các hàng cùng loại, không xóa được ở đây.');
      return;
    }
    const updated = tempAttributes.filter((_, idx) => idx !== attrIndex);
    setTempAttributes(updated);
    setAttrDrafts({});
    const gen = generateVariantMatrix(
      tempUnits,
      updated,
      tempVariants,
      Number(formCostPrice) || 0,
      Number(formStandardPrice) || 0,
      Number(formStockQuantity) || 0,
      formCode
    );
    setTempVariants(gen);
  };

  // Cập nhật ô trong bảng hàng cùng loại ma trận
  const handleUpdateVariantRow = (varId: string, field: keyof GoodsVariantItem, value: any) => {
    setTempVariants((prev) =>
      prev.map((v) => (v.id === varId ? { ...v, [field]: value } : v))
    );
  };

  // Xóa một biến thể khỏi bảng ma trận. Đơn vị (khác đơn vị cơ bản) không còn dòng nào thì gỡ luôn khỏi
  // danh sách đơn vị, nếu không lần mở sau ma trận sẽ tự sinh lại dòng vừa xoá.
  const handleDeleteVariantRow = (varId: string) => {
    const removed = tempVariants.find((v) => v.id === varId);
    const remaining = tempVariants.filter((v) => v.id !== varId);
    setTempVariants(remaining);
    if (removed && !remaining.some((v) => v.unitName === removed.unitName)) {
      setTempUnits((prev) => prev.filter((u) => u.isBase || u.name !== removed.unitName));
    }
  };

  // Lưu hàng hóa: mở modal xác nhận phạm vi áp dụng giá vốn chuẩn StockFlow (Ảnh 2)
  const handleSaveItem = (e?: React.FormEvent, keepOpen = false) => {
    if (e) e.preventDefault();
    const nameError = productNameError(normalizeProductName(formName));
    if (nameError) return alert(nameError);
    // Nhóm hàng, ĐVT cơ bản là ô bắt buộc (*): trước đây để trống thì tự gán "Hàng hóa thường" / "Hộp"
    if (!formSubCategory.trim()) {
      alert('Vui lòng chọn nhóm hàng.');
      return;
    }
    if (!formUom.trim()) {
      alert('Vui lòng nhập đơn vị tính cơ bản.');
      return;
    }
    if (!allowText(formBrand, 'Thương hiệu', 100)
      || !allowText(formSubCategory, 'Nhóm hàng', 100) || !allowText(formUom, 'Đơn vị tính', 50)
      || !allowText(formLocation, 'Vị trí', 100) || !allowText(formDescription, 'Mô tả', 500)) return;
    if (invalidRange) { setModalTab('info'); return alert(rangeError); }
    if (invalidSize || !dimensionUnits.includes(formDimensionUnit)) {
      setModalTab('info');
      return alert('Nhập đủ chiều rộng và chiều dài lớn hơn 0 hoặc để trống cả hai.');
    }
    if (!Number.isFinite(grams) || grams < 0 || grams > MAX_QUANTITY) return alert('Trọng lượng sau quy đổi không hợp lệ.');
    if (formStandardPrice === '' || formCostPrice === '') {
      setModalTab('info');
      return alert('Vui lòng nhập giá vốn và giá bán. Nếu giá bằng 0, hãy nhập số 0.');
    }
    // Tồn âm hiện có (bán vượt tồn, import KiotViet) được giữ nguyên để vẫn sửa được thông tin khác (VD đổi nhóm hàng);
    // chỉ chặn khi người dùng nhập MỚI một số âm.
    const stockWh = formWarehouse || warehouseFilter || facilities[0]?.name || '';
    const originalStockOf = (name: string) => {
      const key = name.trim().toLowerCase();
      const row = editingItem?.stockByWarehouse?.find(
        (w) => w.warehouseName.trim().toLowerCase() === key || w.warehouseCode?.trim().toLowerCase() === key
      );
      return Number(row?.actualStock) || 0;
    };
    const invalidStock = (value: string | number, original: number) =>
      !Number.isFinite(Number(value)) || Number(value) > MAX_QUANTITY || (Number(value) < 0 && Number(value) !== original);
    if ([formCostPrice, formStandardPrice, formMinSafe, formMaxSafe]
      .some(value => !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > MAX_QUANTITY)
      || invalidStock(formStockQuantity, originalStockOf(stockWh))
      || Object.entries(formWarehouseStocks).some(([name, value]) => invalidStock(value, originalStockOf(name))))
      return alert('Giá, tồn kho và định mức phải là số không âm trong giới hạn cho phép (tồn âm đang có được giữ nguyên).');
    const codeError = configError(formUnits, formAttributes, formVariants, formBarcode, goods, editingItem?.id) || validateCodes(formVariants);
    if (codeError) return alert(codeError);
    if (isProductCodeDuplicate) {
      alert(`Mã hàng hóa '${formCode.trim().toUpperCase()}' đã tồn tại trong hệ thống.`);
      return;
    }
    if (formCostPrice !== '' && Number(formCostPrice) > MAX_UNIT_PRICE) {
      alert(`Giá vốn không được vượt quá ${MAX_UNIT_PRICE.toLocaleString('vi-VN')} VNĐ.`);
      return;
    }
    if (formStandardPrice !== '' && Number(formStandardPrice) > MAX_UNIT_PRICE) {
      alert(`Giá bán không được vượt quá ${MAX_UNIT_PRICE.toLocaleString('vi-VN')} VNĐ.`);
      return;
    }

    if (!confirmPrices(formVariants, true)) return;

    // Khi chỉnh sửa:
    if (modalMode === 'edit' && editInitialSnapshot) {
      // 1. Kiểm tra giá vốn có thực sự bị thay đổi so với ban đầu hay không
      const currentEnteredCost = roundCost(Number(formCostPrice) || 0);
      // Giá vốn lưu 3 số lẻ → so sánh theo số đã làm tròn 3 số lẻ để không báo "đã sửa" khi chưa sửa
      const initialCost = roundCost(Number(editInitialSnapshot.costPrice ?? 0));
      const isCostPriceChanged = currentEnteredCost !== initialCost;

      // NẾU KHÔNG SỬA GIÁ VỐN: LƯU TRỰC TIẾP VÀO DATABASE, TUYỆT ĐỐI KHÔNG HIỆN POPUP ẢNH 2!
      if (!isCostPriceChanged) {
        executeSaveItem('KEEP_EXISTING', [], keepOpen);
        return;
      }
    }

    // Khi tạo mới: nếu giá vốn = 0 thì lưu trực tiếp, không cần hỏi xác nhận
    const currentCost = Number(formCostPrice) || 0;
    if (modalMode === 'create' && currentCost === 0) {
      executeSaveItem('ALL', [], keepOpen);
      return;
    }

    // CHỈ KHI NÀO SỬA GIÁ VỐN (hoặc tạo mới có giá vốn > 0): mới mở modal xác nhận phạm vi giá vốn (Ảnh 2)
    setCostScope('ALL');
    const defaultBranch = formWarehouse || warehouseFilter || facilities[0]?.name || '';
    setCostSelectedBranches(defaultBranch ? [defaultBranch] : []);
    setBranchDropdownOpen(false);
    setCostBranchSearch('');
    setPendingKeepOpen(keepOpen);
    setCostConfirmModalOpen(true);
  };

  const executeSaveItem = async (
    applyCostScope: 'ALL' | 'BRANCH' | 'KEEP_EXISTING',
    targetBranchesForCost: string[] = [],
    keepOpen = false
  ) => {
    setCostConfirmModalOpen(false);
    setBranchDropdownOpen(false);
    const finalCode = formCode.trim().toUpperCase() || editingItem?.code || '';
    const activeWh = formWarehouse || warehouseFilter || facilities[0]?.name || '';
    // parseQuantityNumber ép số âm về 0 → tồn âm đang có sẽ bị ghi thành 0. Giữ nguyên số âm
    // (bước kiểm trước đó chỉ cho qua số âm khi trùng tồn hiện tại của kho).
    const rawEnteredStock = Number(formStockQuantity);
    const numEnteredStock = Number.isFinite(rawEnteredStock) && rawEnteredStock < 0 ? rawEnteredStock : parseQuantityNumber(formStockQuantity);
    // Giá vốn giữ số lẻ (tối đa 3 chữ số, khớp backend), không làm tròn về đồng như giá bán
    const numEnteredCost = Math.max(0, roundCost(Number(formCostPrice) || 0));
    const numEnteredSalePrice = Math.max(0, parseCleanNumber(formStandardPrice));
    const numEnteredMinSafe = parseQuantityNumber(formMinSafe);
    const numEnteredMaxSafe = formMaxSafe === '' ? 999999999 : parseQuantityNumber(formMaxSafe);

    const targetFacilities = permittedFacilities.length > 0 ? permittedFacilities : facilities;

    const builtStockByWarehouse = targetFacilities.map((fac) => {
      const isCurrentActive =
        fac.name.trim().toLowerCase() === activeWh.trim().toLowerCase() ||
        (fac.code && fac.code.trim().toLowerCase() === activeWh.trim().toLowerCase());

      const existingEntry = editingItem?.stockByWarehouse?.find(
        (w) =>
          w.warehouseName.trim().toLowerCase() === fac.name.trim().toLowerCase() ||
          (w.warehouseCode && fac.code && w.warehouseCode.trim().toLowerCase() === fac.code.trim().toLowerCase())
      );

      // Số lượng tồn
      const qty = isCurrentActive
        ? numEnteredStock
        : (formWarehouseStocks[fac.name] !== undefined
            ? Number(formWarehouseStocks[fac.name]) || 0
            : (Number(existingEntry?.actualStock) || 0));

      // Giá vốn: Toàn hệ thống vs Chi nhánh vs Giữ nguyên
      let cost: number;
      if (applyCostScope === 'ALL') {
        cost = numEnteredCost;
      } else if (applyCostScope === 'BRANCH') {
        const isCostTarget = targetBranchesForCost.some(
          (b) =>
            b.trim().toLowerCase() === fac.name.trim().toLowerCase() ||
            (fac.code && b.trim().toLowerCase() === fac.code.trim().toLowerCase())
        );
        cost = isCostTarget
          ? numEnteredCost
          : (existingEntry?.costPrice ?? 0);
      } else {
        // KEEP_EXISTING: Không sửa giá vốn, giữ nguyên giá vốn từng kho như cũ
        cost = existingEntry?.costPrice ?? (editingItem?.costPrice ?? numEnteredCost);
      }

      // Giá bán: đồng bộ toàn hệ thống theo giá vừa cập nhật (30.000đ ở mọi kho)
      const price = numEnteredSalePrice;

      // Định mức tồn kho: ở các kho khác ngoài kho tạo, định mức tồn luôn set về 0
      const itemCreationWh = (editingItem ? creationWarehouseOf(editingItem) : activeWh).trim().toLowerCase();
      const isWhCreation = fac.name.trim().toLowerCase() === itemCreationWh ||
        (fac.code && fac.code.trim().toLowerCase() === itemCreationWh);

      let minSafe: number;
      if (isCurrentActive) {
        minSafe = numEnteredMinSafe;
      } else if (isWhCreation) {
        minSafe = existingEntry?.minSafeStock !== undefined ? existingEntry.minSafeStock : (editingItem?.minSafeStock || 0);
      } else {
        minSafe = 0; // Các kho khác ngoài kho tạo luôn set về 0 theo yêu cầu người dùng
      }

      const maxSafe = isCurrentActive
        ? numEnteredMaxSafe
        : (isWhCreation ? (existingEntry?.maxSafeStock !== undefined ? existingEntry.maxSafeStock : 999999999) : 999999999);

      return {
        warehouseName: fac.name,
        warehouseCode: fac.code,
        actualStock: qty,
        availableStock: qty,
        costPrice: cost,
        standardPrice: price,
        minSafeStock: minSafe,
        maxSafeStock: maxSafe,
      };
    });

    // Tính lại tổng tồn kho toàn hệ thống
    const totalActualStock = builtStockByWarehouse.reduce((s, w) => s + w.actualStock, 0);

    const nowFormatted = formatRealDateTime(new Date());

    const savedItem: GoodsItem = {
      id: editingItem ? editingItem.id : `G-${Date.now()}`,
      code: finalCode,
      name: normalizeProductName(formName),
      // Mã nhóm hàng cùng loại không có trên form: giữ của hàng đang sửa
      groupCode: editingItem?.groupCode,
      category: formCategory,
      subCategory: formSubCategory.trim(),
      brand: formBrand.trim() || undefined,
      uom: formUom.trim(),
      specification: formSpec.trim() || (formWidth && formLength ? `${formWidth}x${formLength} ${formDimensionUnit}` : ''),
      warehouse: editingItem ? editingItem.warehouse : activeWh,
      stockQuantity: totalActualStock,
      reservedQuantity: editingItem ? editingItem.reservedQuantity : 0,
      availableQuantity: totalActualStock,
      minSafeStock: editingItem
        ? (activeWh.trim().toLowerCase() === creationWarehouseOf(editingItem).trim().toLowerCase()
            ? numEnteredMinSafe
            : editingItem.minSafeStock)
        : numEnteredMinSafe,
      maxSafeStock: numEnteredMaxSafe,
      leadTimeDays: formLeadTime === '' ? null : formLeadTime,
      standardPrice: numEnteredSalePrice,
      costPrice: applyCostScope === 'ALL'
        ? numEnteredCost
        : (applyCostScope === 'BRANCH'
            ? (targetBranchesForCost.some(
                (b) =>
                  b.trim().toLowerCase() === (editingItem ? creationWarehouseOf(editingItem) : activeWh).trim().toLowerCase()
              )
                ? numEnteredCost
                : (editingItem?.costPrice ?? 0))
            : (editingItem?.costPrice ?? numEnteredCost)),
      // Để trống = hàng không có mã vạch (trước đây tự sinh số 893600xxxxxxx ngẫu nhiên rồi lưu xuống DB)
      barcode: formBarcode.trim(),
      status: 'ACTIVE',
      createdAt: editingItem ? getItemCreatedTime(editingItem) : nowFormatted,
      // NCC là trường tính toán từ phiếu nhập: giữ nguyên giá trị đang hiển thị, không sửa trên form
      supplier: editingItem?.supplier,
      weight: grams,
      dimensions: {
        width: Number(formWidth) || 0,
        length: Number(formLength) || 0,
        unit: formDimensionUnit,
      },
      locationName: formLocation.trim() || undefined,
      isDirectSale: formIsDirectSale,
      hasRewardPoints: formHasRewardPoints,
      imageUrl: formImageUrl.trim() || undefined,
      description: formDescription.trim() || undefined,
      // Tên đơn vị cơ bản luôn theo ô ĐVT cơ bản
      units: formUnits.map((u) => (u.isBase ? { ...u, name: formUom.trim() } : u)),
      attributes: formAttributes,
      // Dòng hệ số 1 là dòng đơn vị cơ bản: đổi tên theo ô ĐVT cơ bản, nếu không variants_json bị lệch (units "Tấm", dòng "Cái")
      variants: formVariants.map((v) => (v.conversionRate === 1 ? { ...v, unitName: formUom.trim() } : v)),
      stockByWarehouse: builtStockByWarehouse,
      stockCardRecent: editingItem
        ? [
            {
              date: nowFormatted,
              docCode: `DC-${finalCode}`,
              type: 'NHAP' as const,
              typeName: `Cập nhật tồn kho tại ${formWarehouse || warehouseFilter}`,
              qtyChange: parseQuantityNumber(formStockQuantity),
              balance: totalActualStock,
              partnerOrDept: formWarehouse || warehouseFilter,
            },
            ...(editingItem.stockCardRecent || []),
          ]
        : [
            {
              date: nowFormatted,
              docCode: `NK-${finalCode}`,
              type: 'NHAP' as const,
              typeName: `Khởi tạo tồn kho ban đầu tại ${formWarehouse || warehouseFilter}`,
              qtyChange: Number(formStockQuantity) || 0,
              balance: Number(formStockQuantity) || 0,
              partnerOrDept: formWarehouse || warehouseFilter,
            },
          ],
    };

    // Tạo mới hàng có nhiều giá trị thuộc tính: giá trị đầu là hàng này, mỗi giá trị còn lại thành một hàng
    // riêng cùng loại (tạo sau khi lưu hàng này), chung mã nhóm = mã hàng này
    const createSplit = editingItem ? null : splitSameTypeConfig(savedItem.attributes ?? [], savedItem.variants ?? [], []);
    const siblingGroups = createSplit?.newGroups ?? [];
    if (savedItem.variants && savedItem.variants.length > 0) {
      const ownVals = createSplit?.ownValue;
      savedItem.variants = savedItem.variants.map((v) => {
        const isOwn = !ownVals || (v.attributeValue ?? '').trim().toLowerCase() === ownVals.trim().toLowerCase();
        if (!isOwn) return v;
        if (v.conversionRate === 1) return { ...v, code: finalCode };
        return v;
      });
    }
    const siblingBaseName = savedItem.name;
    if (createSplit && siblingGroups.length > 0) {
      savedItem.attributes = createSplit.ownAttributes;
      savedItem.variants = splitSameTypeConfig(savedItem.attributes, savedItem.variants ?? [], [], createSplit.ownValue).ownRows;
      savedItem.groupCode = finalCode;
      if (createSplit.ownValue && !savedItem.name.toLowerCase().includes(createSplit.ownValue.toLowerCase())) {
        savedItem.name = normalizeProductName(`${savedItem.name} - ${createSplit.ownValue}`);
      }
    }

    if (!confirmProductNames([savedItem.name, ...siblingGroups.map(g => siblingBaseName + ' - ' + g.value)])) return;
    if (savedItem.minSafeStock > numEnteredMaxSafe) return alert(rangeError);
    if (numEnteredStock > 0 && !targetFacilities.some(f => f.name.trim().toLowerCase() === activeWh.trim().toLowerCase()
      || f.code?.trim().toLowerCase() === activeWh.trim().toLowerCase())) return alert('Vui lòng chọn kho nhập tồn hợp lệ.');
    const warehouseStocks: { warehouseId: number; quantity: number }[] = [];
    for (const wh of builtStockByWarehouse) {
      const old = editingItem?.stockByWarehouse?.find(w =>
        w.warehouseName.trim().toLowerCase() === wh.warehouseName.trim().toLowerCase() ||
        (w.warehouseCode && wh.warehouseCode && w.warehouseCode.trim().toLowerCase() === wh.warehouseCode.trim().toLowerCase()));
      if (wh.actualStock === Number(old?.actualStock ?? 0)) continue;
      const warehouseId = findFacility(wh.warehouseName)?.warehouseId;
      if (!warehouseId || warehouseStocks.some(s => s.warehouseId === warehouseId))
        return alert('Kho không hợp lệ hoặc bị trùng: ' + wh.warehouseName);
      warehouseStocks.push({ warehouseId, quantity: wh.actualStock });
    }

    // Chuẩn bị payload chuẩn gửi đến backend ASP.NET Core & MediatR
    const apiPayload: any = {
      code: savedItem.code,
      name: savedItem.name,
      type: savedItem.category === 'Nguyên vật liệu' ? 'RAW_MATERIAL' : 'FINISHED',
      categoryName: savedItem.subCategory || savedItem.category,
      uom: savedItem.uom,
      standardPrice: savedItem.standardPrice,
      // Chỉ gửi giá vốn khi người dùng thực sự sửa; kèm phạm vi kho (rỗng = toàn hệ thống)
      costPrice: applyCostScope === 'KEEP_EXISTING' ? undefined : numEnteredCost,
      costWarehouseIds:
        applyCostScope === 'BRANCH'
          ? targetBranchesForCost
              .map((b) => findFacility(b)?.warehouseId)
              .filter((id): id is number => typeof id === 'number' && id > 0)
          : undefined,
      minSafeStock: savedItem.minSafeStock,
      maxSafeStock: savedItem.maxSafeStock,
      // MRP: thời gian giao; khi sửa mà để trống thì xóa giá trị cũ
      leadTimeDays: savedItem.leadTimeDays ?? undefined,
      clearLeadTime: editingItem && savedItem.leadTimeDays == null ? true : undefined,
      // Tạo mới để trống thì không gửi; khi sửa gửi chuỗi rỗng để xóa mã vạch cũ
      barcode: editingItem ? savedItem.barcode : savedItem.barcode || undefined,
      brand: editingItem ? savedItem.brand ?? '' : savedItem.brand,
      weight: savedItem.weight,
      dimensions: savedItem.dimensions ? JSON.stringify(savedItem.dimensions) : undefined,
      locationName: editingItem ? savedItem.locationName ?? '' : savedItem.locationName,
      isDirectSale: savedItem.isDirectSale,
      hasRewardPoints: savedItem.hasRewardPoints,
      imageUrl: savedItem.imageUrl,
      description: editingItem ? savedItem.description ?? '' : savedItem.description,
      warehouseStocks,
      createdAt: new Date().toISOString(),
      ...toApiUnitConfig(savedItem.units ?? [], savedItem.attributes ?? [], savedItem.variants ?? []),
      // Có mã nhóm hàng cùng loại: gửi nguyên variants_json để lưu kèm mã nhóm
      ...(!editingItem && siblingGroups.length > 0
        ? {
            variantsJson: buildVariantsJson({
              units: savedItem.units ?? [],
              attributes: savedItem.attributes ?? [],
              variants: savedItem.variants ?? [],
              supplier: savedItem.supplier,
              groupCode: savedItem.groupCode,
            }),
          }
        : {}),
    };

    setIsSaving(true);
    try {
      let numericId = editingItem ? await resolveNumericProductId(editingItem) : undefined;

      // Lỗi API được ném ra ngoài để báo cho người dùng (không giả vờ "đã lưu" khi DB chưa được cập nhật)
      if (editingItem && !numericId) throw new Error('Không tìm thấy hàng hóa cần cập nhật.');
      if (editingItem && numericId) {
        const updateRes = await productService.updateProduct(numericId, apiPayload);
        const updated = updateRes as Partial<{ productId: number; categoryName: string; variantsJson: string }> | null;
        savedItem.variants = savedCodes(savedItem.variants ?? [], updated?.variantsJson);
        savedItem.productId = updated?.productId || numericId;
        if (updated?.categoryName) savedItem.subCategory = updated.categoryName;
      } else {
        const createRes = await productService.createProduct(apiPayload);
        const created = createRes as (typeof createRes & Partial<{ productId: number; createdAt: string; categoryName: string; variantsJson: string }>) | null;
        if (created) {
          savedItem.code = created.code || finalCode;
          savedItem.variants = savedCodes(savedItem.variants ?? [], created.variantsJson);
          if (siblingGroups.length) savedItem.groupCode = savedItem.code;
          if (savedItem.stockCardRecent?.[0]) savedItem.stockCardRecent[0].docCode = 'NK-' + savedItem.code;
          savedItem.productId = created.productId || (Number(created.id) ? Number(created.id) : undefined);
          savedItem.id = String(created.id || created.productId || savedItem.id);
          if (created.createdAt) savedItem.createdAt = formatRealDateTime(created.createdAt);
          if (created.categoryName) savedItem.subCategory = created.categoryName;
        }
        numericId = savedItem.productId;
      }

      const siblingErrors: string[] = [];
      // Tạo các hàng cùng loại (giá trị thuộc tính còn lại) rồi nạp lại danh sách từ DB
      if (!editingItem && numericId && siblingGroups.length > 0 && savedItem.groupCode) {
        const res = await createSameTypeProducts(savedItem, siblingGroups, {
          units: savedItem.units ?? [],
          attrName: formAttributes[0]?.name || 'THUỘC TÍNH',
          groupCode: savedItem.groupCode,
          baseName: siblingBaseName,
        });
        setProductsReloadTick((t) => t + 1);
        if (res.errors.length > 0) siblingErrors.push(...res.errors.map((e) => `Hàng cùng loại ${e}`));
      }

      if (siblingErrors.length > 0) {
        alert(`Đã lưu hàng chính nhưng không tạo được một số hàng cùng loại:\n${siblingErrors.join('\n')}`);
      } else {
        showToast(editingItem ? `Đã cập nhật hàng hóa: ${savedItem.name}` : `Tạo mới hàng hóa thành công: ${savedItem.name}`);
      }

      // Cập nhật React state và lưu cache LocalStorage
      let updatedList: GoodsItem[];
      if (editingItem) {
        updatedList = goods.map((g) => (g.id === editingItem.id || g.code.toUpperCase() === editingItem.code.toUpperCase() ? savedItem : g));
      } else {
        // Hàng hóa mới tạo sau luôn được đưa lên TRÊN CÙNG (index 0)
        updatedList = [savedItem, ...goods.filter((g) => g.id !== savedItem.id && g.code.toUpperCase() !== savedItem.code.toUpperCase())];
      }

      setGoods(updatedList);
      setExpandedRowId(savedItem.id);

      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updatedList));
        } catch (err) {
          console.warn('Lỗi ghi localStorage:', err);
        }
      }

      if (keepOpen) {
        handleOpenCreate();
      } else {
        setEditModalOpen(false);
      }
    } catch (err: any) {
      logApiError('Lỗi lưu CSDL:', err);
      alert(err?.message || 'Không thể lưu hàng hóa. Vui lòng thử lại.');
    } finally {
      setIsSaving(false);
    }
  };

  // Ngừng kinh doanh / Cho phép kinh doanh lại một mặt hàng
  const handleToggleBusinessStatus = async (item: GoodsItem) => {
    const numericId = item.productId || (Number(item.id) ? Number(item.id) : undefined);
    if (!numericId) return;
    const stopping = item.status !== 'DISCONTINUED';
    if (
      stopping &&
      !window.confirm(
        `Ngừng kinh doanh "${item.name}" (${item.code})?\n\nHàng ngừng kinh doanh sẽ không tìm thấy khi bán hàng, nhập hàng và chuyển hàng. Có thể cho phép kinh doanh lại bất cứ lúc nào.`
      )
    ) {
      return;
    }
    try {
      const isActive = await productService.toggleProductStatus(numericId);
      const nextStatus: GoodsItem['status'] = isActive ? 'ACTIVE' : 'DISCONTINUED';
      const updated = goods.map((g) => (g.id === item.id ? { ...g, status: nextStatus } : g));
      setGoods(updated);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // bỏ qua khi không ghi được cache
        }
      }
      showToast(
        isActive
          ? `Đã cho phép kinh doanh lại ${item.code}`
          : `Đã ngừng kinh doanh ${item.code}`
      );
    } catch (err) {
      alert(`Không thể cập nhật trạng thái: ${err instanceof Error ? err.message : 'Thao tác thất bại'}`);
    }
  };

  const handleDeleteItem = async (item: GoodsItem) => {
    // 1. Kiểm tra nếu sản phẩm đang có khách đặt hàng
    const stockInfo = getProductStockForWarehouse(item, warehouseFilter);
    const reservedQty = stockInfo.reserved || item.reservedQuantity || 0;
    if (reservedQty > 0) {
      if (
        window.confirm(
          `Sản phẩm "${item.name}" (${item.code}) đang có đơn đặt hàng từ khách (Khách đặt: ${reservedQty.toLocaleString('vi-VN')} ${item.uom}).\n\n` +
          `Chưa xóa được hàng đang có trong đơn đặt hàng chưa hoàn thành. Hãy hoàn thành hoặc hủy đơn đặt trước khi xóa.\n\n` +
          `Bạn có muốn chuyển mặt hàng này sang trạng thái "Ngừng kinh doanh" để ẩn đi không?`
        )
      ) {
        try {
          const numericId = item.productId || (Number(item.id) ? Number(item.id) : undefined);
          if (numericId) {
            await productService.updateProduct(numericId, { isActive: false });
          }
          const updated = goods.map((g) => (g.id === item.id ? { ...g, status: 'DISCONTINUED' as const } : g));
          setGoods(updated);
          if (typeof window !== 'undefined') {
            localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
          }
          showToast(`Đã chuyển sản phẩm ${item.code} sang trạng thái Ngừng kinh doanh!`);
        } catch (err: any) {
          alert(`Lỗi khi cập nhật trạng thái: ${err?.message || 'Thao tác thất bại'}`);
        }
      }
      return;
    }

    // 2. Hỏi xác nhận (giống KiotViet). Hàng đã có chứng từ thì máy chủ xoá mềm: tồn về 0 (ghi thẻ kho điều chỉnh),
    //    chứng từ cũ hiện mã "mã{DEL}"; hàng chưa có chứng từ thì xoá hẳn.
    const stockLeft = totalStockOf(item);
    const confirmText =
      stockLeft !== 0
        ? `Hệ thống sẽ điều chỉnh tồn kho về 0 vì hàng hóa "${item.name}" (${item.code}) còn tồn ${stockLeft.toLocaleString('vi-VN', { maximumFractionDigits: 3 })} ${item.uom}, sẽ ảnh hưởng tới giá trị kho trong các báo cáo. Bạn có chắc chắn muốn xóa?`
        : `Bạn có chắc chắn muốn xóa hàng hóa "${item.name}" (${item.code})?`;
    if (window.confirm(`${confirmText}\n\nHàng đã có chứng từ thì chứng từ cũ vẫn giữ, mã hàng trên đó hiện thành "${item.code}{DEL}".`)) {
      try {
        const numericId = item.productId || (Number(item.id) ? Number(item.id) : undefined);
        if (numericId) {
          await productService.deleteProduct(numericId);
        }
        const updated = goods.filter((g) => g.id !== item.id);
        setGoods(updated);
        if (expandedRowId === item.id) setExpandedRowId(null);
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
          } catch (err) {
            console.warn('Lỗi ghi localStorage khi xóa:', err);
          }
        }
        showToast(`Đã xóa hàng hóa ${item.code}`);
      } catch (err: any) {
        logApiError('Lỗi khi xóa khỏi CSDL:', err);
        const errMsg = err?.message || 'Thao tác xóa thất bại';
        if (
          window.confirm(
            `Không thể xóa: ${errMsg}\n\n` +
            `Bạn có muốn chuyển sang trạng thái "Ngừng kinh doanh" để ẩn mặt hàng này khỏi danh mục bán không?`
          )
        ) {
          try {
            const numericId = item.productId || (Number(item.id) ? Number(item.id) : undefined);
            if (numericId) {
              await productService.updateProduct(numericId, { isActive: false });
            }
            const updated = goods.map((g) => (g.id === item.id ? { ...g, status: 'DISCONTINUED' as const } : g));
            setGoods(updated);
            if (typeof window !== 'undefined') {
              localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
            }
            showToast(`Đã chuyển sản phẩm ${item.code} sang Ngừng kinh doanh!`);
          } catch {}
        }
      }
    }
  };

  // Filtered List kết hợp cả thanh tìm kiếm + bộ lọc nâng cao StockFlow (Ảnh 2 & 3)
  const filteredGoods = goods.filter((item) => {
    const matchSearch =
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      item.code.toLowerCase().includes(search.toLowerCase()) ||
      item.subCategory.toLowerCase().includes(search.toLowerCase()) ||
      item.barcode.includes(search) ||
      (item.brand && item.brand.toLowerCase().includes(search.toLowerCase())) ||
      // Mã hàng cùng loại / đơn vị quy đổi (VD SP004346 = "túi" của SP004345) → ra hàng chính chứa nó
      (item.variants ?? []).some((v) => (v.code || '').toLowerCase().includes(search.toLowerCase())) ||
      // Tên hàng kèm đơn vị (VD "chibi hồng bịch")
      (item.variants ?? []).some((v) => `${item.name} ${v.unitName}`.toLowerCase().includes(search.toLowerCase()));

    if (!matchSearch) return false;

    // Header Category Filter Tabs (Tất cả, Đã gắn sao, Cảnh báo tồn thấp)
    if (categoryFilter === 'LOW_STOCK') {
      const stockInfo = getProductStockForWarehouse(item, warehouseFilter);
      if (stockInfo.minSafe <= 0 || stockInfo.actual >= stockInfo.minSafe) return false;
    }

    if (categoryFilter === 'STARRED') {
      if (!item.isStarred) return false;
    }

    // ─── 1. Nhóm hàng (Category / SubCategory) - Hỗ trợ chọn nhiều nhóm (Multi-select) ───
    const selectedCats = filterSidebarState.categories && filterSidebarState.categories.length > 0
      ? filterSidebarState.categories
      : (filterSidebarState.category?.trim() ? [filterSidebarState.category.trim()] : []);

    if (selectedCats.length > 0) {
      // So khớp đúng tên nhóm (cùng khoá với số đếm categoryCounts). Không so "chứa chuỗi" và không so loại hàng
      // (item.category = Thành phẩm / Nguyên vật liệu): trước đây chọn nhóm "Thành phẩm" ra cả hàng nhóm khác,
      // chọn "hàng hóa" ra cả hàng nhóm "Hàng hóa thường".
      const itemCat = (item.subCategory || item.category || '').trim().toLowerCase();
      if (!selectedCats.some((c) => c.trim().toLowerCase() === itemCat)) return false;
    }

    // ─── 2. Tồn kho (Tiêu chí tồn: below_min, above_max, in_stock, out_of_stock, custom) ───
    const itemStock = getProductStockForWarehouse(item, warehouseFilter);
    if (filterSidebarState.stockCriteria === 'below_min') {
      if (itemStock.minSafe <= 0 || itemStock.actual >= itemStock.minSafe) return false;
    } else if (filterSidebarState.stockCriteria === 'above_max') {
      if (itemStock.maxSafe <= 0 || itemStock.actual <= itemStock.maxSafe) return false;
    } else if (filterSidebarState.stockCriteria === 'in_stock') {
      if (itemStock.actual <= 0) return false;
    } else if (filterSidebarState.stockCriteria === 'out_of_stock') {
      if (itemStock.actual > 0) return false;
    } else if (filterSidebarState.stockCriteria === 'custom') {
      if (typeof filterSidebarState.customStockMin === 'number' && itemStock.actual < filterSidebarState.customStockMin) {
        return false;
      }
      if (typeof filterSidebarState.customStockMax === 'number' && itemStock.actual > filterSidebarState.customStockMax) {
        return false;
      }
    }

    // ─── 3. Dự kiến hết hàng (Tính toán dựa trên số ngày thực tế) ───
    if (filterSidebarState.expectedOutOfStockPeriod && filterSidebarState.expectedOutOfStockPeriod !== 'Toàn thời gian') {
      const p = filterSidebarState.expectedOutOfStockPeriod;
      const runOut = calculateDaysUntilOutOfStock(itemStock.actual, itemStock.minSafe, item.stockCardRecent);
      if (runOut.days === null) return false;
      if (['Hôm nay', 'Ngày mai'].includes(p) && runOut.days > 1) return false;
      if (['3 ngày tới'].includes(p) && runOut.days > 3) return false;
      if (['5 ngày tới'].includes(p) && runOut.days > 5) return false;
      if (['7 ngày tới', 'Tuần này', 'Tuần tới'].includes(p) && runOut.days > 7) return false;
      if (['15 ngày tới', '2 tuần tới'].includes(p) && runOut.days > 15) return false;
      if (['Tháng này', 'Tháng tới', '30 ngày tới'].includes(p) && runOut.days > 30) return false;
    }

    // ─── 4. Thời gian tạo ───
    if (filterSidebarState.createdDateFrom || filterSidebarState.createdDateTo) {
      const itemDate = parseDateToComparable(item.createdAt);
      if (itemDate) {
        if (filterSidebarState.createdDateFrom) {
          const fromDate = parseDateToComparable(filterSidebarState.createdDateFrom);
          if (fromDate) {
            const startOfDay = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate(), 0, 0, 0, 0);
            if (itemDate < startOfDay) return false;
          }
        }
        if (filterSidebarState.createdDateTo) {
          const toDate = parseDateToComparable(filterSidebarState.createdDateTo);
          if (toDate) {
            const endOfDay = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate(), 23, 59, 59, 999);
            if (itemDate > endOfDay) return false;
          }
        }
      }
    } else if (filterSidebarState.createdPeriod && filterSidebarState.createdPeriod !== 'Toàn thời gian') {
      const p = filterSidebarState.createdPeriod;
      const itemDate = parseDateToComparable(item.createdAt);
      if (itemDate) {
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (p === 'Hôm nay') {
          if (itemDate < startOfToday) return false;
        } else if (p === 'Hôm qua') {
          const yesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
          if (itemDate < yesterday || itemDate >= startOfToday) return false;
        } else if (p === 'Tuần này' || p === '7 ngày qua') {
          const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          if (itemDate < sevenDaysAgo) return false;
        } else if (p === 'Tháng này' || p === '30 ngày qua') {
          const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          if (itemDate < thirtyDaysAgo) return false;
        }
      }
    }

    // ─── 5. Thuộc tính: mỗi ô lọc một thuộc tính thật (VD MÀU SẮC = "đỏ") ───
    for (const [attrName, rawQuery] of Object.entries(filterSidebarState.attrValues ?? {})) {
      const query = rawQuery.trim().toLowerCase();
      if (!query) continue;
      const attrKey = attrName.trim().toLowerCase();
      const matchAttr = item.attributes?.some(
        (a) => a.name.trim().toLowerCase() === attrKey && a.values.some((v) => v.toLowerCase().includes(query))
      );
      if (!matchAttr) return false;
    }

    // ─── 6. Nhà cung cấp (Hỗ trợ chọn nhiều - Multi-select) ───
    const selectedSuppliers = (filterSidebarState.suppliers && filterSidebarState.suppliers.length > 0)
      ? filterSidebarState.suppliers
      : filterSidebarState.supplier?.trim() ? [filterSidebarState.supplier.trim()] : [];
    if (selectedSuppliers.length > 0) {
      const matchSup = selectedSuppliers.some(
        (s) => item.supplier && item.supplier.toLowerCase().includes(s.toLowerCase())
      );
      if (!matchSup) return false;
    }

    // ─── 7. Vị trí (Hỗ trợ chọn nhiều - Multi-select) ───
    const selectedLocations = (filterSidebarState.locations && filterSidebarState.locations.length > 0)
      ? filterSidebarState.locations
      : filterSidebarState.location?.trim() ? [filterSidebarState.location.trim()] : [];
    if (selectedLocations.length > 0) {
      const matchLoc = selectedLocations.some(
        (l) => item.locationName && item.locationName.toLowerCase().includes(l.toLowerCase())
      );
      if (!matchLoc) return false;
    }

    // ─── 9. Bán trực tiếp (Tất cả / Có / Không) ───
    if (filterSidebarState.directSale === 'yes' && item.isDirectSale === false) return false;
    if (filterSidebarState.directSale === 'no' && item.isDirectSale === true) return false;

    // ─── 10. Trạng thái hàng hóa (Hàng đang kinh doanh / Hàng ngừng kinh doanh / Tất cả) ───
    if (filterSidebarState.businessStatus === 'active' && item.status !== 'ACTIVE') return false;
    if (filterSidebarState.businessStatus === 'inactive' && item.status !== 'DISCONTINUED') return false;

    // Các mặt hàng hiển thị thì ở tất cả các kho đều giống nhau,
    // số lượng tồn kho sẽ thay đổi tương ứng theo chi nhánh được chọn.
    return true;
  });

  // Gợi ý tìm kiếm: lấy đúng các hàng đang khớp bảng (tối đa 30)
  // Gợi ý theo từng đơn vị (mã, giá, tồn của đúng đơn vị đó), giống ô tìm hàng ở màn Bán hàng
  const searchSuggestions: UnitSuggestion[] = unitSuggestionsOf(filteredGoods, search, 30);
  // Hộp thoại Thiết lập ĐVT & thuộc tính: giá trị thuộc tính của chính hàng đang sửa (dòng của nó: giá vốn / tồn chỉ xem)
  const configOwnRowValue = splitSameTypeConfig(tempAttributes, [], configSiblingValues, configOwnValue).ownValue;

  // Tự động reset trang về 1 khi từ khóa tìm kiếm hoặc bộ lọc thay đổi
  useEffect(() => {
    setCurrentPage(1);
  }, [search, categoryFilter, filterSidebarState, warehouseFilter]);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // Tính toán dữ liệu phân trang
  // Hàng cùng nhóm (hàng hóa cùng loại) gộp thành một dòng cha; phân trang theo dòng hiển thị
  const catalogEntries = buildCatalogEntries(filteredGoods, search);
  const totalItems = catalogEntries.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);
  const displayedEntries = catalogEntries.slice(startIndex, endIndex);
  // Các hàng trên trang (kể cả hàng con trong dòng cha) – dùng cho chọn tất cả trên trang
  const displayedGoods = Array.from(
    new Set(displayedEntries.flatMap((e) => (e.kind === 'group' ? e.members : [e.item])))
  );

  // Tổng số lượng mã hàng (bao gồm cả các biến thể hàng hóa cùng loại)
  // Tính thẳng (React Compiler tự ghi nhớ; useMemo theo filteredGoods làm compiler bỏ qua cả màn hình)
  const totalSkuCount = filteredGoods.reduce(
    (sum, g) => sum + (g.variants && g.variants.length > 0 ? g.variants.length : 1),
    0
  );

  // KPI Metrics (Tính toán theo chi nhánh kho đang chọn)
  const totalSku = goods.length;
  const starredCount = goods.filter((g) => g.isStarred).length;
  const lowStockCount = goods.filter((g) => {
    const stockInfo = getProductStockForWarehouse(g, warehouseFilter);
    return stockInfo.minSafe > 0 && stockInfo.actual < stockInfo.minSafe;
  }).length;
  const totalAvailableQty = goods.reduce((sum, g) => {
    const stockInfo = getProductStockForWarehouse(g, warehouseFilter);
    return sum + stockInfo.available;
  }, 0);
  const totalReservedQty = goods.reduce((sum, g) => {
    const stockInfo = getProductStockForWarehouse(g, warehouseFilter);
    return sum + stockInfo.reserved;
  }, 0);

  // ─── Tích ô vuông (Checkbox Selection) ──────────────────────────────────
  const handleToggleSelectItem = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setSelectedItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleToggleSelectAll = () => {
    const currentDisplayedIds = displayedGoods.map((g) => g.id);
    const allCurrentSelected = currentDisplayedIds.length > 0 && currentDisplayedIds.every((id) => selectedItemIds.includes(id));
    if (allCurrentSelected) {
      setSelectedItemIds((prev) => prev.filter((id) => !currentDisplayedIds.includes(id)));
    } else {
      setSelectedItemIds((prev) => Array.from(new Set([...prev, ...currentDisplayedIds])));
    }
  };

  const handleClearSelection = () => {
    setSelectedItemIds([]);
  };

  // ─── Đánh dấu sao vàng / cam (Star / Bookmark) ──────────────────────────
  const handleToggleStar = (itemId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setGoods((prevGoods) => {
      let isNowStarred = false;
      const updated = prevGoods.map((g) => {
        if (g.id === itemId) {
          isNowStarred = !g.isStarred;
          return { ...g, isStarred: isNowStarred };
        }
        return g;
      });
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      showToast(isNowStarred ? 'Đã đánh dấu sao mặt hàng (Quan tâm)' : 'Đã bỏ đánh dấu sao mặt hàng');
      return updated;
    });
  };

  // Bulk actions cho các mặt hàng được tích chọn
  const handleBulkStar = (starVal: boolean) => {
    if (selectedItemIds.length === 0) return;
    setGoods((prevGoods) => {
      const updated = prevGoods.map((g) => {
        if (selectedItemIds.includes(g.id)) {
          return { ...g, isStarred: starVal };
        }
        return g;
      });
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return updated;
    });
    setBulkActionMenuOpen(false);
    showToast(starVal ? `Đã gắn sao cho ${selectedItemIds.length} mặt hàng` : `Đã bỏ gắn sao cho ${selectedItemIds.length} mặt hàng`);
  };

  const handleBulkDelete = async () => {
    if (selectedItemIds.length === 0) return;

    // Phân loại các sản phẩm đã chọn: có khách đặt vs chưa có khách đặt
    const itemsWithOrders = selectedItemIds
      .map((id) => goods.find((g) => g.id === id))
      .filter((g): g is GoodsItem => {
        if (!g) return false;
        const s = getProductStockForWarehouse(g, warehouseFilter);
        return (s.reserved || g.reservedQuantity || 0) > 0;
      });

    if (itemsWithOrders.length > 0) {
      const orderNames = itemsWithOrders.map((i) => `• ${i.code} - ${i.name}`).slice(0, 3).join('\n');
      const moreText = itemsWithOrders.length > 3 ? `\nvà ${itemsWithOrders.length - 3} sản phẩm khác` : '';
      alert(
        `Trong số các mặt hàng đã chọn, có ${itemsWithOrders.length} sản phẩm đang có đơn đặt hàng từ khách:\n${orderNames}${moreText}\n\n` +
        `Hãy hoàn thành hoặc hủy các đơn đặt hàng này trước khi xóa.`
      );
      return;
    }

    // Hàng còn tồn vẫn xóa được (giống KiotViet): máy chủ điều chỉnh tồn về 0, báo trước để người dùng biết
    const withStock = selectedItemIds
      .map((id) => goods.find((g) => g.id === id))
      .filter((g): g is GoodsItem => !!g && totalStockOf(g) !== 0);
    const stockWarning =
      withStock.length > 0
        ? `\n\nHệ thống sẽ điều chỉnh tồn kho về 0 cho ${withStock.length} mặt hàng còn tồn (ảnh hưởng tới giá trị kho trong các báo cáo):\n` +
          withStock
            .slice(0, 5)
            .map((g) => `• ${g.code}: ${totalStockOf(g).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} ${g.uom}`)
            .join('\n') +
          (withStock.length > 5 ? `\nvà ${withStock.length - 5} mặt hàng khác` : '')
        : '';
    if (!window.confirm(`Bạn có chắc chắn muốn xóa ${selectedItemIds.length} mặt hàng đã chọn?${stockWarning}\n\nHàng đã có chứng từ thì chứng từ cũ vẫn giữ, mã hàng trên đó hiện thêm "{DEL}".`)) return;

    let successCount = 0;
    const failedItems: string[] = [];
    // Lý do backend trả về → các mã hàng bị chặn vì lý do đó (VD còn tồn kho, đã có thẻ kho, đã có đơn hàng)
    const failedByReason = new Map<string, string[]>();
    const deletedIds: string[] = [];

    for (const id of selectedItemIds) {
      const it = goods.find((g) => g.id === id);
      if (!it) continue;
      const numId = it.productId || (Number(it.id) ? Number(it.id) : undefined);
      if (numId) {
        try {
          await productService.deleteProduct(numId);
          deletedIds.push(id);
          successCount++;
        } catch (err) {
          failedItems.push(it.code);
          const reason = err instanceof Error && err.message ? err.message : 'Không xóa được.';
          failedByReason.set(reason, [...(failedByReason.get(reason) ?? []), it.code]);
        }
      } else {
        deletedIds.push(id);
        successCount++;
      }
    }

    if (deletedIds.length > 0) {
      setGoods((prev) => {
        const updated = prev.filter((g) => !deletedIds.includes(g.id));
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return updated;
      });
    }

    setSelectedItemIds([]);
    setBulkActionMenuOpen(false);

    if (failedItems.length > 0) {
      const reasons = Array.from(failedByReason.entries())
        .map(([reason, codes]) => `• ${codes.join(', ')}:\n   ${reason}`)
        .join('\n\n');
      alert(`Đã xóa ${successCount} mặt hàng. Có ${failedItems.length} mặt hàng không thể xóa:\n\n${reasons}`);
    } else {
      showToast(`Đã xóa ${successCount} mặt hàng thành công!`);
    }
  };

  // Ngừng / cho phép kinh doanh lại hàng loạt: dùng lại PATCH /api/Products/{id}/toggle-status cho từng hàng
  // chưa ở trạng thái đích (hàng đã đúng trạng thái thì bỏ qua). Chạy 6 yêu cầu song song để vài trăm hàng không phải chờ lần lượt.
  const handleBulkSetBusinessStatus = async (activate: boolean) => {
    const nextStatus: GoodsItem['status'] = activate ? 'ACTIVE' : 'DISCONTINUED';
    const action = activate ? 'Cho phép kinh doanh lại' : 'Ngừng kinh doanh';
    const targets = selectedItemIds
      .map((id) => goods.find((g) => g.id === id))
      .filter((g): g is GoodsItem => !!g && g.status !== nextStatus);
    const skipped = selectedItemIds.length - targets.length;
    if (targets.length === 0) {
      return alert(activate ? 'Các hàng đã chọn đều đang kinh doanh.' : 'Các hàng đã chọn đều đang ở trạng thái Ngừng kinh doanh.');
    }
    const note = activate
      ? 'Hàng được kinh doanh lại sẽ tìm thấy khi bán hàng, nhập hàng và chuyển hàng.'
      : 'Hàng ngừng kinh doanh sẽ không tìm thấy khi bán hàng, nhập hàng và chuyển hàng. Có thể cho phép kinh doanh lại bất cứ lúc nào.';
    if (
      !window.confirm(
        `${action} ${targets.length} mặt hàng đã chọn?` +
          (skipped > 0 ? ` (${skipped} hàng ${activate ? 'đang kinh doanh' : 'đã ngừng kinh doanh'} sẽ được bỏ qua)` : '') +
          `\n\n${note}`
      )
    ) {
      return;
    }

    setIsBulkUpdatingStatus(true);
    const doneIds = new Set<string>();
    const failedByReason = new Map<string, string[]>();
    const queue = [...targets];
    const worker = async () => {
      for (let it = queue.shift(); it; it = queue.shift()) {
        const numId = it.productId || (Number(it.id) ? Number(it.id) : undefined);
        try {
          if (!numId) throw new Error('Không tìm thấy mã hàng trên máy chủ.');
          let isActive = await productService.toggleProductStatus(numId);
          // Danh sách cũ (máy chủ đã ở trạng thái đích từ trước) → lần đảo vừa rồi làm ngược lại, đảo thêm lần nữa
          if (isActive !== activate) isActive = await productService.toggleProductStatus(numId);
          if (isActive !== activate) throw new Error('Máy chủ chưa đổi được trạng thái.');
          doneIds.add(it.id);
        } catch (err) {
          const reason = err instanceof Error && err.message ? err.message : 'Thao tác thất bại.';
          failedByReason.set(reason, [...(failedByReason.get(reason) ?? []), it.code]);
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(6, targets.length) }, worker));
    } finally {
      setIsBulkUpdatingStatus(false);
    }

    if (doneIds.size > 0) {
      setGoods((prev) => {
        const updated = prev.map((g) => (doneIds.has(g.id) ? { ...g, status: nextStatus } : g));
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(STOCKFLOW_GOODS_STORAGE_KEY, JSON.stringify(updated));
          } catch {
            // bỏ qua khi không ghi được cache
          }
        }
        return updated;
      });
    }
    setSelectedItemIds([]);

    if (failedByReason.size > 0) {
      const failedCount = Array.from(failedByReason.values()).reduce((n, codes) => n + codes.length, 0);
      const reasons = Array.from(failedByReason.entries())
        .map(([reason, codes]) => `• ${codes.join(', ')}:\n   ${reason}`)
        .join('\n\n');
      alert(`Đã ${action.toLowerCase()} ${doneIds.size} mặt hàng. Có ${failedCount} mặt hàng không cập nhật được:\n\n${reasons}`);
    } else {
      showToast(`Đã ${action.toLowerCase()} ${doneIds.size} mặt hàng`);
    }
  };

  const handleBulkPrintBarcode = () => {
    if (selectedItemIds.length === 0) return;
    showToast(`Đang kết xuất và gửi lệnh in tem mã vạch cho ${selectedItemIds.length} mặt hàng...`);
  };

  const handleBulkExportExcel = () => {
    if (selectedItemIds.length === 0) return;
    const items = goods.filter((g) => selectedItemIds.includes(g.id));
    setItemsToExport(items);
    setIsExportModalOpen(true);
  };

  const handleExportSuccess = (result: { fileName: string; workbook: any }) => {
    setLastExportedFile(result);
    setIsExportDockOpen(true);
    showToast(`Đã xuất thành công tệp ${result.fileName}`);
  };

  const handleImportSuccess = (importedCount: number, fileName: string, newGoods: GoodsItem[], serverMessage?: string) => {
    // Hiện tạm danh sách đọc từ file cho nhanh, rồi tải lại từ DB để có mã sản phẩm thật, ảnh server đã tải,
    // tồn kho / giá vốn theo kho (trước đây giữ bản đọc từ file tới khi F5). Không ghi bản tạm vào cache.
    setGoods(newGoods);
    setProductsReloadTick((t) => t + 1);
    setLastExportedFile({ fileName: fileName, workbook: null });
    setIsExportDockOpen(true);
    // Thông báo của máy chủ cho biết cả số ảnh không tải được (nếu có)
    showToast(serverMessage || `Nhập dữ liệu thành công! Đã xử lý ${importedCount} mặt hàng từ file.`);
  };

  // Quick tag suggestions for attribute modal
  const getQuickTagOptions = (attrName: string) => {
    const norm = attrName.toUpperCase();
    if (norm.includes('HƯƠNG') || norm.includes('VỊ') || norm.includes('FLAVOR')) {
      return ['Dâu', 'Vani', 'Socola', 'Cam', 'Táo', 'Nho', 'Chuối', 'Trà Xanh'];
    }
    if (norm.includes('MÀU') || norm.includes('COLOR')) {
      return ['Đỏ', 'Xanh Dương', 'Xanh Lá', 'Vàng', 'Trắng', 'Đen', 'Xám', 'Gỗ Sồi'];
    }
    if (norm.includes('SIZE') || norm.includes('CỠ')) {
      return ['S', 'M', 'L', 'XL', 'XXL', 'Freesize'];
    }
    if (norm.includes('CHẤT') || norm.includes('LIỆU')) {
      return ['Nano PVC', 'PU Dát Vàng', 'Nhôm Anode', 'Than Tre', 'Inox 304'];
    }
    return ['Loại 1', 'Loại 2', 'Cao cấp', 'Tiêu chuẩn'];
  };

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col bg-transparent overflow-hidden select-none text-[13px] text-[#15171a] font-sans relative">
      {blocked && <div role="alert" className="fixed top-16 right-6 z-[99999] max-w-sm rounded-lg bg-rose-700 px-4 py-3 text-sm text-white shadow-lg">{blocked}</div>}
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-8 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-lg shadow-xl text-xs font-semibold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 size={16} className="text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 1. Header Toolbar Bar
          relative z-[25]: cao hơn sidebar lọc và tiêu đề bảng (sticky z-20) để dropdown gợi ý tìm kiếm không bị đè,
          nhưng thấp hơn thanh menu chính (Sidebar.tsx, z-30) để menu xổ xuống không bị header đè */}
      <header className="relative z-[25] min-h-12 bg-white/84 backdrop-blur-[2px] border-b border-slate-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0">
        {/* Left: Title & Search bar */}
        <div className="flex items-center gap-4 flex-1 basis-[320px] min-w-[260px] max-w-xl">
          <h1 className="text-[20px] font-bold text-[#15171a] leading-7 tracking-tight whitespace-nowrap">
            Hàng hóa
          </h1>

          <div className="relative flex-1" ref={searchBoxRef}>
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#677484] pointer-events-none"
            />
            <input
              type="text"
              maxLength={255}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setShowSearchSuggest(true);
                setSuggestActiveIdx(0);
              }}
              onFocus={() => setShowSearchSuggest(true)}
              onKeyDown={(e) => {
                if (!showSearchSuggest || searchSuggestions.length === 0) {
                  if (e.key === 'Escape') setShowSearchSuggest(false);
                  return;
                }
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSuggestActiveIdx((i) => Math.min(i + 1, searchSuggestions.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSuggestActiveIdx((i) => Math.max(i - 1, 0));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const picked = searchSuggestions[suggestActiveIdx];
                  if (picked) handleSelectSearchSuggestion(picked);
                } else if (e.key === 'Escape') {
                  setShowSearchSuggest(false);
                }
              }}
              placeholder="Theo mã, tên hàng, mã vạch hoặc thương hiệu..."
              className="w-full h-8 pl-8 pr-3 rounded-full bg-[#f7f8f9] border border-slate-200 text-[13px] text-[#15171a] placeholder-[#677484] focus:outline-none focus:border-[#0070f4] focus:bg-white transition"
            />

            {/* Dropdown gợi ý hàng hóa */}
            {showSearchSuggest && search.trim() && (
              <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-[8px] shadow-[rgba(169,180,203,0.32)_0px_8px_20px_0px] z-50 max-h-[420px] overflow-y-auto divide-y divide-slate-100">
                {searchSuggestions.length === 0 ? (
                  <div className="p-4 text-center text-[13px] text-[#677484]">
                    Không tìm thấy hàng hóa phù hợp với &quot;{search.trim()}&quot;
                  </div>
                ) : (
                  searchSuggestions.map((row, idx) => {
                    const item = row.item;
                    const stockInfo = getProductStockForWarehouse(item, warehouseFilter);
                    // Tồn, khách đặt quy theo đơn vị của dòng (tồn lưu theo đơn vị cơ bản)
                    const inUnit = (n: number) => Math.round((n / row.rate) * 100) / 100;
                    const actual = inUnit(stockInfo.actual);
                    const reserved = inUnit(stockInfo.reserved || item.reservedQuantity || 0);
                    return (
                      <button
                        key={row.key}
                        type="button"
                        onMouseEnter={() => setSuggestActiveIdx(idx)}
                        onClick={() => handleSelectSearchSuggestion(row)}
                        className={`w-full text-left px-3 py-2.5 flex items-center gap-3 transition cursor-pointer ${
                          idx === suggestActiveIdx ? 'bg-[#eff6ff]' : 'bg-white'
                        }`}
                      >
                        <ProductThumb src={item.imageUrl} alt={item.name} size={44} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-bold text-[#15171a] truncate">
                            {item.name}{' - '}
                            <span className="font-medium text-[#f97316]">{row.unitName}</span>
                          </div>
                          <div className="text-[12px] text-[#677484] truncate">
                            {row.code}
                            <span className="mx-1">•</span>
                            Giá bán: {(row.salePrice || 0).toLocaleString('vi-VN')}
                          </div>
                          <div className="text-[12px] text-[#677484]">
                            Tồn: <span className={actual > 0 ? 'text-[#00b63e] font-semibold' : ''}>{actual.toLocaleString('vi-VN')}</span>
                            <span className="mx-1">•</span>
                            Khách đặt: {reserved.toLocaleString('vi-VN')}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white font-semibold text-[13px] shadow-xs transition cursor-pointer"
          >
            <Plus size={15} className="stroke-[2.5]" />
            <span>Thêm mới</span>
          </button>

          <button
            type="button"
            onClick={() => setIsImportModalOpen(true)}
            className="inline-flex items-center gap-1 px-3 h-8 rounded-[8px] border border-slate-300 hover:bg-[#f7f8f9] text-[#15171a] font-medium text-[13px] transition cursor-pointer bg-white"
          >
            <ArrowDownToLine size={14} className="text-[#677484]" />
            <span>Import file</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setItemsToExport(filteredGoods);
              setIsExportModalOpen(true);
            }}
            className="inline-flex items-center gap-1 px-3 h-8 rounded-[8px] border border-slate-300 hover:bg-[#f7f8f9] text-[#15171a] font-medium text-[13px] transition cursor-pointer bg-white"
          >
            <FileSpreadsheet size={14} className="text-[#677484]" />
            <span>Xuất file</span>
            <span className="text-[10px]">▾</span>
          </button>
        </div>
      </header>

      {loadError && (
        <div
          role="alert"
          className="shrink-0 mx-3 sm:mx-4 mt-2 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium flex items-center justify-between gap-3"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setProductsReloadTick((t) => t + 1)}
            disabled={isLoadingDb}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-300 bg-white text-rose-700 hover:bg-rose-100 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <RefreshCw size={12} className={isLoadingDb ? 'animate-spin' : ''} />
            Thử lại
          </button>
        </div>
      )}

      {/* 2. Main Workspace: Sidebar & Table */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Sidebar bộ lọc bên trái */}
        <ProductFilterSidebar
          state={filterSidebarState}
          onChange={(patch) => setFilterSidebarState((prev) => ({ ...prev, ...patch }))}
          onCreateCategory={() => { setNewCategoryName(''); setNewCategoryDesc(''); setIsQuickCategoryModalOpen(true); }}
          onCreateLocation={() => { setNewLocationName(''); setIsQuickLocationModalOpen(true); }}
          onEditLocation={(name) => setEditingTextValue({ field: 'locations', name })}
          categoriesList={categoriesList}
          categoryCounts={categoryCountsByStatus}
          editableCategories={dbCategories.map((c) => c.categoryName)}
          onEditCategory={handleOpenEditCategory}
          suppliersList={suppliersList}
          locationsList={locationsList}
          attributeNames={attributeNames}
          isCollapsed={isFilterSidebarCollapsed}
          onToggleCollapse={handleToggleSidebar}
          onResetFilters={handleResetSidebarFilters}
        />

        {/* Data Table Workspace */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white/62">

          {/* Action Bar khi chọn ít nhất 1 dòng */}
          {selectedItemIds.length > 0 && (
            <div className="h-10 px-4 bg-[#e6f1fe] border-b border-blue-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold text-[#0070f4]">
                  Đã chọn {selectedItemIds.length} hàng hóa
                </span>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="text-xs text-[#677484] hover:text-[#15171a] underline cursor-pointer"
                >
                  Bỏ chọn
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleBulkExportExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer shadow-2xs"
                  title="Xuất file Excel"
                >
                  <FileSpreadsheet size={13} className="text-emerald-600" />
                  <span>Xuất file</span>
                </button>

                <button
                  type="button"
                  onClick={handleBulkPrintBarcode}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer shadow-2xs"
                  title="In tem mã"
                >
                  <Printer size={13} className="text-slate-600" />
                  <span>In tem mã</span>
                </button>

                <button
                  type="button"
                  onClick={handleBulkPurchase}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer shadow-2xs"
                  title="Nhập hàng"
                >
                  <ArrowDownToLine size={13} className="text-[#0070f4]" />
                  <span>Nhập hàng</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleBulkSetBusinessStatus(false)}
                  disabled={isBulkUpdatingStatus}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer shadow-2xs disabled:opacity-60 disabled:cursor-wait"
                  title="Ngừng kinh doanh các hàng đã chọn"
                >
                  <Lock size={13} className="text-slate-600" />
                  <span>Ngừng kinh doanh</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleBulkSetBusinessStatus(true)}
                  disabled={isBulkUpdatingStatus}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 transition cursor-pointer shadow-2xs disabled:opacity-60 disabled:cursor-wait"
                  title="Cho phép kinh doanh lại các hàng đã chọn"
                >
                  <Unlock size={13} />
                  <span>Cho phép kinh doanh</span>
                </button>
                {isBulkUpdatingStatus && <span className="text-xs text-slate-500">Đang cập nhật...</span>}

                <button
                  type="button"
                  onClick={handleBulkDelete}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-600 transition cursor-pointer shadow-2xs"
                  title="Xóa đã chọn"
                >
                  <Trash2 size={13} />
                  <span>Xóa đã chọn</span>
                </button>
              </div>
            </div>
          )}

          {/* Table Container */}
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full text-left border-collapse min-w-[1000px]">
              <thead className="bg-[#f7f8f9] sticky top-0 z-20 border-b border-slate-200 text-[11px] font-bold text-[#677484] uppercase tracking-wider shadow-xs">
                <tr>
                  {/* 1. Tích ô vuông Header (Checkbox All / Indeterminate) */}
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-3 w-10 text-center select-none border-b border-slate-200">
                    {(() => {
                      const pageIds = displayedGoods.map((g) => g.id);
                      const selOnPage = pageIds.filter((id) => selectedItemIds.includes(id)).length;
                      if (selOnPage > 0 && selOnPage < pageIds.length) {
                        return (
                          <div
                            onClick={handleToggleSelectAll}
                            className="w-4 h-4 rounded bg-[#0070f4] border border-[#0070f4] text-white mx-auto cursor-pointer flex items-center justify-center shadow-2xs transition"
                            title="Bỏ chọn trang này"
                          >
                            <Minus size={12} strokeWidth={3} />
                          </div>
                        );
                      } else if (selOnPage > 0 && selOnPage === pageIds.length) {
                        return (
                          <div
                            onClick={handleToggleSelectAll}
                            className="w-4 h-4 rounded bg-[#0070f4] border border-[#0070f4] text-white mx-auto cursor-pointer flex items-center justify-center shadow-2xs transition"
                            title="Bỏ chọn trang này"
                          >
                            <Check size={12} strokeWidth={3} />
                          </div>
                        );
                      }
                      return (
                        <div
                          onClick={handleToggleSelectAll}
                          className="w-4 h-4 rounded border border-slate-300 hover:border-[#0070f4] bg-white mx-auto cursor-pointer transition"
                          title="Chọn tất cả hàng hóa trên trang này"
                        />
                      );
                    })()}
                  </th>

                  {/* 2. Dấu sao Header (☆ ▾) - Filter / Toggle Starred items */}
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-2 w-10 text-center select-none border-b border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        setCategoryFilter(categoryFilter === 'STARRED' ? 'ALL' : 'STARRED');
                      }}
                      className="inline-flex items-center gap-0.5 text-[#677484] hover:text-amber-500 transition cursor-pointer p-0.5 rounded"
                      title={categoryFilter === 'STARRED' ? "Hiển thị tất cả hàng hóa" : "Chỉ lọc hàng hóa đã đánh dấu sao quan tâm"}
                    >
                      <Star
                        size={14}
                        className={categoryFilter === 'STARRED' ? "text-amber-500 fill-amber-400" : "text-[#677484] hover:text-amber-400"}
                      />
                      <ChevronDown size={11} className={categoryFilter === 'STARRED' ? "text-amber-600" : "text-[#677484]"} />
                    </button>
                  </th>

                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-2 w-12 min-w-[52px] text-center border-b border-slate-200" title="Hình ảnh sản phẩm"></th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 min-w-[200px] border-b border-slate-200">MÃ HÀNG</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 min-w-[240px] border-b border-slate-200">TÊN HÀNG</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 text-right min-w-[120px] border-b border-slate-200">GIÁ BÁN</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 text-right min-w-[120px] border-b border-slate-200">GIÁ VỐN</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 text-right min-w-[110px] border-b border-slate-200">TỒN KHO</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 text-right min-w-[90px] border-b border-slate-200">KHÁCH ĐẶT</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 min-w-[130px] border-b border-slate-200">THỜI GIAN TẠO</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 text-center min-w-[110px] border-b border-slate-200">DỰ KIẾN HẾT</th>
                  <th className="sticky top-0 z-20 bg-[#f7f8f9] py-2.5 px-4 text-center min-w-[90px] border-b border-slate-200">THAO TÁC</th>
                </tr>
              </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {(() => {
              const renderGoodsRow = (
                item: GoodsItem,
                nested = false,
                unitRow?: { unit: UnitSuggestion; ownerHidden: boolean }
              ) => {
                const unit = unitRow?.unit;
                // Dòng đơn vị quy đổi có khóa riêng; hàng chính không hiện thì mở theo id hàng (link ?id=…)
                const rowKey = unit ? `${item.id}::${unit.code}` : item.id;
                const isExpanded = expandedRowId === rowKey || (!!unitRow?.ownerHidden && expandedRowId === item.id);
                const isSelected = selectedItemIds.includes(item.id);
                const rowCode = unit?.code ?? item.code;
                const rowName = unit ? `${item.name} (${unit.unitName})` : item.name;
                const rowPrice = unit ? unit.salePrice || Math.round((item.standardPrice || 0) * unit.rate) : item.standardPrice;
                const rowRate = unit?.rate ?? 1;
                // Hàng cùng loại = đơn vị quy đổi của hàng + các hàng cùng nhóm (biến thể thuộc tính)
                const sameType = sameTypeRowsOf(item);
                const hasVariants = (item.variants?.length ?? 0) > 0 || sameType.members.length > 1;
                const variantCount = hasVariants ? sameType.rows.length : 0;
                // Tồn lưu theo đơn vị cơ bản: dòng đơn vị quy đổi hiện số lượng / giá vốn theo đơn vị đó
                const baseStock = getProductStockForWarehouse(item, warehouseFilter);
                const inUnit = (n: number) => Math.round((n / rowRate) * 100) / 100;
                const itemStock =
                  rowRate === 1
                    ? baseStock
                    : {
                        ...baseStock,
                        actual: inUnit(baseStock.actual),
                        available: inUnit(baseStock.available),
                        reserved: inUnit(baseStock.reserved),
                        minSafe: inUnit(baseStock.minSafe),
                        costPrice: (baseStock.costPrice ?? 0) * rowRate,
                      };
                // ĐVT của số tồn trên dòng: dòng đơn vị quy đổi (VD Lốc = 6 ống) hiện theo đơn vị đó, không phải đơn vị cơ bản
                const rowUom = unit?.unitName ?? item.uom;
                const isOutOfStock = itemStock.actual <= 0;
                const isLowStock = !isOutOfStock && itemStock.minSafe > 0 && itemStock.actual < itemStock.minSafe;

                return (
                  <React.Fragment key={rowKey}>
                    {/* Dòng Hàng Hóa Chính */}
                    <tr
                      data-goods-row={unit && !unitRow?.ownerHidden ? rowKey : item.id}
                      className={`hover:bg-blue-50/40 transition cursor-pointer select-none ${
                        isSelected ? 'bg-blue-50/50 hover:bg-blue-50/70 border-l-2 border-l-blue-600' : ''
                      } ${
                        isExpanded ? 'bg-blue-50/25 border-b border-blue-200/60' : ''
                      } ${
                        isLowStock ? 'bg-amber-50/30 hover:bg-amber-50/50' : isOutOfStock ? 'bg-rose-50/20 hover:bg-rose-50/40' : ''
                      } ${nested && !isExpanded && !isSelected ? 'bg-white' : ''}`}
                      onClick={() => setExpandedRowId(isExpanded ? null : rowKey)}
                    >
                      {/* Checkbox dòng */}
                      <td
                        className={nested ? `py-3 pl-6 pr-2 text-center ${GROUP_CHILD_FIRST}` : 'py-3 px-3 text-center'}
                        onClick={(e) => handleToggleSelectItem(item.id, e)}
                      >
                        {isSelected ? (
                          <div className="w-4 h-4 rounded bg-blue-600 border border-blue-600 text-white mx-auto cursor-pointer flex items-center justify-center shadow-2xs">
                            <Check size={12} strokeWidth={3} />
                          </div>
                        ) : (
                          <div className="w-4 h-4 rounded border border-slate-300 hover:border-blue-500 bg-white mx-auto cursor-pointer transition" />
                        )}
                      </td>

                      {/* Icon Ngôi sao / Bookmark vàng */}
                      <td className="py-3 px-2 text-center" onClick={(e) => handleToggleStar(item.id, e)}>
                        <button
                          type="button"
                          title={item.isStarred ? "Bỏ đánh dấu sao quan tâm" : "Đánh dấu sao quan tâm / yêu thích"}
                          className="p-1 rounded hover:bg-amber-50/80 transition cursor-pointer"
                        >
                          <Star
                            size={16}
                            className={
                              item.isStarred
                                ? "text-amber-500 fill-amber-400 hover:text-amber-600 transition scale-110 drop-shadow-xs"
                                : "text-slate-300 hover:text-amber-400 transition"
                            }
                          />
                        </button>
                      </td>

                      {/* Ảnh Thumbnail Nhỏ Cạnh Tên / Mã Hàng (Chuẩn 100% Ảnh Chụp StockFlow) */}
                      <td
                        className="py-2.5 px-2 text-center w-12 min-w-[52px] relative"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div
                          className="relative inline-flex items-center justify-center group"
                          onMouseEnter={() => setHoveredImageId(item.id)}
                          onMouseLeave={() => setHoveredImageId(null)}
                        >
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              // max-w-none + shrink-0: ảnh trong ô bảng có max-width % (mặc định của Tailwind) bị trình duyệt
                              // coi là rộng tối thiểu 0 → bảng thiếu chỗ thì cột ảnh co mất, chỉ còn vạch viền (bản deploy)
                              className="w-9 h-9 max-w-none shrink-0 object-cover rounded-lg border border-slate-200 shadow-2xs group-hover:border-blue-500 group-hover:ring-2 group-hover:ring-blue-100 transition cursor-pointer bg-white"
                              onClick={() => setExpandedRowId(isExpanded ? null : rowKey)}
                            />
                          ) : (
                            <div
                              onClick={() => setExpandedRowId(isExpanded ? null : rowKey)}
                              className="w-9 h-9 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center border border-slate-200/80 group-hover:bg-blue-50 group-hover:text-blue-600 group-hover:border-blue-300 transition cursor-pointer"
                              title="Click xem chi tiết"
                            >
                              <ImageIcon size={16} />
                            </div>
                          )}

                          {/* Popup Phóng To Ảnh Khi Rê Chuột (Chuẩn 100% Ảnh chụp của người dùng) */}
                          {hoveredImageId === item.id && item.imageUrl && (
                            <div className="absolute left-11 top-1/2 -translate-y-1/2 z-50 p-2 bg-white rounded-2xl shadow-2xl border border-slate-200/90 pointer-events-none animate-in fade-in zoom-in-95 duration-150 flex flex-col items-center min-w-[150px]">
                              <img
                                src={item.imageUrl}
                                alt={item.name}
                                className="w-36 h-36 object-cover rounded-xl shadow-inner bg-slate-50"
                              />
                              <div className="mt-1.5 text-[11px] font-bold text-slate-800 truncate max-w-[144px] text-center">
                                {item.name}
                              </div>
                              <div className="text-[10px] text-blue-600 font-mono font-bold">
                                {item.code}
                              </div>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Mã Hàng */}
                      <td className={nested ? 'py-3 pl-8 pr-4' : 'py-3 px-4'}>
                        <div className="flex items-center gap-1.5">
                          {/* Hàng con trong dòng cha không hiện số lượng (dòng cha đã hiện); tab Hàng hóa cùng loại vẫn đủ */}
                          {hasVariants && !nested && !unit && (
                            <span className="font-mono text-[11px] font-semibold text-slate-500">
                              ({variantCount})
                            </span>
                          )}
                          <span className="font-mono font-bold text-xs text-blue-700 bg-blue-50/80 px-2 py-0.5 rounded border border-blue-200/60">
                            {rowCode}
                          </span>
                        </div>
                      </td>

                      {/* Tên Hàng */}
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-800 text-xs hover:text-blue-600 transition flex items-center gap-1.5">
                          <span>{rowName}</span>
                          {item.status === 'DISCONTINUED' && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-500">
                              Ngừng kinh doanh
                            </span>
                          )}
                          {isExpanded ? (
                            <ChevronUp size={14} className="text-blue-500 shrink-0" />
                          ) : (
                            <ChevronDown size={14} className="text-slate-400 shrink-0" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">
                          {item.subCategory} • {unit ? `${unit.unitName} = ${unit.rate.toLocaleString('vi-VN')} ${item.uom} (hàng ${item.code})` : item.uom} {item.brand ? `• ${item.brand}` : ''}
                        </div>
                      </td>

                      {/* Giá Bán */}
                      <td className="py-3 px-4 text-right">
                        <div className="font-mono font-bold text-slate-900 text-xs">
                          {rowPrice > 0 ? `${rowPrice.toLocaleString('vi-VN')}` : '---'}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewingPriceBookItem(item);
                          }}
                          className="text-[10px] text-blue-600 hover:text-blue-800 hover:underline inline-flex items-center gap-0.5 mt-0.5 cursor-pointer font-medium"
                          title="Xem các bảng giá khác của sản phẩm này"
                        >
                          <span>Thiết lập giá</span>
                        </button>
                      </td>

                      {/* Giá Vốn */}
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600">
                        {formatCost(itemStock.costPrice)}
                      </td>

                      {/* Tồn Kho */}
                      <td className="py-3 px-4 text-right">
                        <div>
                          <div className="flex items-center justify-end gap-1">
                            {isOutOfStock ? (
                              <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" title="Đã hết hàng" />
                            ) : isLowStock ? (
                              <span title="Tồn kho dưới định mức an toàn">
                                <AlertTriangle size={12} className="text-amber-500 shrink-0 animate-pulse" />
                              </span>
                            ) : null}
                            <span
                              className={`font-mono font-extrabold text-xs ${
                                isOutOfStock
                                  ? 'text-rose-600'
                                  : isLowStock
                                  ? 'text-amber-600'
                                  : itemStock.actual > 0
                                  ? 'text-slate-900'
                                  : 'text-slate-400'
                              }`}
                            >
                              {itemStock.actual.toLocaleString('vi-VN')}
                            </span>
                            {/* ĐVT cơ bản cạnh số tồn (VD "86 lốc") — nhận xét Hội đồng: số lượng phải kèm đơn vị */}
                            <span className="text-[11px] text-slate-500 whitespace-nowrap">{rowUom}</span>
                          </div>

                          {isOutOfStock ? (
                            <div className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">
                              <span>Hết hàng</span>
                            </div>
                          ) : isLowStock ? (
                            <div className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-bold shadow-2xs">
                              <span>Tồn thấp ({itemStock.actual}/{itemStock.minSafe} {rowUom})</span>
                            </div>
                          ) : (
                            <div
                              className={`text-[10px] font-medium truncate max-w-[130px] ml-auto ${
                                itemStock.actual > 0 ? 'text-blue-600 font-bold' : 'text-slate-400'
                              }`}
                              title={`Tồn kho thực tế tại ${warehouseFilter}`}
                            >
                              tại {warehouseFilter.replace(/^Kho\s*/i, '')}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Khách Đặt */}
                      <td className="py-3 px-4 text-right font-mono text-xs">
                        {itemStock.reserved > 0 ? (
                          // Bấm số khách đặt → màn Đặt hàng lọc các đơn đang đặt hàng này (Phiếu tạm) tại chi nhánh đang xem
                          <Link
                            href={`/sales-booking?${new URLSearchParams({
                              product: item.code,
                              ...(warehouseFilter && warehouseFilter !== 'ALL' && findFacility(warehouseFilter)?.warehouseId
                                ? { wh: String(findFacility(warehouseFilter)?.warehouseId) }
                                : {}),
                            }).toString()}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`Xem các đơn đặt hàng khách đặt ${item.code}`}
                            className="inline-block font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 whitespace-nowrap hover:underline hover:border-amber-400 cursor-pointer"
                          >
                            {itemStock.reserved.toLocaleString('vi-VN')}
                          </Link>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                        {bookingShortageOf(itemStock.actual, itemStock.reserved) > 0 && (
                          <div className="mt-1">
                            <span
                              className="inline-block text-[10px] font-semibold text-orange-700 bg-orange-50 border border-orange-300 px-1.5 py-0.5 rounded whitespace-nowrap"
                              title={`Khách đặt nhiều hơn tồn thực tế tại ${warehouseFilter}: cần sản xuất / nhập thêm`}
                            >
                              Thiếu {bookingShortageOf(itemStock.actual, itemStock.reserved).toLocaleString('vi-VN')}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Thời Gian Tạo (Thời gian thực chuẩn) */}
                      <td className="py-3 px-4 text-slate-500 text-[11px]">
                        {getItemCreatedTime(item)}
                      </td>

                      {/* Dự Kiến Hết Hàng (Tính toán chuẩn theo ảnh mẫu) */}
                      <td className="py-3 px-4 text-center text-xs">
                        {(() => {
                          const runOut = calculateDaysUntilOutOfStock(
                            itemStock.actual,
                            itemStock.minSafe,
                            item.stockCardRecent
                          );
                          if (runOut.days === 0) {
                            return (
                              <span className="inline-flex items-center gap-1 text-rose-700 font-bold text-[11px] bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                                <AlertTriangle size={11} /> 0 ngày
                              </span>
                            );
                          }
                          if (runOut.days !== null) {
                            if (runOut.status === 'CRITICAL' || runOut.status === 'WARNING') {
                              return (
                                <span className="inline-flex items-center gap-1 text-amber-700 font-bold text-[11px] bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                                  <Clock size={11} /> {runOut.label}
                                </span>
                              );
                            }
                            return (
                              <span className="font-medium text-slate-700 text-xs">
                                {runOut.label}
                              </span>
                            );
                          }
                          return <span className="text-slate-400">---</span>;
                        })()}
                      </td>

                      {/* Thao Tác Nhanh */}
                      <td
                        className={`py-3 px-4 text-center whitespace-nowrap ${nested ? GROUP_EDGE_RIGHT : ''}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(item)}
                            title="Chỉnh sửa hàng hóa"
                            className="p-1 rounded-md hover:bg-blue-50 text-slate-400 hover:text-blue-600 transition cursor-pointer"
                          >
                            <Edit2 size={13} />
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteItem(item)}
                              title={itemStock.reserved > 0 ? "Sản phẩm có đơn đặt hàng (chỉ cho phép ngừng kinh doanh)" : "Xóa hàng hóa"}
                              className={`p-1 rounded-md transition cursor-pointer ${
                                itemStock.reserved > 0
                                  ? 'hover:bg-amber-50 text-slate-400 hover:text-amber-600'
                                  : 'hover:bg-rose-50 text-slate-400 hover:text-rose-600'
                              }`}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* DÒNG EXPAND CHI TIẾT SẢN PHẨM & MA TRẬN BIẾN THỂ (ẢNH 5 StockFlow) */}
                    {isExpanded && (
                      <tr className="bg-slate-50/60 border-b border-slate-200">
                        <td colSpan={12} className={`p-0 ${nested ? GROUP_EDGE_SIDES : ''}`}>
                          <div
                            className={`p-4 sm:p-6 bg-slate-100/50 border-t border-slate-200/80 space-y-4 ${
                              nested ? 'ml-[18px] mr-[2px] sm:pl-8' : ''
                            }`}
                          >
                            {/* Tab Bar Con */}
                            <div className="flex items-center gap-6 border-b border-slate-200 pb-2 text-xs font-semibold text-slate-600">
                              <button
                                type="button"
                                onClick={() => setExpandedTab('info')}
                                className={`pb-2 -mb-2 border-b-2 transition cursor-pointer ${
                                  expandedTab === 'info'
                                    ? 'border-blue-600 text-blue-600 font-bold'
                                    : 'border-transparent hover:text-slate-900'
                                }`}
                              >
                                Thông tin
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedTab('desc')}
                                className={`pb-2 -mb-2 border-b-2 transition cursor-pointer ${
                                  expandedTab === 'desc'
                                    ? 'border-blue-600 text-blue-600 font-bold'
                                    : 'border-transparent hover:text-slate-900'
                                }`}
                              >
                                Mô tả, ghi chú
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedTab('stockCard')}
                                className={`pb-2 -mb-2 border-b-2 transition cursor-pointer ${
                                  expandedTab === 'stockCard'
                                    ? 'border-blue-600 text-blue-600 font-bold'
                                    : 'border-transparent hover:text-slate-900'
                                }`}
                              >
                                Thẻ kho
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedTab('stockByWh')}
                                className={`pb-2 -mb-2 border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                                  expandedTab === 'stockByWh'
                                    ? 'border-blue-600 text-blue-600 font-bold'
                                    : 'border-transparent hover:text-slate-900'
                                }`}
                              >
                                <Warehouse size={13} />
                                <span>Tồn kho</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedTab('variants')}
                                className={`pb-2 -mb-2 border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                                  expandedTab === 'variants'
                                    ? 'border-blue-600 text-blue-600 font-bold'
                                    : 'border-transparent hover:text-slate-900'
                                }`}
                              >
                                <span>Hàng hóa cùng loại</span>
                                {hasVariants && (
                                  <span className="px-1.5 py-0.2 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold">
                                    {variantCount}
                                  </span>
                                )}
                              </button>
                            </div>

                            {/* Tab 1: THÔNG TIN CHI TIẾT (Chuẩn Ảnh 5) */}
                            {expandedTab === 'info' && (
                              <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-5 space-y-5">
                                <div className="flex flex-col md:flex-row items-start gap-6">
                                  {/* Ảnh Hàng Hóa Lớn */}
                                  <div className="w-32 h-32 rounded-xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 shrink-0 overflow-hidden relative shadow-2xs">
                                    {item.imageUrl ? (
                                      <button
                                        type="button"
                                        onClick={() => setLightbox({ images: [item.imageUrl as string], alt: item.name })}
                                        className="w-full h-full cursor-zoom-in"
                                        title="Bấm để phóng to ảnh"
                                      >
                                        <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover hover:scale-105 transition-transform duration-200" />
                                      </button>
                                    ) : (
                                      <>
                                        <div className="w-14 h-14 rounded-lg bg-blue-50 text-blue-500 flex items-center justify-center mb-1">
                                          <ImageIcon size={28} />
                                        </div>
                                        <span className="text-[10px] text-slate-400 font-medium">Ảnh sản phẩm</span>
                                      </>
                                    )}
                                  </div>

                                  {/* Tiêu đề & Badges */}
                                  <div className="flex-1 space-y-2">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                                        {item.name}
                                      </h2>
                                      {item.attributes &&
                                        item.attributes.flatMap((a) => a.values).map((val, vIdx) => (
                                          <span
                                            key={vIdx}
                                            className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium"
                                          >
                                            {val}
                                          </span>
                                        ))}
                                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium">
                                        {item.uom}
                                      </span>
                                    </div>

                                    <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                                      <span>Nhóm hàng: <strong className="text-slate-800">{item.subCategory}</strong></span>
                                      {item.isDirectSale !== false && (
                                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200 text-[10px]">
                                          Bán trực tiếp
                                        </span>
                                      )}
                                      {item.hasRewardPoints !== false && (
                                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 font-semibold border border-amber-200 text-[10px]">
                                          Tích điểm
                                        </span>
                                      )}
                                      {/* Đã ẩn "Xem phân tích": biểu đồ bán hàng và đơn gần nhất trong SkuAnalyticsModal là số liệu
                                          tự sinh theo mã hàng (khách hàng, đơn hàng bịa), không lấy từ hóa đơn thật */}
                                    </div>

                                    {/* Lưới 4 Cột Thông Số Kỹ Thuật (Ảnh 5) */}
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-3 gap-x-6 pt-3 border-t border-slate-100 text-xs">
                                      <div>
                                        <div className="text-[11px] text-slate-400">Mã hàng</div>
                                        <div className="font-mono font-bold text-slate-800 mt-0.5">{item.code}</div>
                                      </div>
                                      <div>
                                        <div className="text-[11px] text-slate-400">Mã vạch</div>
                                        <div className="font-mono text-slate-700 mt-0.5">{item.barcode || 'Chưa có'}</div>
                                      </div>
                                      <div>
                                        <div className="text-[11px] text-slate-400">
                                          Tồn tại {warehouseFilter.replace(/^Kho\s*/i, '')}
                                        </div>
                                        <div className="flex items-center gap-1.5 mt-0.5">
                                          {/* Phần chi tiết là thông tin của hàng (mã, ĐVT cơ bản) nên tồn / giá vốn theo đơn vị cơ bản,
                                              kể cả khi mở từ dòng đơn vị quy đổi (dòng đó vẫn hiện theo đơn vị của nó) */}
                                          <span className={`font-mono font-extrabold text-sm ${baseStock.actual > 0 ? 'text-slate-900' : 'text-slate-400'}`}>
                                            {baseStock.actual.toLocaleString('vi-VN')}
                                          </span>
                                          <span className="text-[10px] text-slate-400 font-medium" title="Tổng tồn trên toàn bộ các kho">
                                            (Tổng: {item.stockQuantity})
                                          </span>
                                        </div>
                                      </div>
                                      <div>
                                        <div className="text-[11px] text-slate-400">Định mức tồn</div>
                                        <div className="font-mono text-slate-700 mt-0.5">{item.minSafeStock} - {item.maxSafeStock.toLocaleString('vi-VN')}</div>
                                      </div>

                                      <div>
                                        <div className="text-[11px] text-slate-400">
                                          Giá vốn tại {warehouseFilter.replace(/^Kho\s*/i, '')}
                                        </div>
                                        <div className="font-mono font-semibold text-slate-800 mt-0.5">
                                          {`${formatCost(baseStock.costPrice)} đ`}
                                        </div>
                                      </div>
                                      <div>
                                        <div className="text-[11px] text-slate-400">Giá bán</div>
                                        <div className="font-mono font-bold text-blue-700 mt-0.5">{item.standardPrice.toLocaleString('vi-VN')} đ</div>
                                      </div>
                                      <div>
                                        <div className="text-[11px] text-slate-400">Thương hiệu</div>
                                        <div className="text-slate-700 font-medium mt-0.5">{item.brand || 'Chưa có'}</div>
                                      </div>
                                      <div>
                                        <div className="text-[11px] text-slate-400">Vị trí kho</div>
                                        <div className="text-slate-700 font-medium mt-0.5">{item.locationName || 'Chưa có'}</div>
                                      </div>

                                      <div>
                                        <div className="text-[11px] text-slate-400">Trọng lượng</div>
                                        <div className="text-slate-700 mt-0.5">{item.weight ? `${item.weight} g` : 'Chưa có'}</div>
                                      </div>
                                      <div>
                                        <div className="text-[11px] text-slate-400">Kích thước</div>
                                        <div className="text-slate-700 mt-0.5">
                                          {item.dimensions?.width && item.dimensions?.length
                                            ? `${item.dimensions.width} × ${item.dimensions.length} ${item.dimensions.unit}`
                                            : 'Chưa có'}
                                        </div>
                                      </div>
                                    </div>

                                    {/* Nhà cung cấp: chỉ đọc, tổng hợp từ các phiếu nhập hàng đã hoàn thành.
                                        Hàng chưa từng nhập qua phiếu nhập → ẩn hẳn mục này */}
                                    {item.supplier && (
                                      <div className="mt-3 p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                                        <div className="text-[11px] font-semibold text-slate-700">Nhà cung cấp</div>
                                        <div className="text-sm mt-1 font-medium text-slate-800">{item.supplier}</div>
                                      </div>
                                    )}

                                  </div>
                                </div>

                                {/* Thanh Thao Tác Chi Tiết (Ảnh 5) */}
                                <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
                                  <div className="flex items-center gap-2">
                                    {canDelete && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteItem(item)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:border-rose-300 hover:bg-rose-50 text-slate-600 hover:text-rose-700 text-xs font-semibold transition cursor-pointer"
                                      >
                                        <Trash2 size={13} />
                                        <span>Xóa</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleOpenCopy(item)}
                                      title="Tạo hàng hóa mới với thông tin của hàng này"
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                                    >
                                      <Copy size={13} />
                                      <span>Sao chép</span>
                                    </button>
                                    {/* Ngừng / Cho phép kinh doanh (PATCH /api/Products/{id}/toggle-status) */}
                                    <button
                                      type="button"
                                      onClick={() => handleToggleBusinessStatus(item)}
                                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                                        item.status === 'DISCONTINUED'
                                          ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                                      }`}
                                    >
                                      {item.status === 'DISCONTINUED' ? <Unlock size={13} /> : <Lock size={13} />}
                                      <span>{item.status === 'DISCONTINUED' ? 'Cho phép kinh doanh' : 'Ngừng kinh doanh'}</span>
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEdit(item)}
                                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-xs font-semibold text-white transition cursor-pointer shadow-xs"
                                    >
                                      <Edit2 size={13} />
                                      <span>Chỉnh sửa</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => showToast(`Đang gửi lệnh in tem mã barcode cho ${item.code}...`)}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                                    >
                                      <Printer size={13} />
                                      <span>In tem mã</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => handleOpenConfigModal(handleOpenEdit(item))}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-blue-200 hover:bg-blue-50 text-blue-700 text-xs font-semibold transition cursor-pointer"
                                    >
                                      <Plus size={13} />
                                      <span>Thêm hàng hóa cùng loại</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Tab 2: MÔ TẢ, GHI CHÚ */}
                            {expandedTab === 'desc' && (
                              <div className="bg-white rounded-xl border border-slate-200 p-5 text-xs text-slate-700 space-y-2">
                                <h4 className="font-bold text-slate-900">Mô tả đặc tính &amp; quy chuẩn hàng hóa:</h4>
                                <p className="leading-relaxed text-slate-600">
                                  {item.description || item.specification || 'Chưa cập nhật thông tin mô tả chi tiết cho mặt hàng này.'}
                                </p>
                              </div>
                            )}

                            {/* Tab 3: THẺ KHO — lịch sử biến động SL & giá vốn tại chi nhánh (chỉ xem, xuất file) */}
                            {expandedTab === 'stockCard' && (
                              <StockCardTab
                                key={item.id}
                                productId={item.productId ?? (Number(item.id) || undefined)}
                                productCode={item.code}
                                productName={item.name}
                                unitName={item.uom}
                                warehouses={stockCardWarehouses}
                                defaultWarehouseId={stockCardDefaultWarehouseId}
                                canViewCost
                              />
                            )}

                            {/* Tab 4: TỒN KHO CHI TIẾT TỪNG CHI NHÁNH */}
                            {expandedTab === 'stockByWh' && (() => {
                              // Danh sách kho lấy thật từ DB (GET /api/warehouses), chỉ các kho tài khoản được phân quyền
                              // (Admin = mọi kho đang hoạt động). Tồn từng kho = ProductDto.warehouses, ghép theo warehouseId.
                              const facList = permittedFacilities.length > 0 ? permittedFacilities : facilities;
                              const currentFac = findFacility(warehouseFilter);

                              const stockRows = facList.map((fac) => {
                                const entry = item.stockByWarehouse?.find((w) =>
                                  matchWarehouseStock(w, { warehouseId: fac.warehouseId, code: fac.code, name: fac.name })
                                );

                                const actual = entry ? Number(entry.actualStock) || 0 : 0;
                                const available = entry ? Number(entry.availableStock) || 0 : 0;
                                const isCurrentFilter = currentFac
                                  ? (currentFac.warehouseId ?? currentFac.code) === (fac.warehouseId ?? fac.code)
                                  : false;

                                return {
                                  ...fac,
                                  actual,
                                  available,
                                  isCurrentFilter,
                                };
                              });

                              const totalActual = stockRows.reduce((sum, r) => sum + r.actual, 0);
                              const totalAvailable = stockRows.reduce((sum, r) => sum + r.available, 0);
                              const totalShortage = stockRows.reduce(
                                (sum, r) => sum + bookingShortageOf(r.actual, Math.max(0, r.actual - r.available)),
                                0
                              );
                              const currentStockRow = stockRows.find((r) => r.isCurrentFilter) ?? stockRows[0];

                              if (!currentStockRow) {
                                return (
                                  <div className="p-6 text-center text-xs text-slate-500 bg-white rounded-xl border border-slate-200">
                                    Đang tải danh sách chi nhánh kho...
                                  </div>
                                );
                              }

                              return (
                                <div className="space-y-4">
                                  {/* 1. Header Banner */}
                                  <div className="p-3.5 bg-gradient-to-r from-blue-50/90 to-indigo-50/70 border border-blue-200/80 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
                                    <div className="flex items-center gap-3">
                                      <div className="w-9 h-9 rounded-lg bg-[#0071BA] text-white flex items-center justify-center shrink-0 shadow-xs">
                                        <Warehouse size={18} />
                                      </div>
                                      <div>
                                        <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                                          <span>Tổng tồn toàn hệ thống:</span>
                                          <span className="font-mono text-base font-extrabold text-[#0071BA]">
                                            {totalActual.toLocaleString('vi-VN')} {item.uom}
                                          </span>
                                        </div>
                                        <div className="text-[11px] text-slate-500 mt-0.5">
                                          Chi nhánh đang kích hoạt: <strong className="text-blue-700">{currentStockRow.name}</strong> (Tồn kho: <strong className="font-mono text-slate-800">{currentStockRow.actual.toLocaleString('vi-VN')} {item.uom}</strong>)
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  {/* 2. BẢNG TỒN KHO CHI TIẾT TỪNG CHI NHÁNH (Chuẩn StockFlow Requirement 5.2) */}
                                  <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
                                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                                      <div className="flex items-center gap-2">
                                        <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                                          Chi tiết tồn kho tại các cơ sở chi nhánh
                                        </span>
                                        <span className="text-[11px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full font-semibold border border-blue-200">
                                          {stockRows.length} cơ sở kho
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-slate-400">
                                        Đơn vị tính: <strong className="text-slate-700">{item.uom}</strong>
                                      </div>
                                    </div>

                                    <table className="w-full text-left border-collapse text-xs">
                                      <thead>
                                        <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                                          <th className="py-2.5 px-4 min-w-[200px]">Cơ sở chi nhánh</th>
                                          <th className="py-2.5 px-3 w-24">Mã kho</th>
                                          <th className="py-2.5 px-4 text-right min-w-[120px]">Tồn thực tế</th>
                                          <th className="py-2.5 px-4 text-right min-w-[120px]">Khách đặt</th>
                                          <th className="py-2.5 px-4 text-center w-36">Trạng thái</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {stockRows.map((r) => {
                                          const isOutOfStock = r.actual <= 0;
                                          // Khách đặt = SL các đơn đặt còn mở (tồn thực tế − khả dụng); chỉ để xem, không giữ hàng
                                          const customerOrdered = Math.max(0, r.actual - r.available);
                                          const isDiscontinued = item.status === 'DISCONTINUED';
                                          return (
                                            <tr
                                              key={r.code}
                                              className={`transition ${
                                                r.isCurrentFilter
                                                  ? 'bg-blue-50/40 font-medium'
                                                  : 'hover:bg-slate-50/70'
                                              }`}
                                            >
                                              <td className="py-3 px-4">
                                                <div className="flex items-center gap-2">
                                                  <Store size={14} className={r.isCurrentFilter ? 'text-[#0071BA]' : 'text-slate-400'} />
                                                  <div>
                                                    <span className={`font-bold ${r.isCurrentFilter ? 'text-[#0071BA]' : 'text-slate-800'}`}>
                                                      {r.name}
                                                    </span>
                                                    {r.isCurrentFilter && (
                                                      <span className="ml-2 inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold bg-blue-100 text-[#0071BA]">
                                                        Đang chọn
                                                      </span>
                                                    )}
                                                    <div className="text-[10px] text-slate-400 truncate max-w-xs">{r.address}</div>
                                                  </div>
                                                </div>
                                              </td>
                                              <td className="py-3 px-3">
                                                <span className="font-mono text-xs font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                                                  {r.code}
                                                </span>
                                              </td>
                                              <td className="py-3 px-4 text-right">
                                                <span className={`font-mono text-sm font-extrabold ${isOutOfStock ? 'text-slate-400' : 'text-slate-900'}`}>
                                                  {r.actual.toLocaleString('vi-VN')}
                                                </span>{' '}
                                                <span className="text-[11px] text-slate-400">{item.uom}</span>
                                              </td>
                                              <td className="py-3 px-4 text-right">
                                                <span className="font-mono text-xs font-semibold text-slate-600">
                                                  {customerOrdered.toLocaleString('vi-VN')}
                                                </span>{' '}
                                                <span className="text-[11px] text-slate-400">{item.uom}</span>
                                                {bookingShortageOf(r.actual, customerOrdered) > 0 && (
                                                  <div className="mt-1">
                                                    <span className="inline-block text-[10px] font-semibold text-orange-700 bg-orange-50 border border-orange-300 px-1.5 py-0.5 rounded whitespace-nowrap">
                                                      Thiếu {bookingShortageOf(r.actual, customerOrdered).toLocaleString('vi-VN')} {item.uom}
                                                    </span>
                                                  </div>
                                                )}
                                              </td>
                                              <td className="py-3 px-4 text-center">
                                                <span
                                                  className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                    isDiscontinued
                                                      ? 'bg-slate-100 text-slate-500 border border-slate-200'
                                                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                  }`}
                                                >
                                                  {isDiscontinued ? 'Ngừng kinh doanh' : 'Đang kinh doanh'}
                                                </span>
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                      <tfoot>
                                        <tr className="bg-blue-50/60 font-bold border-t-2 border-blue-200 text-xs">
                                          <td colSpan={2} className="py-3 px-4 text-blue-950 font-bold uppercase tracking-wider">
                                            Tổng tồn toàn hệ thống
                                          </td>
                                          <td className="py-3 px-4 text-right font-mono text-sm font-extrabold text-[#0071BA]">
                                            {totalActual.toLocaleString('vi-VN')} {item.uom}
                                          </td>
                                          <td className="py-3 px-4 text-right font-mono text-xs font-bold text-slate-800">
                                            {Math.max(0, totalActual - totalAvailable).toLocaleString('vi-VN')} {item.uom}
                                            {totalShortage > 0 && (
                                              <div className="mt-1">
                                                <span
                                                  className="inline-block text-[10px] font-semibold text-orange-700 bg-orange-50 border border-orange-300 px-1.5 py-0.5 rounded whitespace-nowrap"
                                                  title="Cộng phần thiếu của từng chi nhánh (kho thừa không bù cho kho thiếu)"
                                                >
                                                  Thiếu {totalShortage.toLocaleString('vi-VN')} {item.uom}
                                                </span>
                                              </div>
                                            )}
                                          </td>
                                          <td className="py-3 px-4 text-center text-[11px] text-slate-500 font-normal">
                                            Tất cả {stockRows.length} chi nhánh
                                          </td>
                                        </tr>
                                      </tfoot>
                                    </table>
                                  </div>

                                </div>
                              );
                            })()}

                            {/* Tab 5: HÀNG HÓA CÙNG LOẠI (DANH SÁCH BIẾN THỂ TƯƠNG ỨNG ẢNH 5) */}
                            {expandedTab === 'variants' && (
                              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs space-y-3 p-4">
                                <div className="flex items-center justify-between">
                                  <div className="text-xs font-bold text-slate-800">
                                    Biến thể hàng cùng loại ({variantCount} mặt hàng)
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenConfigModal(handleOpenEdit(item))}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-xs font-semibold text-white transition cursor-pointer"
                                  >
                                    <Plus size={13} />
                                    <span>Thêm hàng hóa cùng loại</span>
                                  </button>
                                </div>

                                {hasVariants ? (
                                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <thead>
                                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                                          <th className="py-2.5 px-3">Mã hàng</th>
                                          <th className="py-2.5 px-3">Tên biến thể</th>
                                          <th className="py-2.5 px-3">Đơn vị quy đổi</th>
                                          <th className="py-2.5 px-3 text-right">Giá bán</th>
                                          <th className="py-2.5 px-3 text-right">Giá vốn</th>
                                          <th className="py-2.5 px-3 text-right">Tồn kho</th>
                                          <th className="py-2.5 px-3 text-center">Thao tác</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {sameType.rows.map(({ key, product: m, variant: v }) => {
                                          const rowCode = v?.code || m.code;
                                          const unitName = v?.unitName || m.uom;
                                          const rate = v?.conversionRate && v.conversionRate > 0 ? v.conversionRate : 1;
                                          // Tên đã có giá trị thuộc tính (hàng import theo biến thể) thì không ghép lại
                                          const attrPart = v?.attributeValue && !m.name.includes(v.attributeValue) ? ` - ${v.attributeValue}` : '';
                                          // Tồn theo đơn vị = tồn thật của hàng (kho đang xem) / quy đổi
                                          const unitStock = getProductStockForWarehouse(m, warehouseFilter).actual / rate;
                                          const unit = m.units?.find((u) => u.name === unitName);
                                          const rhs = unit
                                            ? unitRateLabel(unit, m.units ?? [], m.uom)
                                            : `${rate.toLocaleString('vi-VN')} ${m.uom}`;
                                          const isCurrent = m.id === item.id;
                                          return (
                                          <tr key={key} className={`hover:bg-slate-50 ${isCurrent ? '' : 'text-slate-600'}`}>
                                            <td className="py-2.5 px-3 font-mono font-bold text-blue-700">{rowCode}</td>
                                            <td className="py-2.5 px-3 font-medium text-slate-800">
                                              {m.name}{attrPart} - {unitName}
                                            </td>
                                            <td className="py-2.5 px-3 text-slate-500">{`1 ${unitName} = ${rhs}`}</td>
                                            <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                                              {/* Đơn vị cơ bản: Giá bán của hàng (bảng giá chung, giá màn Bán hàng dùng), không lấy số chụp trong variants_json;
                                                  đơn vị quy đổi: giá đã thiết lập riêng, chưa có thì giá bán × quy đổi (giống màn Bán hàng) */}
                                              {(rate === 1 || !v
                                                ? m.standardPrice || 0
                                                : v.salePrice > 0
                                                  ? v.salePrice
                                                  : Math.round((m.standardPrice || 0) * rate)
                                              ).toLocaleString('vi-VN')} đ
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                                              {/* Giá vốn theo đơn vị = giá vốn hiện tại của hàng tại kho đang xem × quy đổi (không dùng số chụp trong variants_json) */}
                                              {`${formatCost(getProductStockForWarehouse(m, warehouseFilter).costPrice * rate)} đ`}
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                                              {unitStock.toLocaleString('vi-VN', { maximumFractionDigits: 3 })}{' '}
                                              <span className="font-sans font-normal text-slate-500">{unitName}</span>
                                            </td>
                                            <td className="py-2.5 px-3 text-center">
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  navigator.clipboard.writeText(rowCode);
                                                  showToast(`Đã sao chép mã SKU: ${rowCode}`);
                                                }}
                                                className="p-1 text-slate-400 hover:text-blue-600 transition cursor-pointer"
                                                title="Sao chép SKU"
                                              >
                                                <Copy size={13} />
                                              </button>
                                            </td>
                                          </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                ) : (
                                  <div className="text-center py-6 text-slate-400 text-xs">
                                    Chưa thiết lập biến thể cho sản phẩm này. Bấm nút phía trên để cấu hình Đơn vị tính &amp; Thuộc tính.
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              };

              // Dòng cha "(n) Mã hàng" của nhóm hàng cùng loại (kiểu KiotViet): bấm để xổ các hàng con.
              // Khi mở: dòng cha + hàng con + dòng cuối nằm trong một khung viền xanh để thấy rõ đâu là một nhóm.
              const renderGroupRows = (entry: { key: string; name: string; members: GoodsItem[] }) => {
                const memberIds = entry.members.map((m) => m.id);
                const isOpen = expandedGroupKeys.includes(entry.key) || memberIds.includes(expandedRowId ?? '');
                const allSelected = memberIds.every((id) => selectedItemIds.includes(id));
                const someSelected = !allSelected && memberIds.some((id) => selectedItemIds.includes(id));
                const stocks = entry.members.map((m) => getProductStockForWarehouse(m, warehouseFilter));
                const totalActual = stocks.reduce((sum, st) => sum + st.actual, 0);
                const totalReserved = stocks.reduce((sum, st) => sum + st.reserved, 0);
                // Mỗi hàng con tính riêng (hàng thừa không bù cho hàng thiếu)
                const totalShortage = stocks.reduce((sum, st) => sum + bookingShortageOf(st.actual, st.reserved), 0);
                const first = entry.members[0];
                const toggleOpen = () => {
                  if (isOpen) {
                    setExpandedGroupKeys((prev) => prev.filter((k) => k !== entry.key));
                    if (expandedRowId && memberIds.includes(expandedRowId)) setExpandedRowId(null);
                  } else {
                    setExpandedGroupKeys((prev) => [...prev, entry.key]);
                  }
                };
                // Viền khung nhóm trên dòng cha (ô đầu: trái + trên, ô cuối: phải + trên, ô giữa: trên)
                const edge = (pos: 'first' | 'mid' | 'last') =>
                  !isOpen ? '' : pos === 'first' ? GROUP_EDGE_TOP_LEFT : pos === 'last' ? GROUP_EDGE_TOP_RIGHT : GROUP_EDGE_TOP;
                return (
                  <React.Fragment key={`grp-${entry.key}`}>
                    <tr
                      className={`transition cursor-pointer select-none ${
                        isOpen ? 'bg-[#e6f1fe] hover:bg-[#dcebfd]' : allSelected ? 'bg-blue-50/50 hover:bg-blue-50/70' : 'hover:bg-blue-50/40'
                      }`}
                      onClick={toggleOpen}
                    >
                      <td
                        className={`py-3 px-3 text-center ${edge('first')}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedItemIds((prev) =>
                            allSelected ? prev.filter((id) => !memberIds.includes(id)) : Array.from(new Set([...prev, ...memberIds]))
                          );
                        }}
                      >
                        {allSelected ? (
                          <div className="w-4 h-4 rounded bg-blue-600 border border-blue-600 text-white mx-auto cursor-pointer flex items-center justify-center shadow-2xs">
                            <Check size={12} strokeWidth={3} />
                          </div>
                        ) : (
                          <div
                            className={`w-4 h-4 rounded border mx-auto cursor-pointer transition flex items-center justify-center ${
                              someSelected ? 'border-blue-500 bg-blue-50' : 'border-slate-300 hover:border-blue-500 bg-white'
                            }`}
                          >
                            {someSelected && <div className="w-2 h-0.5 bg-blue-600 rounded" />}
                          </div>
                        )}
                      </td>
                      <td className={`py-3 px-2 ${edge('mid')}`} />
                      <td className={`py-2.5 px-2 text-center w-12 min-w-[52px] ${edge('mid')}`}>
                        <div className="inline-flex">
                          <ProductThumb src={first.imageUrl} alt={entry.name} size={36} />
                        </div>
                      </td>
                      <td className={`py-3 px-4 ${edge('mid')}`}>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-slate-500">({entry.members.length})</span>
                          <span className="text-xs font-bold text-slate-800">Mã hàng</span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono mt-0.5 truncate max-w-[180px]" title={entry.members.map((m) => m.code).join(', ')}>
                          {first.code}
                          {entry.members.length > 1 ? '...' : ''}
                        </div>
                      </td>
                      <td className={`py-3 px-4 ${edge('mid')}`}>
                        <div className={`font-bold text-xs flex items-center gap-1.5 ${isOpen ? 'text-[#0070f4]' : 'text-slate-800'}`}>
                          <span>{entry.name}</span>
                          {isOpen ? (
                            <ChevronUp size={14} className="text-blue-500 shrink-0" />
                          ) : (
                            <ChevronDown size={14} className="text-slate-400 shrink-0" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                          {first.subCategory} • {entry.members.length} hàng cùng loại
                        </div>
                      </td>
                      <td className={`py-3 px-4 text-right font-mono font-bold text-slate-900 text-xs ${edge('mid')}`}>
                        {first.standardPrice > 0 ? first.standardPrice.toLocaleString('vi-VN') : '---'}
                      </td>
                      <td className={`py-3 px-4 text-right font-mono text-xs text-slate-600 ${edge('mid')}`}>
                        {formatCost(stocks[0]?.costPrice ?? 0)}
                      </td>
                      <td className={`py-3 px-4 text-right font-mono font-extrabold text-xs ${edge('mid')}`}>
                        <span className={totalActual > 0 ? 'text-slate-900' : 'text-slate-400'}>{totalActual.toLocaleString('vi-VN')}</span>
                      </td>
                      <td className={`py-3 px-4 text-right font-mono text-xs ${edge('mid')}`}>
                        {totalReserved > 0 ? (
                          <span className="font-bold text-amber-700">{totalReserved.toLocaleString('vi-VN')}</span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                        {totalShortage > 0 && (
                          <div className="mt-1">
                            <span
                              className="inline-block text-[10px] font-semibold text-orange-700 bg-orange-50 border border-orange-300 px-1.5 py-0.5 rounded whitespace-nowrap"
                              title="Cộng phần thiếu của từng hàng trong nhóm"
                            >
                              Thiếu {totalShortage.toLocaleString('vi-VN')}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className={`py-3 px-4 text-slate-500 text-[11px] ${edge('mid')}`}>{getItemCreatedTime(first)}</td>
                      <td className={`py-3 px-4 text-center text-xs text-slate-400 ${edge('mid')}`}>---</td>
                      <td className={`py-3 px-4 ${edge('last')}`} />
                    </tr>
                    {isOpen && entry.members.map((m) => renderGoodsRow(m, true))}
                    {isOpen && (
                      <tr className="bg-white">
                        <td colSpan={12} className={`px-4 py-3 ${GROUP_EDGE_BOTTOM}`}>
                          <div className="flex items-center justify-between gap-3 pl-6">
                            <span className="text-[11px] text-slate-500">
                              {entry.members.length} hàng cùng loại • Tổng tồn {totalActual.toLocaleString('vi-VN')}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenConfigModal(handleOpenEdit(first))}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-xs font-semibold text-white transition cursor-pointer"
                            >
                              <Plus size={13} />
                              <span>Thêm hàng hóa cùng loại</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                    {/* Khoảng cách dưới khung nhóm */}
                    {isOpen && (
                      <tr aria-hidden="true">
                        <td colSpan={12} className="h-2 p-0" />
                      </tr>
                    )}
                  </React.Fragment>
                );
              };

              return displayedEntries.map((entry) =>
                entry.kind === 'item'
                  ? renderGoodsRow(entry.item)
                  : entry.kind === 'unit'
                    ? renderGoodsRow(entry.item, false, entry)
                    : renderGroupRows(entry)
              );
              })()}

              {filteredGoods.length === 0 && (
                <tr>
                  <td colSpan={12} className="py-24 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <div className="w-16 h-16 rounded-full bg-[#e6f1fe] text-[#0070f4] flex items-center justify-center mb-3">
                        <Inbox size={32} className="stroke-[1.5]" />
                      </div>
                      <h3 className="font-bold text-[#15171a] text-sm mb-1">
                        Không tìm thấy hàng hóa phù hợp
                      </h3>
                      <p className="text-xs text-[#677484] max-w-sm mb-3">
                        Vui lòng thay đổi từ khóa tìm kiếm hoặc đặt lại các bộ lọc.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          handleResetSidebarFilters();
                          setCategoryFilter('ALL');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white text-xs font-semibold transition cursor-pointer shadow-xs"
                      >
                        <RotateCcw size={13} />
                        <span>Đặt lại bộ lọc</span>
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* ─── Thanh Phân Trang Chuẩn Mẫu ─── */}
        <GoodsCatalogPagination
          pageSize={pageSize}
          setPageSize={setPageSize}
          currentPage={currentPage}
          setCurrentPage={setCurrentPage}
          pageInput={pageInput}
          setPageInput={setPageInput}
          selectedItemIds={selectedItemIds}
          totalItems={totalItems}
          totalPages={totalPages}
          startIndex={startIndex}
          endIndex={endIndex}
          totalSkuCount={totalSkuCount}
        />
      </div>
    </div>

      {/* 5. MODAL 1: TẠO HÀNG HÓA MỚI / CHỈNH SỬA (CHÍNH XÁC THEO ẢNH 1) */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-6 animate-in fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl relative max-h-[92vh] flex flex-col my-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <h3 className="text-base font-bold text-slate-900">
                  {modalMode === 'edit' ? 'Chỉnh sửa hàng hóa' : 'Tạo hàng hóa'}
                </h3>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold border border-blue-200">
                  📍 {formWarehouse || warehouseFilter}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 transition cursor-pointer p-1 rounded-lg hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Tab Bar (Ảnh 1) */}
            <div className="flex items-center gap-6 px-6 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <button
                type="button"
                onClick={() => setModalTab('info')}
                className={`py-3 border-b-2 transition cursor-pointer ${
                  modalTab === 'info'
                    ? 'border-blue-600 text-blue-600 font-bold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Thông tin
              </button>
              <button
                type="button"
                onClick={() => setModalTab('desc')}
                className={`py-3 border-b-2 transition cursor-pointer ${
                  modalTab === 'desc'
                    ? 'border-blue-600 text-blue-600 font-bold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Mô tả
              </button>
              <button
                type="button"
                onClick={() => setModalTab('branch')}
                className={`py-3 border-b-2 transition cursor-pointer ${
                  modalTab === 'branch'
                    ? 'border-blue-600 text-blue-600 font-bold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Chi nhánh kinh doanh
              </button>
            </div>

            {/* Modal Body Scrollable */}
            <div className="p-6 pb-36 overflow-y-auto space-y-5 text-xs flex-1">
              {modalTab === 'info' && (
                <>
                  {/* Phần Thông Tin Cơ Bản & Khung Upload Ảnh (Ảnh 1) */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                    {/* Cột Trái: Các trường thông tin (8 cols) */}
                    <div className="md:col-span-8 space-y-3.5">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Mã hàng</label>
                          <MasterCodeInput kind="product" original={editingItem?.code}
                            type="text"
                            value={formCode}
                            onChange={setFormCode}
                            placeholder="Tự động"
                            className={`w-full h-9 px-3 rounded-lg border text-xs placeholder-slate-400 focus:outline-none focus:bg-white font-mono uppercase transition ${
                              isProductCodeDuplicate
                                ? 'border-rose-400 text-rose-700 focus:border-rose-500 bg-rose-50/20'
                                : 'border-slate-200 text-slate-800 focus:border-blue-500 bg-slate-50'
                            }`}
                          />
                          <p className="text-[10px] text-slate-400 mt-1">
                            {isProductCodeDuplicate ? (
                              <span className="text-rose-500 font-semibold">Mã hàng hóa đã tồn tại trong hệ thống, vui lòng chọn mã khác</span>
                            ) : (
                              'Để trống hệ thống sẽ tự động tạo mã'
                            )}
                          </p>
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Mã vạch</label>
                          <input
                            type="text"
                            value={formBarcode}
                            onChange={(e) => enterBarcode(e.target.value, setFormBarcode)}
                            placeholder="Nhập mã vạch"
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 font-mono"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Tên hàng <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={formName}
                          onChange={e => enterProductName(e.target.value)}
                          onBlur={() => setFormName(normalizeProductName(formName))}
                          placeholder="Bắt buộc"
                          required
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 font-medium"
                        />
                      </div>

                      {/* Nhóm hàng & Thương hiệu */}
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <SearchableCreatableSelect
                            label="Nhóm hàng"
                            required
                            onCreateNew={() => {
                              setNewCategoryName('');
                              setNewCategoryDesc('');
                              setIsQuickCategoryModalOpen(true);
                            }}
                            createButtonText="Tạo mới"
                            value={formSubCategory}
                            onChange={(val) => {
                              if (!allowText(val, 'Nhóm hàng', 100)) return;
                              setFormSubCategory(val);
                              setFormCategory(val as any);
                            }}
                            options={categoriesList}
                            placeholder="Chọn nhóm hàng (Bắt buộc)"
                            searchPlaceholder="Tìm kiếm nhóm hàng..."
                            allowClear={true}
                            onQuickCreate={handleQuickCreateCategoryDirect}
                          />
                        </div>

                        <div>
                          <SearchableCreatableSelect
                            label="Thương hiệu"
                            onCreateNew={() => {
                              setNewBrandName('');
                              setIsQuickBrandModalOpen(true);
                            }}
                            createButtonText="Tạo mới"
                            onEditOption={(name) => setEditingTextValue({ field: 'brands', name })}
                            value={formBrand}
                            onChange={v => allowText(v, 'Thương hiệu', 100) && setFormBrand(v)}
                            options={brandsList}
                            placeholder="Chọn thương hiệu"
                            searchPlaceholder="Tìm kiếm thương hiệu..."
                            allowClear={true}
                            onQuickCreate={handleQuickCreateBrandDirect}
                          />
                        </div>
                      </div>

                      {/* Đơn vị tính cơ bản */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-semibold text-slate-700">
                              Đơn vị tính cơ bản <span className="text-red-500">*</span>
                            </label>
                          </div>
                          <CustomCombobox
                            value={formUom}
                            onChange={(val) => {
                              if (!allowText(val, 'Đơn vị tính', 50)) return;
                              setFormUom(val);
                              setFormUnits((prev) =>
                                prev.map((u) => (u.isBase ? { ...u, name: val } : u))
                              );
                            }}
                            options={uomOptions}
                            placeholder="Nhập hoặc chọn ĐVT (VD: Hộp, Tấm, Kg, Cái...)"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Cột Phải: Khung Upload Ảnh từ Máy Tính (Chuẩn Ảnh 1 StockFlow) */}
                    <div className="md:col-span-4 flex items-start gap-2.5">
                      {/* Input file ẩn trực tiếp mở cửa sổ chọn tệp từ máy tính */}
                      <input
                        type="file"
                        ref={fileInputRef}
                        onChange={handleFileInputChange}
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                      />

                      {/* Khung tải ảnh chính (Hỗ trợ click hoặc kéo thả trực tiếp từ máy) */}
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingImage(true);
                        }}
                        onDragLeave={() => setIsDraggingImage(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDraggingImage(false);
                          if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                            handleProcessImageFile(e.dataTransfer.files[0]);
                          }
                        }}
                        onClick={() => {
                          if (!formImageUrl) {
                            fileInputRef.current?.click();
                          }
                        }}
                        className={`flex-1 h-44 border-2 border-dashed rounded-xl flex flex-col items-center justify-center p-3 text-center transition cursor-pointer relative group ${
                          isDraggingImage
                            ? 'border-blue-500 bg-blue-50/70 scale-[1.01]'
                            : formImageUrl
                            ? 'border-slate-200 bg-white'
                            : 'border-slate-300 bg-slate-50/60 hover:bg-slate-50 hover:border-blue-400'
                        }`}
                      >
                        {formImageUrl ? (
                          <div className="w-full h-full relative group flex items-center justify-center">
                            <img
                              src={formImageUrl}
                              alt="Product preview"
                              className="max-w-full max-h-full object-contain rounded-lg"
                            />
                            {/* Hover overlay thao tác */}
                            <div className="absolute inset-0 bg-slate-900/50 opacity-0 group-hover:opacity-100 transition rounded-lg flex items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  fileInputRef.current?.click();
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-white text-slate-800 hover:bg-slate-100 text-[11px] font-bold flex items-center gap-1 shadow-md cursor-pointer"
                                title="Đổi ảnh khác từ máy tính"
                              >
                                <Camera size={13} className="text-blue-600" />
                                <span>Đổi ảnh</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFormImageUrl('');
                                  setFormImages((prev) => prev.filter((img) => img !== formImageUrl));
                                }}
                                className="p-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-xs shadow-md cursor-pointer"
                                title="Xóa ảnh"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center mb-1.5 group-hover:scale-110 transition shadow-2xs">
                              <Camera size={20} />
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                fileInputRef.current?.click();
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs shadow-2xs cursor-pointer mb-1"
                            >
                              <span>Thêm ảnh</span>
                            </button>
                            <span className="text-[10px] text-slate-500 font-medium">Bấm để chọn tệp từ máy tính</span>
                            <span className="text-[9px] text-slate-400 mt-0.5">Mỗi ảnh không quá 2 MB</span>
                          </>
                        )}
                      </div>

                      {/* 3 Thumbnails Nhỏ bên cạnh (Ảnh 1 StockFlow) */}
                      <div className="flex flex-col gap-1.5">
                        {[0, 1, 2].map((slotIdx) => {
                          const slotImg = formImages[slotIdx + 1];
                          return (
                            <div
                              key={slotIdx}
                              onClick={() => {
                                if (slotImg) {
                                  setFormImageUrl(slotImg);
                                } else {
                                  fileInputRef.current?.click();
                                }
                              }}
                              className="w-12 h-12 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-300 transition cursor-pointer overflow-hidden relative group shadow-2xs"
                              title={slotImg ? 'Xem ảnh này' : 'Tải thêm ảnh từ máy'}
                            >
                              {slotImg ? (
                                <img src={slotImg} alt="Thumbnail" className="w-full h-full object-cover" />
                              ) : (
                                <ImageIcon size={15} className="group-hover:text-blue-500 transition" />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Accordion 1: Giá vốn, giá bán (Ảnh 1 - Hỗ trợ overflow-visible để dropdown nổi hoàn toàn) */}
                  <div className={`border border-slate-200 rounded-xl shadow-2xs ${priceAccordionOpen ? 'overflow-visible' : 'overflow-hidden'}`}>
                    <button
                      type="button"
                      onClick={() => setPriceAccordionOpen(!priceAccordionOpen)}
                      className="w-full px-4 py-3 bg-slate-50/70 hover:bg-slate-50 flex items-center justify-between text-xs font-bold text-slate-800 cursor-pointer select-none"
                    >
                      <span>Giá vốn, giá bán</span>
                      {priceAccordionOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                    {priceAccordionOpen && (
                      <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 bg-white border-t border-slate-100 overflow-visible">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Giá vốn tại {formWarehouse || warehouseFilter} (VNĐ)
                          </label>
                          <input
                            ref={formCostPriceRef}
                            type="text"
                            inputMode="decimal"
                            value={formCostDraft !== null ? formatCostDraft(formCostDraft) : formatCostInputValue(formCostPrice)}
                            onChange={(e) => {
                              // Dấu chấm nghìn ô tự chèn; dấu phẩy là phần lẻ, tối đa 3 số lẻ (VD 4.055,56)
                              const result = readCostKeystroke(e.target.value, e.target.selectionStart ?? e.target.value.length, MAX_UNIT_PRICE_DIGITS);
                              if (!result) return warn(`Giá vốn là số không âm, tối đa 3 số lẻ sau dấu phẩy và không quá ${MAX_UNIT_PRICE.toLocaleString('vi-VN')} VNĐ (VD 4.055,56).`);
                              formCostPricePendingCaret.current = { digits: result.digitsBeforeCaret, afterComma: result.caretAfterComma };
                              setFormCostDraft(result.draft);
                              setFormCostPrice(result.value);
                            }}
                            onBlur={() => setFormCostDraft(null)}
                            placeholder="0"
                            className={`w-full h-9 px-3 rounded-lg border font-mono text-xs focus:outline-none focus:border-blue-500 ${
                              formCostPrice !== '' && Number(formCostPrice) > MAX_UNIT_PRICE ? 'border-rose-500' : 'border-slate-200'
                            }`}
                          />
                          {formCostPrice !== '' && Number(formCostPrice) > MAX_UNIT_PRICE && (
                            <p className="mt-1 text-[11px] font-medium text-rose-600">
                              Giá vốn không được vượt quá {MAX_UNIT_PRICE.toLocaleString('vi-VN')} VNĐ.
                            </p>
                          )}
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="font-semibold text-slate-700">Giá bán (VNĐ)</label>
                            <button
                              type="button"
                              onClick={() => {
                                setViewingPriceBookItem(editingItem || ({
                                  id: 'temp',
                                  name: formName || 'Sản phẩm mới',
                                  code: formCode,
                                  standardPrice: Number(formStandardPrice) || 0,
                                  costPrice: Number(formCostPrice) || 0,
                                  uom: formUom || 'Cái',
                                } as any));
                              }}
                              className="text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 font-medium text-[11px] cursor-pointer"
                            >
                              <RefreshCw size={11} />
                              <span>Thiết lập giá</span>
                            </button>
                          </div>
                          <input
                            ref={formStandardPriceRef}
                            type="text"
                            inputMode="numeric"
                            value={formatThousands(formStandardPrice)}
                            onChange={(e) => {
                              if (/[^0-9.]/.test(e.target.value)) return warn('Giá phải là số nguyên không âm.');
                              const result = guardUnitPriceKeystroke(e.target, Number(formStandardPrice) || 0, MAX_UNIT_PRICE_DIGITS);
                              if (!result) return warn('Giá tối đa ' + MAX_UNIT_PRICE.toLocaleString('vi-VN') + ' VNĐ.');
                              const raw = e.target.value.replace(/\D/g, '');
                              formStandardPricePendingCaret.current = result.digitsBeforeCaret;
                              setFormStandardPrice(raw === '' ? '' : result.numericValue);
                            }}
                            onPaste={e => {
                              if (!isVndInput(e.clipboardData.getData('text'))) {
                                e.preventDefault();
                                warn('Giá phải là số nguyên không âm, ví dụ 100.000.');
                              }
                            }}
                            placeholder="0"
                            className={`w-full h-9 px-3 rounded-lg border font-mono font-bold text-blue-700 text-xs focus:outline-none focus:border-blue-500 ${
                              formStandardPrice !== '' && Number(formStandardPrice) > MAX_UNIT_PRICE ? 'border-rose-500' : 'border-slate-200'
                            }`}
                          />
                          {formStandardPrice !== '' && Number(formStandardPrice) > MAX_UNIT_PRICE && (
                            <p className="mt-1 text-[11px] font-medium text-rose-600">
                              Giá bán không được vượt quá {MAX_UNIT_PRICE.toLocaleString('vi-VN')} VNĐ.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Accordion 2: Tồn kho (Ảnh 1) */}
                  <div className={`border border-slate-200 rounded-xl shadow-2xs ${stockAccordionOpen ? 'overflow-visible' : 'overflow-hidden'}`}>
                    <button
                      type="button"
                      onClick={() => setStockAccordionOpen(!stockAccordionOpen)}
                      className="w-full px-4 py-3 bg-slate-50/70 hover:bg-slate-50 flex items-center justify-between text-xs font-bold text-slate-800 cursor-pointer select-none"
                    >
                      <div className="text-left">
                        <div>Tồn kho</div>
                        <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                          Quản lý số lượng tồn kho và định mức tồn. Khi tồn kho chạm đến định mức, bạn sẽ nhận được cảnh báo từ hệ thống.
                        </div>
                      </div>
                      {stockAccordionOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                    {stockAccordionOpen && (
                      <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 bg-white border-t border-slate-100 overflow-visible">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Tồn kho tại {formWarehouse || warehouseFilter}
                          </label>
                          <div className="relative">
                            {/* Số lượng lẻ tối đa 2 chữ số thập phân (vd 4,5 kg); không gõ được số vượt 10^12 */}
                            <DecimalInput
                              decimals={QUANTITY_DECIMALS}
                              value={formStockQuantity === '' ? null : Number(formStockQuantity)}
                              onChange={(v) => handleStockQuantityChange(v ?? '')}
                              placeholder="0"
                              onBlur={() => {
                                if (formStockQuantity === '') handleStockQuantityChange(0);
                              }}
                              className="w-full h-9 pl-3 pr-8 rounded-lg border border-slate-200 font-mono font-bold text-slate-900 text-xs focus:outline-none focus:border-blue-500"
                            />
                            <Warehouse size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                          </div>
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Định mức tồn thấp nhất</label>
                          <DecimalInput
                            decimals={QUANTITY_DECIMALS}
                            value={formMinSafe === '' ? null : Number(formMinSafe)}
                            onChange={(v) => setFormMinSafe(v ?? '')}
                            placeholder="0"
                            onBlur={() => {
                              if (formMinSafe === '') setFormMinSafe(0);
                            }}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 font-mono text-xs focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Định mức tồn cao nhất</label>
                          <DecimalInput
                            decimals={QUANTITY_DECIMALS}
                            value={formMaxSafe === '' ? null : Number(formMaxSafe)}
                            onChange={(v) => setFormMaxSafe(v ?? '')}
                            onBlur={() => {
                              if (formMaxSafe === '') setFormMaxSafe(999999999);
                            }}
                            placeholder="999,999,999"
                            className={`w-full h-9 px-3 rounded-lg border font-mono text-xs focus:outline-none focus:border-blue-500 ${invalidRange ? 'border-[#e11d48]' : 'border-slate-200'}`}
                          />
                          {invalidRange && <p role="alert" className="mt-1 text-xs text-rose-600">{rangeError}</p>}
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Thời gian giao hàng (ngày)</label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={formLeadTime}
                            onChange={(e) => {
                              const raw = e.target.value.replace(/\D/g, '');
                              setFormLeadTime(raw === '' ? '' : Math.min(365, Number(raw)));
                            }}
                            placeholder="Chưa khai báo"
                            title="Số ngày từ lúc đặt hàng tới lúc hàng vào kho (0–365). Dùng cho Hoạch định NVL (MRP) để tính hạn đặt hàng."
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 font-mono text-xs focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Switch Toggle: Tích điểm (Ảnh 1) */}
                  <div className="flex items-center justify-between p-4 bg-white border border-slate-200 rounded-xl shadow-2xs">
                    <div>
                      <div className="font-bold text-slate-800 text-xs">Tích điểm</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Cho phép áp dụng điểm thưởng cho khách hàng khi mua sản phẩm này
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFormHasRewardPoints(!formHasRewardPoints)}
                      className={`w-11 h-6 rounded-full transition cursor-pointer relative p-0.5 ${
                        formHasRewardPoints ? 'bg-blue-600' : 'bg-slate-300'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-xs transition transform ${
                          formHasRewardPoints ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Accordion 3: Vị trí, trọng lượng, kích thước (Ảnh 1 - Hỗ trợ overflow-visible để dropdown nổi hoàn toàn) */}
                  <div className={`border border-slate-200 rounded-xl shadow-2xs ${specAccordionOpen ? 'overflow-visible' : 'overflow-hidden'}`}>
                    <button
                      type="button"
                      onClick={() => setSpecAccordionOpen(!specAccordionOpen)}
                      className="w-full px-4 py-3 bg-slate-50/70 hover:bg-slate-50 flex items-center justify-between text-xs font-bold text-slate-800 cursor-pointer select-none"
                    >
                      <div className="text-left">
                        <div>Vị trí, trọng lượng</div>
                        <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                          Quản lý việc sắp xếp kho, vị trí bán hàng hoặc trọng lượng hàng hóa
                        </div>
                      </div>
                      {specAccordionOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                    {specAccordionOpen && (
                      <div className="p-4 space-y-3 bg-white border-t border-slate-100 overflow-visible">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <SearchableCreatableSelect
                              label="Vị trí"
                              onCreateNew={() => {
                                setNewLocationName('');
                                setIsQuickLocationModalOpen(true);
                              }}
                              createButtonText="Tạo mới"
                              onEditOption={(name) => setEditingTextValue({ field: 'locations', name })}
                              value={formLocation}
                              onChange={v => allowText(v, 'Vị trí', 100) && setFormLocation(v)}
                              options={locationsList}
                              placeholder="Chọn vị trí"
                              searchPlaceholder="Tìm kiếm vị trí..."
                              allowClear={true}
                              onQuickCreate={handleQuickCreateLocationDirect}
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">Trọng lượng</label>
                            <div className="flex items-center gap-2">
                              <input type="text" inputMode="decimal"
                                value={formWeight}
                                onChange={e => enterDecimal(e.target.value, setFormWeight, weightFactors.get(formWeightUnit))}
                                className="w-full h-9 px-3 rounded-lg border border-slate-200 font-mono text-xs focus:outline-none focus:border-blue-500"
                              />
                              <div className="w-24 shrink-0">
                                <select aria-label="Đơn vị trọng lượng" value={formWeightUnit}
                                  onChange={e => {
                                    if (Number(formWeight) * (weightFactors.get(e.target.value) ?? 1) > MAX_QUANTITY)
                                      return warn('Trọng lượng sau quy đổi vượt giới hạn.');
                                    setFormWeightUnit(e.target.value);
                                  }} className="h-9 w-full rounded-lg border border-slate-200 px-2">
                                  {Array.from(weightFactors.keys()).map(unit => <option key={unit}>{unit}</option>)}
                                </select>
                              </div>
                            </div>
                          </div>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Kích thước</label>
                          <div className="flex items-center gap-2">
                            <input
                              type="text" inputMode="decimal"
                              value={formWidth}
                              aria-invalid={invalidSize}
                              style={invalidSize ? { borderColor: '#e11d48' } : undefined}
                              onChange={e => enterDecimal(e.target.value, setFormWidth)}
                              placeholder="Rộng"
                              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono focus:outline-none focus:border-blue-500"
                            />
                            <span className="text-slate-400 font-bold">×</span>
                            <input
                              type="text" inputMode="decimal"
                              value={formLength}
                              aria-invalid={invalidSize}
                              style={invalidSize ? { borderColor: '#e11d48' } : undefined}
                              onChange={e => enterDecimal(e.target.value, setFormLength)}
                              placeholder="Dài"
                              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono focus:outline-none focus:border-blue-500"
                            />
                            <div className="w-24 shrink-0">
                              <select aria-label="Đơn vị kích thước" value={formDimensionUnit} onChange={e => setFormDimensionUnit(e.target.value)}
                                className="h-9 w-full rounded-lg border border-slate-200 px-2">
                                {dimensionUnits.map(unit => <option key={unit}>{unit}</option>)}
                              </select>
                            </div>
                          </div>
                          {invalidSize && <p className="text-xs text-rose-600">Nhập đủ chiều rộng và chiều dài lớn hơn 0.</p>}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Section Quản lý theo đơn vị tính và thuộc tính (Ảnh 1) */}
                  <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="font-bold text-slate-900 text-xs">
                        Quản lý theo đơn vị tính và thuộc tính
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Tạo nhiều hàng hóa khác đơn vị tính (chai, lốc, thùng) hoặc đặc điểm (hương vị, dung tích, màu sắc). Mỗi hàng hóa có 1 mã hàng riêng.
                      </div>
                      {formVariants.length > 0 && (
                        <div className="pt-1 flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold">
                            {formUnits.length} Đơn vị tính
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            {formAttributes.length} Thuộc tính
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">
                            {formVariants.length} Biến thể cùng loại
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenConfigModal()}
                      className="shrink-0 px-4 py-2 rounded-lg border border-blue-600 text-blue-600 hover:bg-blue-50 font-bold text-xs transition cursor-pointer shadow-2xs"
                    >
                      Thiết lập
                    </button>
                  </div>
                </>
              )}

              {modalTab === 'desc' && (
                <div className="space-y-3">
                  <label className="block font-semibold text-slate-700">Mô tả chi tiết sản phẩm / hướng dẫn sử dụng</label>
                  <div className="text-right text-xs text-slate-500">{formDescription.length}/500 ký tự</div>
                  <textarea
                    rows={6}
                    value={formDescription}
                    onChange={(e) => allowText(e.target.value, 'Mô tả', 500) && setFormDescription(e.target.value)}
                    placeholder="Nhập thông tin xuất xứ, thành phần, công dụng, hạn sử dụng..."
                    className="w-full p-3 rounded-lg border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              {modalTab === 'branch' && (
                <div className="space-y-4">
                  <div className="p-3.5 bg-blue-50/70 border border-blue-200/80 rounded-xl flex items-center justify-between">
                    <div>
                      <div className="font-bold text-slate-800 text-xs">
                        Phân bổ số lượng tồn kho theo từng chi nhánh kho
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Mặt hàng sẽ có mặt ở tất cả các kho. Bạn có thể nhập tồn kho ban đầu riêng cho từng cơ sở.
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-slate-400 font-medium">Tổng tồn các kho:</div>
                      <div className="font-mono font-extrabold text-blue-700 text-sm">
                        {(permittedFacilities.length > 0 ? permittedFacilities : facilities).reduce((sum, f) => sum + (Number(formWarehouseStocks[f.name]) || 0), 0).toLocaleString('vi-VN')} {formUom}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {(permittedFacilities.length > 0 ? permittedFacilities : facilities).map((fac) => {
                      const curQty = formWarehouseStocks[fac.name] ?? 0;
                      return (
                        <div
                          key={fac.code || fac.name}
                          className="p-3 rounded-xl border border-slate-200 bg-white hover:border-blue-300 transition flex items-center justify-between gap-4 shadow-2xs"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                              {fac.code ? fac.code.slice(0, 4) : 'KHO'}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-slate-800 text-xs truncate">{fac.name}</div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {fac.address || 'Cơ sở kho hệ thống'}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[11px] text-slate-500 font-medium">Tồn tại kho:</span>
                            <div className="relative w-28">
                              <DecimalInput
                                decimals={QUANTITY_DECIMALS}
                                value={Number(curQty) || 0}
                                onChange={(v) => {
                                  const val = v ?? 0;
                                  const updated = {
                                    ...formWarehouseStocks,
                                    [fac.name]: val,
                                  };
                                  setFormWarehouseStocks(updated);
                                  if (fac.name.trim().toLowerCase() === (formWarehouse || warehouseFilter).trim().toLowerCase()) {
                                    setFormStockQuantity(val);
                                  }
                                }}
                                className="w-full h-8 pl-2.5 pr-8 rounded-lg border border-slate-200 text-xs font-mono font-bold text-right focus:outline-none focus:border-blue-500"
                              />
                              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                                {formUom}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer (Ảnh 1) */}
            <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 bg-slate-50/50">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formIsDirectSale}
                  onChange={(e) => setFormIsDirectSale(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="font-bold text-slate-800 text-xs">Bán trực tiếp</span>
                <Info size={14} className="text-slate-400" />
              </label>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Bỏ qua
                </button>

                {modalMode === 'create' && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSaveItem(undefined, true)}
                    className="px-4 py-2 rounded-lg border border-blue-300 bg-blue-50 text-xs font-bold text-blue-700 hover:bg-blue-100 transition cursor-pointer shadow-2xs disabled:opacity-50"
                  >
                    {isSaving ? 'Đang lưu CSDL...' : 'Lưu & Tạo thêm hàng'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSaveItem(undefined, false)}
                  className="px-6 py-2 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-xs font-bold text-white transition cursor-pointer shadow-xs disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSaving && <RefreshCw size={12} className="animate-spin" />}
                  <span>{isSaving ? 'Đang lưu CSDL...' : 'Lưu'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5b. MODAL XÁC NHẬN PHẠM VI ÁP DỤNG GIÁ VỐN (PHIÊN BẢN MỚI RỘNG RÃI & CHUYÊN NGHIỆP) */}
      {costConfirmModalOpen && (
        <CostScopeConfirmModal
          warehouseFilter={warehouseFilter}
          facilities={facilities}
          setCostConfirmModalOpen={setCostConfirmModalOpen}
          costScope={costScope}
          setCostScope={setCostScope}
          costSelectedBranches={costSelectedBranches}
          setCostSelectedBranches={setCostSelectedBranches}
          pendingKeepOpen={pendingKeepOpen}
          costBranchSearch={costBranchSearch}
          setCostBranchSearch={setCostBranchSearch}
          formWarehouse={formWarehouse}
          isSaving={isSaving}
          permittedFacilities={permittedFacilities}
          executeSaveItem={executeSaveItem}
        />
      )}

      {/* 6. MODAL 2: THIẾT LẬP ĐƠN VỊ TÍNH VÀ THUỘC TÍNH (CHÍNH XÁC THEO ẢNH 2, 3, 4 - HỖ TRỢ TỰ NHẬP TỰ DO) */}
      {configModalOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6 animate-in fade-in overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl relative max-h-[92vh] flex flex-col my-auto">
            {/* Header Modal 2 */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">
                Thiết lập đơn vị tính và thuộc tính
              </h3>
              <button
                type="button"
                onClick={() => setConfigModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 transition cursor-pointer p-1 rounded-lg hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            {/* Body Scrollable Modal 2 */}
            <div className="p-6 overflow-y-auto space-y-6 text-xs flex-1">
              {/* Phần 1: ĐƠN VỊ TÍNH (Ảnh 2) */}
              <div className="space-y-2.5">
                <div>
                  <div className="font-bold text-slate-900 text-xs">Đơn vị tính</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Thêm đơn vị bán hoặc nhập như chai, lốc, thùng. Đặt công thức quy đổi để tính nhanh giá và tồn kho. Ví dụ: 1 lốc = 4 chai, 1 thùng = 20 lốc.
                  </div>
                </div>

                {/* Danh sách thẻ Đơn vị tính Pills (Ảnh 2) */}
                <div className="flex items-center gap-2.5 flex-wrap pt-1">
                  {tempUnits.map((u, uIdx) => (
                    <div
                      key={uIdx}
                      className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-2 font-medium ${
                        u.isBase
                          ? 'bg-blue-50 border-blue-200 text-blue-800'
                          : 'bg-white border-slate-200 text-slate-800 shadow-2xs'
                      }`}
                    >
                      <span className="font-bold">
                        {u.name}{' '}
                        {u.isBase
                          ? '(Đơn vị cơ bản)'
                          : `(${unitRateLabel(u, tempUnits, tempUnits.find((x) => x.isBase)?.name || 'Cơ bản')})`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (u.isBase) return warn('Đơn vị cơ bản luôn có hệ số 1.');
                          // Sửa theo đúng đơn vị đang quy đổi (VD thùng đặt theo túi thì nhập số túi)
                          const ref = u.refUnitName ? tempUnits.find((x) => x.name === u.refUnitName) : undefined;
                          const label = ref ? ref.name : tempUnits.find((x) => x.isBase)?.name || 'đơn vị cơ bản';
                          const current = ref && u.refRate ? u.refRate : u.conversionRate;
                          const rate = prompt(`1 ${u.name} = ? ${label}`, current.toString());
                          // Hệ số 0 / âm / không phải số: báo lỗi thay vì lặng lẽ bỏ qua (SYS-MST-08)
                          if (rate !== null && !(Number(rate) > 0)) {
                            alert('Số lượng quy đổi phải lớn hơn 0.');
                            return;
                          }
                          if (rate && Number(rate) * (ref?.conversionRate ?? 1) > MAX_QUANTITY) {
                            alert(`Số lượng quy đổi không được vượt quá ${MAX_QUANTITY.toLocaleString('vi-VN')}.`);
                            return;
                          }
                          if (rate && Number(rate) > 0) {
                            const r = Number(rate);
                            const effective = r * (ref?.conversionRate ?? 1);
                            if (!Number.isFinite(effective) || effective === 1 || effective > MAX_QUANTITY || r > MAX_QUANTITY)
                              return warn('Hệ số quy đổi phải khác 1 và trong giới hạn cho phép.');
                            const edited: GoodsUnitConversion = ref
                              ? { ...u, refRate: r, conversionRate: r * ref.conversionRate }
                              : { ...u, conversionRate: r, refUnitName: undefined, refRate: undefined };
                            // Đơn vị khác đặt theo đơn vị vừa sửa thì tính lại số đơn vị cơ bản
                            const updated = tempUnits.map((x, i) =>
                              i === uIdx
                                ? edited
                                : x.refUnitName === u.name && x.refRate
                                  ? { ...x, conversionRate: x.refRate * edited.conversionRate }
                                  : x
                            );
                            if (updated.some(x => !x.isBase && (x.conversionRate === 1 || x.conversionRate > MAX_QUANTITY)))
                              return warn('Hệ số của đơn vị liên quan bằng 1 hoặc vượt giới hạn.');
                            setTempUnits(updated);
                            const gen = generateVariantMatrix(
                              updated,
                              tempAttributes,
                              tempVariants,
                              Number(formCostPrice) || 0,
                              Number(formStandardPrice) || 0,
                              Number(formStockQuantity) || 0,
                              formCode
                            );
                            setTempVariants(gen);
                          }
                        }}
                        className="text-slate-400 hover:text-blue-600 transition cursor-pointer"
                        title="Chỉnh sửa quy đổi"
                      >
                        <Edit2 size={12} />
                      </button>
                      <span className="text-[10px] text-slate-400">• Bán trực tiếp</span>
                      {!u.isBase && (
                        <button
                          type="button"
                          onClick={() => {
                            // Đơn vị khác đặt theo đơn vị bị xoá thì hiển thị lại theo đơn vị cơ bản (số quy đổi giữ nguyên)
                            const updated = tempUnits
                              .filter((_, i) => i !== uIdx)
                              .map((x) => (x.refUnitName === u.name ? { ...x, refUnitName: undefined, refRate: undefined } : x));
                            setTempUnits(updated);
                            const gen = generateVariantMatrix(
                              updated,
                              tempAttributes,
                              tempVariants,
                              Number(formCostPrice) || 0,
                              Number(formStandardPrice) || 0,
                              Number(formStockQuantity) || 0,
                              formCode
                            );
                            setTempVariants(gen);
                          }}
                          className="text-slate-300 hover:text-rose-500 transition cursor-pointer ml-1"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      setNewUnitName('');
                      setNewUnitRate('');
                      setNewUnitRefName('');
                      setUnitFormError(null);
                      setShowAddUnitInline(true);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-dashed border-blue-300 text-blue-600 hover:bg-blue-50 font-bold text-xs transition cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Thêm đơn vị</span>
                  </button>
                </div>

                {/* Inline Form Thêm Đơn Vị Mới (Hỗ trợ TỰ NHẬP tên đơn vị tự do) */}
                {showAddUnitInline && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 animate-in fade-in">
                  <div className="flex items-center gap-3 flex-wrap">
                    <div className="w-48">
                      <CustomCombobox
                        value={newUnitName}
                        onChange={(v) => {
                          if (!allowText(v, 'Đơn vị tính', 50)) return;
                          setNewUnitName(v);
                          setUnitFormError(null);
                        }}
                        options={uomOptions}
                        placeholder="Tự nhập ĐVT (Lốc, Thùng...)"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-600 text-xs">
                      <span>1 {newUnitName || 'Đơn vị'} =</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={newUnitRate}
                        placeholder="SL"
                        onChange={(e) => {
                          const v = e.target.value.replace(',', '.').replace(/^0+(?=\d)/, '');
                          if (!/^\d*\.?\d*$/.test(v) || Number(v) > MAX_QUANTITY) return warn('Hệ số quy đổi phải là số dương trong giới hạn.');
                          setNewUnitRate(v);
                          setUnitFormError(null);
                        }}
                        className="w-16 h-9 px-2 rounded-lg border border-slate-200 bg-white font-mono text-center text-xs"
                      />
                      {/* Đơn vị quy đổi: chọn đơn vị cơ bản hoặc một đơn vị đã có (VD 1 thùng = 10 túi) */}
                      <select
                        value={newUnitRefName || tempUnits.find((u) => u.isBase)?.name || ''}
                        onChange={(e) => {
                          const base = tempUnits.find((u) => u.isBase)?.name;
                          setNewUnitRefName(e.target.value === base ? '' : e.target.value);
                          setUnitFormError(null);
                        }}
                        className="h-9 px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 cursor-pointer focus:outline-none focus:border-[#0071BA]"
                        title="Đơn vị quy đổi"
                      >
                        {tempUnits.map((u) => (
                          <option key={u.name} value={u.name}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                      {(() => {
                        // Gợi ý số đơn vị cơ bản khi quy đổi theo đơn vị khác đơn vị cơ bản
                        const base = tempUnits.find((u) => u.isBase);
                        const ref = tempUnits.find((u) => u.name === newUnitRefName);
                        const rate = Number(newUnitRate);
                        if (!base || !ref || ref.isBase || !(rate > 0)) return null;
                        return (
                          <span className="text-[11px] text-slate-500">
                            (= {(rate * ref.conversionRate).toLocaleString('vi-VN')} {base.name})
                          </span>
                        );
                      })()}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAddUnit()}
                      disabled={savingUnitConfig}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs transition cursor-pointer shadow-xs disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {savingUnitConfig ? 'Đang lưu...' : 'Lưu đơn vị'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddUnitInline(false);
                        setUnitFormError(null);
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-white text-xs transition cursor-pointer"
                    >
                      Hủy
                    </button>
                  </div>
                  {unitFormError && <div className="text-[11px] font-medium text-rose-600">{unitFormError}</div>}
                  </div>
                )}
              </div>

              {/* Phần 2: THUỘC TÍNH (Ảnh 2, 3, 4 - HỖ TRỢ TỰ NHẬP TÊN THUỘC TÍNH BẤT KỲ) */}
              <div className="space-y-3 pt-3 border-t border-slate-200">
                <div>
                  <div className="font-bold text-slate-900 text-xs">Thuộc tính</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Thêm đặc điểm như hương vị, dung tích, màu sắc. Tên thuộc tính có thể tự nhập bất kỳ (VD: Dung tích, Độ bóng,...) hoặc chọn gợi ý.
                  </div>
                </div>

                {/* Các dòng thuộc tính (Ảnh 3, 4) */}
                <div className="space-y-3">
                  {tempAttributes.map((attr, aIdx) => (
                    <div key={aIdx} className="space-y-2">
                      <div className="flex items-center gap-2.5">
                        {/* Combobox Loại thuộc tính: TỰ NHẬP tự do hoặc chọn gợi ý */}
                        <div className="w-52 shrink-0">
                          <CustomCombobox
                            value={attr.name}
                            onChange={(val) => {
                              if (!allowText(val, 'Tên thuộc tính', 50)) return;
                              const updated = tempAttributes.map((x, i) => (i === aIdx ? { ...x, name: val } : x));
                              setTempAttributes(updated);
                            }}
                            options={attributeNames}
                            placeholder="Tự nhập thuộc tính..."
                          />
                        </div>

                        {/* Ô Nhập Giá Trị Thuộc Tính Tags (Ảnh 4: Dâu x, Vani x) */}
                        <div className="flex-1 min-h-[36px] p-1.5 rounded-lg border border-slate-200 bg-white flex items-center gap-1.5 flex-wrap focus-within:border-blue-500">
                          {attr.values.map((tag, tIdx) => {
                            // Giá trị đã là một hàng (chính hàng này / hàng khác cùng nhóm): không xóa ở đây
                            const isOwn = aIdx === 0 && includesValue(configOwnValue ? [configOwnValue] : [], tag);
                            const isSibling = aIdx === 0 && includesValue(configSiblingValues, tag);
                            return (
                              <span
                                key={tIdx}
                                title={
                                  isOwn
                                    ? 'Giá trị của hàng đang sửa'
                                    : isSibling
                                      ? 'Đã có hàng riêng cùng loại, sửa ở chính hàng đó'
                                      : undefined
                                }
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold text-xs border ${
                                  isOwn
                                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                                    : isSibling
                                      ? 'bg-slate-50 text-slate-500 border-slate-200'
                                      : 'bg-slate-100 text-slate-800 border-slate-200'
                                }`}
                              >
                                <span>{tag}</span>
                                {isOwn || isSibling ? (
                                  <Lock size={10} className="text-slate-400" />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveTag(aIdx, tag)}
                                    className="text-slate-400 hover:text-rose-600 transition cursor-pointer"
                                  >
                                    <X size={12} />
                                  </button>
                                )}
                              </span>
                            );
                          })}

                          <input
                            type="text"
                            value={attrDrafts[aIdx] ?? ''}
                            placeholder={attr.values.length === 0 ? 'Nhập giá trị thuộc tính và enter' : 'Thêm tiếp...'}
                            onChange={(e) => {
                              const value = e.target.value;
                              if (value.split(',').some(v => v.trim().length > 100)) return warn('Giá trị thuộc tính tối đa 100 ký tự.');
                              setAttrDrafts(prev => ({ ...prev, [aIdx]: value }));
                            }}
                            onBlur={() => {
                              // Gõ xong mà chưa Enter vẫn ghi nhận giá trị
                              const text = attrDrafts[aIdx] ?? '';
                              if (!text.trim()) return;
                              handleAddTagToAttribute(aIdx, text);
                              setAttrDrafts((prev) => ({ ...prev, [aIdx]: '' }));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ',') {
                                e.preventDefault();
                                handleAddTagToAttribute(aIdx, attrDrafts[aIdx] ?? '');
                                setAttrDrafts((prev) => ({ ...prev, [aIdx]: '' }));
                              }
                            }}
                            className="flex-1 min-w-[140px] h-6 px-1.5 text-xs text-slate-800 focus:outline-none placeholder-slate-400"
                          />
                        </div>

                        {/* Nút Chọn Nhanh (Ảnh 3, 4) */}
                        <button
                          type="button"
                          onClick={() => setActiveQuickTagAttrIndex(activeQuickTagAttrIndex === aIdx ? null : aIdx)}
                          className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-xs transition cursor-pointer shrink-0"
                        >
                          Chọn nhanh
                        </button>

                        {/* Xóa Thuộc Tính */}
                        <button
                          type="button"
                          onClick={() => handleRemoveAttribute(aIdx)}
                          className="p-2 text-slate-400 hover:text-rose-600 transition cursor-pointer shrink-0"
                          title="Xóa thuộc tính"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>

                      {/* Popover Gợi Ý Chọn Nhanh Tags (Ảnh 3) */}
                      {activeQuickTagAttrIndex === aIdx && (
                        <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-xl space-y-2 animate-in fade-in">
                          <div className="text-[11px] font-bold text-blue-900">
                            Gợi ý giá trị phổ biến cho &ldquo;{attr.name}&rdquo;:
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {getQuickTagOptions(attr.name).map((opt, oIdx) => (
                              <button
                                key={oIdx}
                                type="button"
                                onClick={() => handleAddTagToAttribute(aIdx, opt)}
                                className="px-2.5 py-1 rounded-md bg-white border border-blue-200 text-blue-800 hover:bg-blue-600 hover:text-white text-xs font-semibold transition cursor-pointer shadow-2xs"
                              >
                                + {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={handleAddAttribute}
                    className="inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-700 font-bold text-xs cursor-pointer pt-1"
                  >
                    <Plus size={14} />
                    <span>Thêm thuộc tính</span>
                  </button>
                </div>
              </div>

              {/* Phần 3: HÀNG CÙNG LOẠI (MA TRẬN BIẾN THỂ - ẢNH 2, 4) */}
              <div className="space-y-3 pt-3 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900 text-xs">Hàng cùng loại</span>
                    <span className="text-[11px] text-slate-400 font-normal">
                      ({tempVariants.length} mặt hàng được tự động sinh)
                    </span>
                    {splitSameTypeConfig(tempAttributes, tempVariants, configSiblingValues, configOwnValue).newGroups.length > 0 && (
                      <span className="text-[11px] text-blue-600 font-normal">
                        · Mỗi giá trị thuộc tính mới sẽ tạo thành một hàng riêng cùng loại (mã để trống = tự sinh)
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => showToast('Mở bảng công thức thiết lập giá bán')}
                    className="text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 font-semibold text-xs cursor-pointer"
                  >
                    <RefreshCw size={12} />
                    <span>Thiết lập giá</span>
                  </button>
                </div>

                {/* Bảng Ma Trận Biến Thể (Ảnh 2, 4) */}
                <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600 uppercase">
                          {tempAttributes.length > 0 && <th className="py-2.5 px-3 min-w-[120px]">Giá trị thuộc tính</th>}
                          <th className="py-2.5 px-3 min-w-[80px]">Đơn vị</th>
                          <th className="py-2.5 px-3 text-center min-w-[70px]">Quy đổi</th>
                          <th className="py-2.5 px-3 min-w-[130px]">Mã hàng</th>
                          <th className="py-2.5 px-3 min-w-[120px]">Mã vạch</th>
                          <th className="py-2.5 px-3 min-w-[110px]">Giá vốn</th>
                          <th className="py-2.5 px-3 min-w-[110px]">Giá bán</th>
                          <th className="py-2.5 px-3 min-w-[90px]">Tồn kho</th>
                          <th className="py-2.5 px-2 w-10 text-center"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {tempVariants.map((v) => {
                          // Dòng của chính hàng đang sửa: giá vốn / tồn tính từ giá vốn bình quân / tồn hiện tại (chỉ xem).
                          // Dòng giá trị thuộc tính mới (sẽ thành hàng cùng loại khác): nhập giá vốn / tồn ban đầu.
                          const isOwnRow =
                            (v.attributeValue ?? '').trim().toLowerCase() === (configOwnRowValue ?? '').trim().toLowerCase();
                          return (
                          <tr key={v.id} className="hover:bg-slate-50">
                            {tempAttributes.length > 0 && (
                              <td className="py-2 px-3 font-semibold text-slate-800">
                                {v.attributeValue || 'Mặc định'}
                              </td>
                            )}
                            <td className="py-2 px-3 font-medium text-slate-700">{v.unitName}</td>
                            <td className="py-2 px-3 text-center font-mono text-slate-500">{v.conversionRate}</td>
                            <td className="py-2 px-3">
                              <MasterCodeInput kind="product" disabled={isOwnRow && v.conversionRate === 1} original={editingItem?.variants?.find((row) => row.id === v.id)?.code}
                                type="text"
                                value={v.code}
                                onChange={(value) => handleUpdateVariantRow(v.id, 'code', value)}
                                placeholder="Tự động"
                                className="w-full h-8 px-2 rounded border border-slate-200 text-xs font-mono"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                value={v.barcode}
                                onChange={(e) => enterBarcode(e.target.value, value => handleUpdateVariantRow(v.id, 'barcode', value))}
                                placeholder="Nhập mã vạch"
                                className="w-full h-8 px-2 rounded border border-slate-200 text-xs font-mono"
                              />
                            </td>
                            <td className="py-2 px-3">
                              {isOwnRow ? (
                                <div
                                  className="w-full h-8 px-2 rounded border border-slate-200 bg-slate-50 text-xs font-mono text-slate-600 flex items-center cursor-not-allowed"
                                  title={`Giá vốn bình quân hiện tại × ${v.conversionRate}. Tự cập nhật khi nhập hàng; muốn sửa thì sửa ô Giá vốn của hàng hóa.`}
                                >
                                  {formatCostInputValue(v.costPrice) || '0'}
                                </div>
                              ) : (
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={formatThousands(v.costPrice)}
                                  onChange={(e) => {
                                    if (/[^0-9.]/.test(e.target.value)) return warn('Chỉ nhập số nguyên không âm.');
                                    const raw = e.target.value.replace(/\D/g, '');
                                    if (Number(raw) > MAX_QUANTITY) return warn('Giá trị tối đa ' + MAX_QUANTITY.toLocaleString('vi-VN') + '.');
                                    handleUpdateVariantRow(v.id, 'costPrice', raw === '' ? 0 : Number(raw));
                                  }}
                                  className="w-full h-8 px-2 rounded border border-slate-200 text-xs font-mono"
                                />
                              )}
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="text"
                                inputMode="numeric"
                                value={formatThousands(v.salePrice)}
                                onChange={(e) => {
                                  if (/[^0-9.]/.test(e.target.value)) return warn('Chỉ nhập số nguyên không âm.');
                                  const raw = e.target.value.replace(/\D/g, '');
                                  if (Number(raw) > MAX_QUANTITY) return warn('Giá trị tối đa ' + MAX_QUANTITY.toLocaleString('vi-VN') + '.');
                                  // Dòng đơn vị cơ bản của chính hàng = Giá bán của hàng: bấm Xong thì ô Giá bán đổi theo và
                                  // lưu luôn giá bán (bảng giá chung, màn Bán hàng cùng nhận giá mới); Bỏ qua thì giữ giá cũ
                                  handleUpdateVariantRow(v.id, 'salePrice', raw === '' ? 0 : Number(raw));
                                }}
                                title={
                                  isOwnRow && v.conversionRate === 1
                                    ? 'Giá bán của hàng hóa (Bảng giá chung). Sửa ở đây là sửa giá bán của hàng.'
                                    : undefined
                                }
                                className="w-full h-8 px-2 rounded border border-slate-200 text-xs font-mono font-bold text-blue-700"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <div className="relative">
                                {isOwnRow ? (
                                  <div
                                    className="w-full h-8 pl-2 pr-6 rounded border border-slate-200 bg-slate-50 text-xs font-mono text-slate-600 flex items-center cursor-not-allowed"
                                    title={`Tồn hiện tại tại kho đang làm việc ÷ ${v.conversionRate}. Thay đổi tồn qua nhập hàng / kiểm kho / ô Tồn kho của hàng hóa.`}
                                  >
                                    {formatStockQty(Number(v.stock) || 0)}
                                  </div>
                                ) : (
                                  <DecimalInput
                                    decimals={QUANTITY_DECIMALS}
                                    value={Number(v.stock) || 0}
                                    onChange={(val) => handleUpdateVariantRow(v.id, 'stock', val ?? 0)}
                                    className="w-full h-8 pl-2 pr-6 rounded border border-slate-200 text-xs font-mono"
                                  />
                                )}
                                <Warehouse size={12} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400" />
                              </div>
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteVariantRow(v.id)}
                                className="p-1 text-slate-300 hover:text-rose-600 transition cursor-pointer"
                                title="Xóa dòng biến thể"
                              >
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Modal 2 (Ảnh 2, 4) */}
            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50/50">
              <button
                type="button"
                onClick={() => setConfigModalOpen(false)}
                className="px-5 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
              >
                Bỏ qua
              </button>
              <button
                type="button"
                onClick={() => void handleApplyConfigModal()}
                disabled={savingUnitConfig}
                className="px-6 py-2 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-xs font-bold text-white transition cursor-pointer shadow-xs disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {savingUnitConfig ? 'Đang lưu...' : 'Xong'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Xem ảnh hàng hóa phóng to */}
      {lightbox && (
        <ImageLightbox images={lightbox.images} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      )}

      {/* MODAL XEM BẢNG GIÁ SẢN PHẨM (CHỈ XEM) */}
      <ViewPriceBooksModal
        item={viewingPriceBookItem}
        isOpen={!!viewingPriceBookItem}
        onClose={() => setViewingPriceBookItem(null)}
      />

      {/* MODAL TÙY CHỌN CỘT XUẤT FILE EXCEL (ẢNH 1 & 3) */}
      <GoodsExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        items={itemsToExport}
        onExportSuccess={handleExportSuccess}
      />

      {/* MODAL NHẬP HÀNG HÓA TỪ FILE DỮ LIỆU (ẢNH 2 & 3) */}
      <GoodsImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        existingGoods={goods}
        onImportSuccess={handleImportSuccess}
        warehouses={permittedFacilities.length > 0 ? permittedFacilities : facilities}
        // Kho làm việc trên Header (không dùng kho đang lọc – có thể là chi nhánh cũ lưu trong phiên)
        defaultWarehouse={activeWorkingWarehouse.name || warehouseFilter}
      />

      {/* FLOATING DOCK DOWNLOAD FILE ĐÃ KẾT XUẤT (ẢNH 2) */}
      <GoodsExportDownloadDock
        isOpen={isExportDockOpen}
        onClose={() => setIsExportDockOpen(false)}
        fileName={lastExportedFile?.fileName || ''}
        workbook={lastExportedFile?.workbook || null}
      />

      {/* QUICK MODAL: TẠO MỚI NHÓM HÀNG */}
      {isQuickCategoryModalOpen && (
        <QuickCreateCategoryModal
          setIsQuickCategoryModalOpen={setIsQuickCategoryModalOpen}
          newCategoryName={newCategoryName}
          setNewCategoryName={setNewCategoryName}
          newCategoryDesc={newCategoryDesc}
          setNewCategoryDesc={setNewCategoryDesc}
          isSavingCategory={isSavingCategory}
          handleSaveQuickCategory={handleSaveQuickCategory}
        />
      )}

      {/* Sửa / xóa nhóm hàng (nút bút chì ở bộ lọc Nhóm hàng) */}
      {editingCategory && (
        <EditCategoryModal
          category={editingCategory}
          productCount={categoryCounts[editingCategory.categoryName] ?? 0}
          onClose={() => setEditingCategory(null)}
          onSaved={(oldName, saved) => {
            handleCategoryChanged(oldName, saved.categoryName);
            showToast(`Đã lưu nhóm hàng "${saved.categoryName}"`);
          }}
          onDeleted={(name) => {
            handleCategoryChanged(name, null);
            showToast(`Đã xóa nhóm hàng "${name}"`);
          }}
        />
      )}

      {/* QUICK MODAL: TẠO MỚI VỊ TRÍ KHO (ẢNH 2) */}
      {isQuickLocationModalOpen && (
        <QuickCreateLocationModal
          setIsQuickLocationModalOpen={setIsQuickLocationModalOpen}
          newLocationName={newLocationName}
          setNewLocationName={setNewLocationName}
          handleSaveQuickLocation={handleSaveQuickLocation}
        />
      )}

      {/* Sửa / xóa vị trí, thương hiệu (bút chì trong ô chọn ở form và bộ lọc Vị trí) */}
      {editingTextValue && (
        <EditOptionNameModal
          key={`${editingTextValue.field}:${editingTextValue.name}`}
          title={editingTextValue.field === 'locations' ? 'Sửa vị trí' : 'Sửa thương hiệu'}
          label={editingTextValue.field === 'locations' ? 'Vị trí' : 'Tên thương hiệu'}
          noun={editingTextValue.field === 'locations' ? 'vị trí' : 'thương hiệu'}
          initialName={editingTextValue.name}
          usageCount={countGoodsUsing(editingTextValue.field, editingTextValue.name)}
          onClose={() => setEditingTextValue(null)}
          onSave={handleSaveTextValue}
          onDelete={handleDeleteTextValue}
        />
      )}

      {/* QUICK MODAL: TẠO MỚI THƯƠNG HIỆU (ẢNH 2) */}
      {isQuickBrandModalOpen && (
        <QuickCreateBrandModal
          setIsQuickBrandModalOpen={setIsQuickBrandModalOpen}
          newBrandName={newBrandName}
          setNewBrandName={setNewBrandName}
          handleSaveQuickBrand={handleSaveQuickBrand}
        />
      )}
    </div>
  );
};
