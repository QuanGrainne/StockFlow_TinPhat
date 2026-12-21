// src/features/purchases/screens/CreatePurchaseScreen.tsx
// Màn hình Tạo mới & Chỉnh sửa phiếu nhập hàng chuẩn hóa theo giao diện Chuyển hàng

'use client';

import { confirmPurchasePrices } from '@/features/purchases/utils/confirmPurchasePrices';
import BusinessTimeInput from '@/components/BusinessTimeInput';
import { actualError, vnIso, vnMinute } from '@/utils/businessTime';
import LimitedText from '@/components/LimitedText';
import DocumentCodeInput from '@/components/DocumentCodeInput';
import { documentCodeError } from '@/utils/documentCode';
import { tabSession } from '@/lib/auth/tabSession';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Search,
  ChevronRight,
  ChevronLeft,
  Trash2,
  Check,
  FileSpreadsheet,
  X,
  Warehouse,
  ChevronDown,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Plus,
  Info,
  Pencil,
  CircleUserRound,
  Image as ImageIcon,
} from 'lucide-react';
import { useActiveWarehouse } from '@/lib/warehouse/useActiveWarehouse';
import { adminService } from '@/features/admin/services/adminService';
import { productService, BackendProduct } from '@/features/products/services/productService';
import { supplierService } from '@/features/suppliers/services/supplierService';
import { purchasePayableError } from '../utils/payableLimit';
import { Supplier } from '@/features/suppliers/types';
import { purchaseService } from '@/features/purchases/services/purchaseService';
import { purchaseOrderService } from '@/features/purchase-orders/services/purchaseOrderService';
import type { PurchaseOrderItem } from '@/features/purchase-orders/types';
import { PO_STATUS } from '@/features/purchase-orders/utils/purchaseOrderUtils';
import { parseSheetQuantity, MAX_UNIT_PRICE, MAX_UNIT_PRICE_DIGITS, MAX_QUANTITY, exceedsMaxAggregateAmount, formatMoneyDisplay, formatMoneyFull } from '@/lib/utils/money';
import { QuickAddSupplierModal } from '@/features/purchases/components/QuickAddSupplierModal';
import { SupplierPickerDropdown } from '@/features/purchases/components/SupplierPickerDropdown';
import { AddFromCategoryPopover } from '@/features/purchases/components/AddFromCategoryPopover';
import { DecimalInput } from '@/components/inputs/DecimalInput';
import { NumberInput } from '@/components/inputs/NumberInput';
import { formatCost } from '@/lib/utils/cost';
import { documentAmountError, MAX_PAYMENT_AMOUNT, MAX_PAYMENT_AMOUNT_DIGITS } from '@/lib/utils/money';
import { parseSaleUnits, type SaleUnitOption } from '@/lib/products/saleUnits';
import { UnitSelect } from '@/components/products/UnitSelect';
import * as XLSX from 'xlsx';
import { ProductThumb } from '@/components/ProductThumb';
import { DiscountInput, discountAmount, type DiscountType } from '@/components/inputs/DiscountInput';
import {
  PurchaseDisplayOptions,
  usePurchaseColumnVisibility,
} from '@/features/purchases/components/PurchaseDisplayOptions';

export interface CreatePurchaseItemRow {
  productId: number;
  productCode: string;
  productName: string;
  unitName: string;
  currentStock: number;
  /** Giá vốn hiện tại (bình quân gia quyền) — cột tùy chọn */
  costPrice: number;
  /** Giá bán niêm yết — dùng để cảnh báo đơn giá nhập cao hơn giá bán */
  salePrice: number;
  imageUrl?: string | null;
  categoryName?: string;
  quantity: number;
  unitPrice: number;
  /** Kiểu nhập giảm giá dòng: VND (trên 1 đơn vị) hoặc PERCENT */
  discountType: DiscountType;
  /** Giá trị người dùng nhập (VND hoặc %) */
  discountValue: number;
  /** % giảm quy đổi — gửi lên backend (DtlGoodsReceiptItem dùng DiscountPercent) */
  discountPercent: number;
  lineTotal: number;
  lotNumber?: string;
  /**
   * Phiếu nhập: quantity = SL nhập kho (vào tồn, tính tiền), defectQuantity = SL lỗi (trả lại NCC,
   * không vào tồn, không tính tiền). SL giao (NCC giao tới) = SL nhập kho + SL lỗi.
   */
  defectQuantity?: number;
  /** Nhập theo phiếu đặt: SL còn phải nhập (SL đặt − SL đã nhập kho ở các lần nhập khác); SL nhập kho không được vượt số này */
  remainingQty?: number;
  /**
   * SL giao tối đa: tạo mới = remainingQty; sửa phiếu đã có = max(remainingQty, SL giao cũ)
   * (sau đó NCC giao bù hàng lỗi ở phiếu khác làm SL còn phải nhập giảm, phiếu cũ vẫn giữ được SL giao của nó).
   */
  maxDeliveredQty?: number;
  /**
   * Chọn đơn vị khi nhập liệu (VD nhập theo thùng): units = đơn vị của hàng, rate = hệ số đơn vị đang chọn.
   * Trên màn hình SL / đơn giá / giảm giá / tồn / giá vốn / giá bán theo đơn vị đang chọn;
   * gửi lên server quy về đơn vị cơ bản (SL × hệ số, đơn giá ÷ hệ số) – phiếu lưu theo đơn vị cơ bản.
   */
  units?: SaleUnitOption[];
  rate?: number;
}

function invalidDiscount(base: number, value: number, type: DiscountType) {
  return !Number.isFinite(value) || value < 0 || value > (type === 'PERCENT' ? 100 : Math.round(base));
}

/** Số tiền giảm trên 1 đơn vị (không vượt quá đơn giá) */
function discountPerUnit(row: Pick<CreatePurchaseItemRow, 'unitPrice' | 'discountType' | 'discountValue'>): number {
  return discountAmount(row.unitPrice, row.discountType, row.discountValue);
}

/** Tính lại % giảm quy đổi và thành tiền của dòng sau khi đổi SL / đơn giá / giảm giá */
function recalcRow(row: CreatePurchaseItemRow): CreatePurchaseItemRow {
  const perUnit = discountPerUnit(row);
  return {
    ...row,
    discountPercent: row.unitPrice > 0 ? (perUnit / row.unitPrice) * 100 : 0,
    lineTotal: row.quantity * (row.unitPrice - perUnit),
  };
}

/**
 * Ô chỉ hiển thị số trong bảng hàng: số rất lớn (mốc 10^12) không được tràn đè sang cột bên cạnh.
 * min-w-0 vì ô con của grid mặc định min-width:auto nên overflow-hidden không có tác dụng nếu thiếu.
 */
const numCellCls = 'text-right pr-2 pt-1.5 min-w-0 overflow-hidden whitespace-nowrap tabular-nums';

/** Hiển thị tiền VND: làm tròn về đồng, phân cách hàng nghìn bằng dấu chấm */
const formatVnd = (n: number) => formatMoneyDisplay(n || 0);

/**
 * Cột số co giãn: màn rộng thì rộng `max` (đủ cho mốc 10^12), màn hẹp thì co lại vừa số dài nhất đang có trong cột
 * (không nhỏ hơn `min` = đủ cho tiêu đề cột) để bảng không bị cuộn ngang khi số còn ngắn.
 */
function numberColumn(texts: string[], min: number, max: number): [string, number] {
  const widest = texts.reduce((w, text) => {
    const digits = text.replace(/\D/g, '').length;
    return Math.max(w, digits * 8 + (text.length - digits) * 5 + 32); // chữ số ~8px, dấu phân cách ~5px, 32px lề ô
  }, 0);
  const width = Math.min(max, Math.max(min, widest));
  return [`minmax(${width}px,${max}px)`, width];
}

// Khớp giới hạn cột DB (trx_goods_receipts / trx_purchase_orders: notes varchar(500), code varchar(30))
const MAX_NOTES_LENGTH = 500;

/** Tạo dòng phiếu nhập mới từ hàng hóa (SL 1, đơn giá mặc định = giá vốn, nếu chưa có thì giá bán) */
function buildRowFromProduct(prod: BackendProduct): CreatePurchaseItemRow {
  // Giá vốn bình quân có thể lẻ (VD 19.999,99) → đơn giá nhập mặc định làm tròn về đồng
  const initialPrice = Math.round(prod.costPrice > 0 ? prod.costPrice : prod.standardPrice || 0);
  return {
    productId: prod.productId,
    productCode: prod.code,
    productName: prod.name,
    unitName: prod.uom || 'Cái',
    currentStock: prod.stockQuantity || 0,
    costPrice: prod.costPrice || 0,
    salePrice: prod.standardPrice || 0,
    imageUrl: prod.imageUrl ?? null,
    categoryName: prod.categoryName,
    quantity: 1,
    unitPrice: initialPrice,
    discountType: 'VND',
    discountValue: 0,
    discountPercent: 0,
    lineTotal: initialPrice,
    units: parseSaleUnits(prod.variantsJson, prod.uom || 'Cái', prod.code),
    rate: 1,
  };
}

/** Đổi đơn vị của dòng: giá / giảm giá VNĐ / giá vốn / giá bán × (hệ số mới ÷ hệ số cũ), tồn ÷ ; SL giữ nguyên số đã nhập */
function changeRowUnit(row: CreatePurchaseItemRow, unit: SaleUnitOption): CreatePurchaseItemRow {
  const k = unit.rate / (row.rate ?? 1);
  return recalcRow({
    ...row,
    rate: unit.rate,
    unitName: unit.name,
    productCode: unit.code || row.units?.[0]?.code || row.productCode,
    unitPrice: Math.round(row.unitPrice * k),
    discountValue: row.discountType === 'VND' ? Math.round(row.discountValue * k) : row.discountValue,
    costPrice: row.costPrice * k,
    salePrice: row.salePrice * k,
    currentStock: row.currentStock / k,
  });
}

/** SL / đơn giá gửi lên server theo đơn vị cơ bản */
const roundQty = (value: number) => Number(value.toFixed(2));
const toBaseQty = (row: CreatePurchaseItemRow, qty: number) => Number((qty * (row.rate ?? 1)).toFixed(8));
const toBasePrice = (row: CreatePurchaseItemRow, price: number) => Math.round((price / (row.rate ?? 1)) * 10000) / 10000;

const MAX_PURCHASE_QTY = MAX_QUANTITY; // 10^12 — mốc số lượng dùng chung

/**
 * Dòng phiếu từ dòng phiếu đặt hàng nhập (bổ sung tồn / giá vốn / ảnh từ danh mục).
 * remainingQty: chỉ truyền khi nhập theo phiếu đặt (giới hạn SL giao).
 */
function buildRowFromOrderItem(
  it: PurchaseOrderItem,
  quantity: number,
  prod?: BackendProduct,
  remainingQty?: number
): CreatePurchaseItemRow {
  const percent = it.discountPercent || 0;
  return recalcRow({
    productId: it.productId,
    productCode: it.productCode,
    productName: it.productName,
    unitName: it.unit || 'Cái',
    currentStock: prod?.stockQuantity ?? 0,
    costPrice: prod?.costPrice ?? 0,
    salePrice: prod?.standardPrice ?? 0,
    imageUrl: prod?.imageUrl ?? null,
    categoryName: prod?.categoryName,
    quantity,
    // Nhập theo phiếu đặt: giữ đúng đơn giá đặt (máy chủ đối chiếu với phiếu đặt); sửa phiếu đặt thì làm tròn về đồng như cũ
    unitPrice: remainingQty !== undefined ? it.unitPrice : Math.round(it.unitPrice),
    discountType: 'PERCENT',
    discountValue: percent,
    discountPercent: percent,
    lineTotal: 0,
    remainingQty,
    maxDeliveredQty: remainingQty,
  });
}

const formatQty = (n: number) => (n || 0).toLocaleString('vi-VN');

/** SL giao (NCC giao tới) = SL nhập kho + SL lỗi */
const deliveredOf = (it: CreatePurchaseItemRow) => roundQty(it.quantity + (it.defectQuantity ?? 0));

interface CreatePurchaseScreenProps {
  /** receipt = phiếu nhập hàng (mặc định); order = phiếu đặt hàng nhập (không nhập kho, không thanh toán) */
  mode?: 'receipt' | 'order';
}

export default function CreatePurchaseScreen({ mode = 'receipt' }: CreatePurchaseScreenProps = {}) {
  const isOrder = mode === 'order';
  const router = useRouter();
  const searchParams = useSearchParams();
  const editPurchaseId = searchParams.get('id') || searchParams.get('edit');
  // Sao chép: nạp hàng hóa / NCC / giảm giá của phiếu nguồn vào một phiếu MỚI
  const copyPurchaseId = editPurchaseId ? null : searchParams.get('copy');
  const sourcePurchaseId = editPurchaseId || copyPurchaseId;
  // Nhập hàng từ danh mục hàng hóa: ?products=1,2,3 → thêm sẵn các hàng đã chọn vào phiếu mới;
  // kèm số lượng ?products=1:5,2:2.5 (VD đặt hàng nhập NVL còn thiếu từ màn Lập lệnh sản xuất,
  // hoặc NVL theo kế hoạch sản xuất từ màn Duyệt kế hoạch); ?notes= điền sẵn ghi chú phiếu.
  const prefillProductIds = sourcePurchaseId ? null : searchParams.get('products');
  const prefillNotes = sourcePurchaseId ? null : searchParams.get('notes');
  // Nhập hàng theo phiếu đặt hàng nhập: ?po=<id> → nạp phần chưa nhập của phiếu đặt
  const fromPoId = isOrder || sourcePurchaseId ? null : searchParams.get('po');

  const { activeWarehouse: workingWarehouse, setActiveWarehouse, warehouses: allWarehouses } = useActiveWarehouse();
  // Kho nhận từ MRP chỉ áp dụng cho phiếu mới này, không đổi kho làm việc của người dùng.
  const fromMrp = isOrder && !sourcePurchaseId && (searchParams.has('mrpWarehouseId') || searchParams.has('mrpRunId'));
  const mrpWarehouse = fromMrp ? searchParams.get('mrpWarehouseId') : null;
  const mrpRunId = fromMrp ? Number(searchParams.get('mrpRunId')) : undefined;
  const destination = mrpRunId && Number.isSafeInteger(mrpRunId) && mrpRunId > 0
    ? allWarehouses.find((w) => String(w.warehouseId) === mrpWarehouse)
    : undefined;
  const activeWarehouse = !fromMrp ? workingWarehouse : destination;
  const prefillWarehouseId = activeWarehouse?.warehouseId;

  // ─── Current User Info & Profile (Giống chuẩn Chuyển hàng) ───────────────────
  const [userDisplay, setUserDisplay] = useState('Quản trị viên Hệ thống');
  const [currentUser, setCurrentUser] = useState({
    name: 'Quản trị viên Hệ thống',
    code: 'NV-ADMIN',
    title: 'Quản trị viên',
    avatar: null as string | null,
    initials: 'AD',
  });
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);

  useEffect(() => {
    try {
      const raw = tabSession.get('stockflow_user');
      let u: any = null;
      if (raw) {
        u = JSON.parse(raw);
        const name = u.fullName || u.username || 'Quản trị viên Hệ thống';
        const code = u.code || 'NV-ADMIN';
        const title = u.title || 'Quản trị viên';
        const avatar = u.avatar || null;
        const initials = name.slice(0, 2).toUpperCase();
        setCurrentUser({ name, code, title, avatar, initials });
        setUserDisplay(name);
      }

      adminService.getStaffList().then((list) => {
        if (list && list.length > 0 && u) {
          const matched = list.find(
            (s) =>
              (s.username && u.username && s.username.toLowerCase() === u.username.toLowerCase()) ||
              (s.code && u.code && s.code.toUpperCase() === u.code.toUpperCase()) ||
              (s.email && u.email && s.email.toLowerCase() === u.email.toLowerCase()) ||
              (s.name && u.fullName && s.name.toLowerCase() === u.fullName.toLowerCase())
          );
          if (matched) {
            setCurrentUser((prev) => ({
              ...prev,
              avatar: prev.avatar || matched.avatar || null,
              code: prev.code || matched.code,
              title: prev.title || matched.title || matched.roleTitle,
              name: prev.name || matched.name,
            }));
            setUserDisplay(matched.name || (u?.fullName || u?.username || 'Quản trị viên Hệ thống'));
          }
        }
      }).catch(() => undefined); // T18: getStaffList ném lỗi khi API lỗi; ở đây chỉ để lấy avatar nên bỏ qua.
    } catch {
      // ignore
    }
  }, []);

  // ─── Header Form State ───────────────────────────────────────────────────────
  const [purchaseCode, setPurchaseCode] = useState('');
  const [purchaseDateTime, setPurchaseDateTime] = useState(() => vnMinute());
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [supplierSearchKeyword, setSupplierSearchKeyword] = useState('');
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);
  const [showQuickAddSupplier, setShowQuickAddSupplier] = useState(false);
  const supplierRef = useRef<HTMLDivElement>(null);
  const [missingSupplier, setMissingSupplier] = useState(false);
  const [lineError, setLineError] = useState<{ id: number; text: string } | null>(null);
  const focusSupplier = () => {
    setMissingSupplier(true);
    setIsSidebarCollapsed(false);
    requestAnimationFrame(() => supplierRef.current?.querySelector('input')?.focus());
  };
  const focusLine = (id: number, text: string, discount = false) => {
    setLineError({ id, text });
    requestAnimationFrame(() => {
      const row = document.getElementById('purchase-row-' + id);
      row?.scrollIntoView({ block: 'nearest' });
      row?.querySelector<HTMLElement>(discount ? '[data-line-discount] button' : 'input')?.focus();
    });
  };

  const [externalPoNumber, setExternalPoNumber] = useState('');
  // Giảm giá toàn phiếu: VND hoặc % trên tổng tiền hàng (popover giống giảm giá từng dòng)
  const [orderDiscountValue, setOrderDiscountValue] = useState<number>(0);
  const [orderDiscountType, setOrderDiscountType] = useState<DiscountType>('VND');
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'BANK_TRANSFER'>('CASH');
  // Tiền đã trả trước NCC còn nằm trên phiếu đặt (chưa trừ vào phiếu nhập): sửa phiếu đặt / nhập theo phiếu đặt
  const [poDeposit, setPoDeposit] = useState(0);
  // Phiếu nhập đã hoàn thành: phần trả trước theo phiếu đặt đã trừ vào phiếu này (chỉ hiển thị)
  const [receiptDeposit, setReceiptDeposit] = useState(0);
  const [notes, setNotes] = useState(() => prefillNotes?.slice(0, MAX_NOTES_LENGTH) ?? '');
  // Phiếu đặt hàng nhập: ngày hàng dự kiến về kho (yyyy-MM-dd), '' = chưa rõ
  const [expectedDate, setExpectedDate] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'COMPLETED'>('DRAFT');
  // Trạng thái gốc của phiếu đang mở để sửa (null = phiếu mới / sao chép)
  const [originalStatus, setOriginalStatus] = useState<'DRAFT' | 'COMPLETED' | null>(null);
  const [originalTotal, setOriginalTotal] = useState(0);
  const isCompletedEdit = Boolean(editPurchaseId) && originalStatus === 'COMPLETED';
  const loadedSourceRef = useRef<string | null>(null);
  // Phiếu đặt hàng nhập đang sửa: trạng thái gốc (null = phiếu mới / sao chép)
  const [orderOriginalStatus, setOrderOriginalStatus] = useState<'DRAFT' | 'ORDERED' | null>(null);
  // Phiếu nhập theo phiếu đặt hàng nhập
  const [linkedPo, setLinkedPo] = useState<{ id: number; code: string; orderDate?: string | null; version?: number } | null>(null);
  // Phiếu nhập theo phiếu đặt (tạo mới ?po= hoặc sửa phiếu nhập có liên kết): mã phiếu đặt.
  // Khi có: không thêm/xoá hàng, không sửa đơn giá / giảm giá; SL giao ≤ SL còn phải nhập.
  // Muốn đổi thì quay về sửa phiếu đặt rồi nhập lại.
  const [receiptOrderDate, setReceiptOrderDate] = useState<string | null>(null);
  const [lockedPoCode, setLockedPoCode] = useState<string | null>(null);
  // Sửa phiếu đặt ngay trong màn Nhập hàng (chỉ khi phiếu đặt chưa có phiếu nhập nào — quy tắc sửa phiếu đặt ở backend):
  // mở khóa hàng hóa / SL đặt / giá; phải "Lưu phiếu đặt" (xác nhận) rồi mới Hoàn thành phiếu nhập.
  const [poEditable, setPoEditable] = useState(false);
  const [isEditingPo, setIsEditingPo] = useState(false);
  // Thông tin phiếu đặt giữ nguyên khi lưu (ngày đặt, ngày giao dự kiến, ghi chú)
  const [poMeta, setPoMeta] = useState<{ orderDate?: string | null; expectedDate?: string | null; notes?: string | null } | null>(null);
  // Tăng để nạp lại phiếu đặt (sau khi lưu / hủy sửa)
  const [poReloadTick, setPoReloadTick] = useState(0);
  const isFromPo = !isOrder && lockedPoCode !== null;
  const isPoLocked = isFromPo && !isEditingPo;
  // Kho cố định theo phiếu nguồn (sửa phiếu đặt / nhập theo phiếu đặt), không theo kho làm việc
  const [fixedWarehouse, setFixedWarehouse] = useState<{ id: number; name: string } | null>(null);

  // ─── Products & Lines State ─────────────────────────────────────────────────
  const [items, setItems] = useState<CreatePurchaseItemRow[]>([]);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const { columns, toggle: toggleColumn } = usePurchaseColumnVisibility();
  const paidInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  // Bố cục cột bảng hàng hóa theo các cột tùy chọn đang bật
  const { gridTemplate, tableMinWidth } = useMemo(() => {
    const cols: [string, number][] = [
      ['36px', 36], // xóa
      ['44px', 44], // STT
      ...(columns.image ? ([['48px', 48]] as [string, number][]) : []),
      ['110px', 110], // Mã hàng
      ['minmax(170px,1fr)', 170], // Tên hàng
      ['70px', 70], // ĐVT
      // Các cột số: tối đa đủ rộng cho mốc 10^12 ("1.000.000.000.000" – 17 ký tự), thiếu chỗ thì co theo số đang có
      ...(columns.stock ? [numberColumn(items.map((i) => formatQty(i.currentStock)), 90, 130)] : []),
      ...(columns.costPrice ? [numberColumn(items.map((i) => formatCost(i.costPrice)), 90, 150)] : []),
      ...(columns.salePrice ? [numberColumn(items.map((i) => formatVnd(i.salePrice)), 90, 150)] : []),
      // Còn phải nhập / SL đặt (nhập theo phiếu đặt)
      ...(isFromPo ? [numberColumn(items.map((i) => formatQty(i.remainingQty ?? 0)), 110, 130)] : []),
      // SL đặt (phiếu đặt) / SL giao (phiếu nhập)
      numberColumn(items.map((i) => formatQty(isOrder ? i.quantity : deliveredOf(i))), 90, 150),
      ...(isOrder
        ? []
        : [
            numberColumn(items.map((i) => formatQty(i.defectQuantity ?? 0)), 85, 120), // SL lỗi
            numberColumn(items.map((i) => formatQty(i.quantity)), 100, 120), // SL nhập kho
          ]),
      numberColumn(items.map((i) => formatVnd(i.unitPrice)), 95, 150), // Đơn giá
      numberColumn(items.map((i) => formatVnd(discountPerUnit(i))), 90, 130), // Giảm giá
      numberColumn(items.map((i) => formatVnd(i.lineTotal)), 115, 180), // Thành tiền
    ];
    return {
      gridTemplate: cols.map((c) => c[0]).join(' '),
      tableMinWidth: cols.reduce((sum, c) => sum + c[1], 24),
    };
  }, [columns, isOrder, isFromPo, items]);

  // ─── Search & Suggestions State ─────────────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<BackendProduct[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ─── Toast / Confirmation Modal ─────────────────────────────────────────────
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' | 'warning' } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    /** Chữ nút đồng ý (mặc định "Đồng ý hoàn thành") */
    confirmText?: string;
    onConfirm: () => void;
  } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' | 'warning' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 3000);
  };

  // ─── Load Suppliers ─────────────────────────────────────────────────────────
  useEffect(() => {
    async function loadSuppliers() {
      try {
        const data = await supplierService.getSuppliers({ status: 'ACTIVE' });
        setSuppliers(data);
        // NCC tạm (nạp từ phiếu nguồn khi sửa / sao chép) → thay bằng bản ghi đầy đủ
        setSelectedSupplier((prev) => (prev ? data.find((s) => s.id === prev.id) ?? prev : prev));
      } catch (err) {
        console.warn('Lỗi tải danh sách NCC:', err);
      }
    }
    loadSuppliers();
  }, []);

  // ─── NCC – mặt hàng NCC đã từng giao (phiếu nhập hoàn thành) → tránh chọn nhầm NCC ───
  // partnerId → tập productId. NCC mới / hàng mới chưa có lịch sử: chỉ xếp sau, không chặn chọn.
  const [supplierProducts, setSupplierProducts] = useState<Map<number, Set<number>>>(new Map());
  useEffect(() => {
    supplierService
      .getProductLinks()
      .then((links) => {
        const m = new Map<number, Set<number>>();
        links.forEach((l) => {
          const set = m.get(l.partnerId) ?? new Set<number>();
          set.add(l.productId);
          m.set(l.partnerId, set);
        });
        setSupplierProducts(m);
      })
      .catch(() => undefined); // thiếu dữ liệu gợi ý thì danh sách NCC giữ thứ tự cũ
  }, []);

  const distinctItemCount = new Set(items.map((it) => it.productId)).size;
  // Danh sách chọn NCC: SupplierPickerDropdown gọi API gợi ý (giá nhập, số lần mua, NCC có đủ mặt hàng) – BUG-03

  /** Hàng trong phiếu mà NCC đang chọn chưa từng giao (để cảnh báo chọn nhầm NCC) */
  const notSuppliedBySelected = useMemo(() => {
    if (!selectedSupplier || items.length === 0) return [];
    const set = supplierProducts.get(Number(selectedSupplier.id));
    return items.filter((it) => !set?.has(it.productId));
  }, [selectedSupplier, items, supplierProducts]);

  // Ô tìm hàng: đã chọn NCC thì hàng NCC đó từng giao lên đầu
  const sortedSearchResults = useMemo(() => {
    const set = selectedSupplier ? supplierProducts.get(Number(selectedSupplier.id)) : undefined;
    if (!set) return searchResults;
    return [...searchResults].sort((a, b) => Number(set.has(b.productId)) - Number(set.has(a.productId)));
  }, [searchResults, selectedSupplier, supplierProducts]);
  const selectedSupplierProducts = selectedSupplier ? supplierProducts.get(Number(selectedSupplier.id)) : undefined;

  // Click outside supplier dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (supplierRef.current && !supplierRef.current.contains(e.target as Node)) {
        setShowSupplierDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // ─── Load phiếu nguồn: sửa (?edit=) hoặc sao chép (?copy=) ─────────────────────
  useEffect(() => {
    if (isOrder || !sourcePurchaseId || loadedSourceRef.current === sourcePurchaseId) return;
    loadedSourceRef.current = sourcePurchaseId;
    const isCopy = Boolean(copyPurchaseId);
    async function loadEditData() {
      try {
        const detail = await purchaseService.getPurchaseById(Number(sourcePurchaseId));
        if (detail) {
          if (!isCopy && detail.status === 'CANCELLED') {
            showToast('Phiếu nhập đã hủy, không thể chỉnh sửa', 'error');
            router.replace('/purchases');
            return;
          }
          if (isCopy) {
            setPurchaseCode('');
            setStatus('DRAFT');
            setOriginalStatus(null);
            setPurchaseDateTime(vnMinute());
          } else {
            const st = detail.status === 'COMPLETED' ? 'COMPLETED' : 'DRAFT';
            setPurchaseCode(detail.grCode);
            setStatus(st);
            setOriginalStatus(st);
            if (st === 'COMPLETED') {
              setOriginalTotal(detail.totalAmount);
              setPaidAmount(detail.paidAmount || 0);
              setReceiptDeposit(detail.depositAmount ?? 0);
              if (detail.paymentMethod === 'BANK_TRANSFER') setPaymentMethod('BANK_TRANSFER');
            }
            if (detail.receivedDate) {
              setPurchaseDateTime(vnMinute(detail.receivedDate));
            }
          }
          setExternalPoNumber(detail.externalPoNumber || '');
          setNotes(isCopy ? '' : detail.notes || '');
          setOrderDiscountType('VND');
          setOrderDiscountValue(detail.discountAmount || 0);
          if (detail.partnerId) {
            setSelectedSupplier({
              id: String(detail.partnerId),
              currentPayable: detail.partnerCurrentPayable,
              code: detail.partnerCode,
              name: detail.partnerName,
              phone: detail.partnerPhone || undefined,
              status: 'ACTIVE',
            } as Supplier);
          }
          if (detail.items && detail.items.length > 0) {
            // Bổ sung giá vốn / giá bán / ảnh từ danh mục hàng hóa (chi tiết phiếu không trả các trường này)
            let productMap = new Map<number, BackendProduct>();
            try {
              const prods = await productService.getProducts({
                warehouseId: detail.warehouseId,
              });
              productMap = new Map(prods.map((p) => [p.productId, p]));
            } catch {
              // thiếu thông tin phụ thì vẫn hiển thị phiếu
            }
            let rows: CreatePurchaseItemRow[] = detail.items.map((it) => {
                const lineTotal = it.quantity * it.unitPrice * (1 - (it.discountPercent || 0) / 100);
                const prod = productMap.get(it.productId);
                // Phiếu chỉ lưu % giảm của dòng → quy về giảm giá VND trên 1 SP (như lúc nhập, VD 10.000)
                // khi ra số tròn; nếu lẻ (nhập theo %) thì giữ chế độ %.
                const unitDiscountRaw = it.unitPrice * ((it.discountPercent || 0) / 100);
                const unitDiscountVnd = Math.round(unitDiscountRaw);
                const asVnd = Math.abs(unitDiscountRaw - unitDiscountVnd) < 0.01;
                return {
                  productId: it.productId,
                  productCode: it.productCode,
                  productName: it.productName,
                  unitName: it.unit || 'Cái',
                  currentStock: it.currentStock ?? prod?.stockQuantity ?? 0,
                  costPrice: prod?.costPrice ?? 0,
                  salePrice: prod?.standardPrice ?? 0,
                  imageUrl: prod?.imageUrl ?? null,
                  categoryName: prod?.categoryName,
                  quantity: it.quantity,
                  defectQuantity: it.defectQuantity ?? 0,
                  unitPrice: Math.round(it.unitPrice),
                  discountType: asVnd ? ('VND' as const) : ('PERCENT' as const),
                  discountValue: asVnd ? unitDiscountVnd : it.discountPercent || 0,
                  discountPercent: it.discountPercent || 0,
                  lineTotal,
                  lotNumber: it.lotNumber || undefined,
                };
              });

            // Sửa phiếu nhập theo phiếu đặt: dòng hàng theo phiếu đặt (kể cả mặt hàng lần này chưa giao, SL 0),
            // khoá thêm hàng / giá, giới hạn SL giao theo SL còn phải nhập (không tính SL của chính phiếu này)
            if (!isCopy && detail.purchaseOrderId) {
              const poCodeFallback = detail.externalPoNumber || `#${detail.purchaseOrderId}`;
              try {
                const po = await purchaseOrderService.getPurchaseOrder(detail.purchaseOrderId);
                if (detail.status === 'DRAFT') setPoDeposit(po.depositAmount ?? 0);
                setReceiptOrderDate(po.orderDate ?? null);
                const ownAccepted = new Map<number, number>();
                if (detail.status === 'COMPLETED') {
                  detail.items.forEach((it) =>
                    ownAccepted.set(it.productId, (ownAccepted.get(it.productId) ?? 0) + it.quantity)
                  );
                }
                const existing = new Map(rows.map((r) => [r.productId, r]));
                // Đơn giá đúng như đã lưu (không làm tròn) để máy chủ đối chiếu được với phiếu đặt
                const exactPrice = new Map(detail.items.map((it) => [it.productId, it.unitPrice]));
                const orderedIds = new Set<number>();
                const poRows: CreatePurchaseItemRow[] = [];
                for (const it of po.items) {
                  if (it.orderedQty <= 0) continue;
                  orderedIds.add(it.productId);
                  const left = Math.max(0, roundQty(it.orderedQty - it.receivedQty + (ownAccepted.get(it.productId) ?? 0)));
                  const row = existing.get(it.productId);
                  if (row) {
                    poRows.push({
                      ...row,
                      unitPrice: exactPrice.get(it.productId) ?? row.unitPrice,
                      remainingQty: left,
                      maxDeliveredQty: Math.max(left, deliveredOf(row)),
                    });
                  }
                  else if (left > 0) poRows.push(buildRowFromOrderItem(it, 0, productMap.get(it.productId), left));
                }
                // Dòng cũ ngoài phiếu đặt (dữ liệu trước khi khoá) giữ nguyên để không mất dữ liệu
                rows = [...poRows, ...rows.filter((r) => !orderedIds.has(r.productId))];
                setLockedPoCode(po.poCode || poCodeFallback);
              } catch {
                setLockedPoCode(poCodeFallback);
                if (detail.status === 'DRAFT') {
                  showToast('Không tải được tiền trả trước của phiếu đặt. Vui lòng mở lại phiếu nhập.', 'error');
                  return;
                }
              }
            }
            setItems(rows);
          }
        }
      } catch (err) {
        console.error('Failed to load edit purchase:', err);
      }
    }
    loadEditData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourcePurchaseId, copyPurchaseId]);

  // ─── Nạp phiếu đặt hàng nhập: sửa / sao chép (mode order) hoặc nhập theo phiếu đặt (?po=) ───
  const loadedOrderRef = useRef<string | null>(null);
  useEffect(() => {
    const poId = isOrder ? sourcePurchaseId : fromPoId;
    // Khóa theo cả lần nạp lại (poReloadTick): lưu / hủy sửa phiếu đặt trong màn Nhập hàng thì nạp lại số mới nhất
    const loadKey = poId ? `${poId}#${poReloadTick}` : null;
    if (!poId || !loadKey || loadedOrderRef.current === loadKey) return;
    loadedOrderRef.current = loadKey;
    const isCopy = Boolean(copyPurchaseId);
    async function loadOrder() {
      try {
        const po = await purchaseOrderService.getPurchaseOrder(Number(poId));
        let productMap = new Map<number, BackendProduct>();
        try {
          const prods = await productService.getProducts({ warehouseId: po.warehouseId });
          productMap = new Map(prods.map((p) => [p.productId, p]));
        } catch {
          // thiếu thông tin phụ thì vẫn hiển thị phiếu
        }
        const backTo = '/purchase-orders';
        setSelectedSupplier({
          id: String(po.partnerId),
          code: po.partnerCode,
          name: po.partnerName,
          phone: po.partnerPhone || undefined,
          status: 'ACTIVE',
        } as Supplier);

        if (!isOrder) {
          // Nhập theo phiếu đặt: chỉ nạp phần chưa nhập
          if (po.status !== 'ORDERED' && po.status !== 'PARTIAL') {
            showToast(`Phiếu đặt hàng nhập ${po.poCode} không ở trạng thái chờ nhập hàng.`, 'error');
            router.replace(backTo);
            return;
          }
          // SL giao mặc định = SL còn phải nhập; mặt hàng lần này chưa về thì người dùng sửa SL giao về 0
          const remaining = po.items.filter((it) => it.orderedQty > it.receivedQty);
          setItems(
            remaining.map((it) => {
              const left = roundQty(it.orderedQty - it.receivedQty);
              return buildRowFromOrderItem(it, left, productMap.get(it.productId), left);
            })
          );
          setLinkedPo({ id: po.poId, code: po.poCode, orderDate: po.orderDate, version: po.version });
          setLockedPoCode(po.poCode);
          setFixedWarehouse({ id: po.warehouseId, name: po.warehouseName });
          setExternalPoNumber(po.poCode);
          // Giảm giá phiếu đặt chỉ áp vào lần nhập đầu tiên
          setOrderDiscountType('VND');
          setOrderDiscountValue(po.items.some((it) => it.receivedQty > 0) ? 0 : po.discountAmount || 0);
          // Sửa phiếu đặt ngay tại đây: chỉ khi phiếu đặt đang "Đã đặt hàng" và chưa có phiếu nhập nào (trừ phiếu đã hủy)
          setPoEditable(po.status === 'ORDERED' && po.receipts.every((r) => r.status === 'CANCELLED'));
          setPoMeta({ orderDate: po.orderDate, expectedDate: po.expectedDate ?? null, notes: po.notes ?? null });
          setIsEditingPo(false);
          // Tiền trả trước NCC của phiếu đặt tự trừ vào phiếu nhập; ô "Tiền trả NCC" là phần trả thêm lần này
          setPoDeposit(po.depositAmount ?? 0);
          setPaidAmount(0);
          return;
        }

        if (!isCopy && po.status !== 'DRAFT' && po.status !== 'ORDERED') {
          showToast('Chỉ sửa được phiếu tạm hoặc phiếu đã đặt hàng', 'error');
          router.replace(backTo);
          return;
        }
        const lines = po.items.filter((it) => it.orderedQty > 0);
        setItems(lines.map((it) => buildRowFromOrderItem(it, it.orderedQty, productMap.get(it.productId))));
        setOrderDiscountType('VND');
        setOrderDiscountValue(po.discountAmount || 0);
        if (isCopy) {
          setPurchaseCode('');
        } else {
          setPurchaseCode(po.poCode);
          setNotes(po.notes || '');
          setExpectedDate(po.expectedDate ?? '');
          setOrderOriginalStatus(po.status as 'DRAFT' | 'ORDERED');
          setPoDeposit(po.depositAmount ?? 0);
          setFixedWarehouse({ id: po.warehouseId, name: po.warehouseName });
          if (po.orderDate) setPurchaseDateTime(vnMinute(po.orderDate));
        }
      } catch (err) {
        console.error('Lỗi tải phiếu đặt hàng nhập:', err);
        showToast('Không tải được phiếu đặt hàng nhập', 'error');
      }
    }
    loadOrder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOrder, sourcePurchaseId, fromPoId, copyPurchaseId, poReloadTick]);

  // ─── Nạp sẵn hàng đã tick ở danh mục hàng hóa (?products=) ─────────────────────
  const loadedPrefillRef = useRef<string | null>(null);
  useEffect(() => {
    if (!prefillProductIds || !prefillWarehouseId) return;
    const key = `${prefillProductIds}@${prefillWarehouseId}`;
    if (loadedPrefillRef.current === key) return;
    loadedPrefillRef.current = key;
    const qtyById = new Map<number, number>();
    const ids = prefillProductIds
      .split(',')
      .map((part) => {
        const [idText, qtyText] = part.split(':');
        const id = Number(idText.trim());
        const q = Number(qtyText);
        if (Number.isInteger(id) && id > 0 && qtyText && q > 0) qtyById.set(id, Math.ceil(q));
        return id;
      })
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) return;
    async function loadPrefill() {
      try {
        const prods = await productService.getProducts({ warehouseId: prefillWarehouseId });
        const byId = new Map(prods.map((p) => [p.productId, p]));
        // Giữ thứ tự như lúc chọn; bỏ qua hàng không còn tồn tại / ngừng kinh doanh
        const picked = ids
          .map((id) => byId.get(id))
          .filter((p): p is BackendProduct => Boolean(p) && p?.status !== 'INACTIVE');
        setItems(
          picked.map((p) => {
            const row = buildRowFromProduct(p);
            const q = qtyById.get(p.productId);
            return q ? recalcRow({ ...row, quantity: q }) : row;
          })
        );
        if (picked.length < ids.length) {
          showToast(`${ids.length - picked.length} hàng hóa không còn kinh doanh nên không được thêm`, 'warning');
        }
      } catch (err) {
        console.error('Lỗi nạp hàng hóa đã chọn:', err);
        showToast('Không tải được hàng hóa đã chọn', 'error');
      }
    }
    loadPrefill();
  }, [prefillProductIds, prefillWarehouseId]);


  // ─── Handle Global F3 Shortcut to focus product search ──────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F3') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
      // F8: nhập Tiền trả nhà cung cấp
      if (e.key === 'F8') {
        e.preventDefault();
        setIsSidebarCollapsed(false);
        setTimeout(() => {
          paidInputRef.current?.focus();
          paidInputRef.current?.select();
        }, 0);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // ─── Handle Click Outside Search Dropdown ───────────────────────────────────
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setShowSearchDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // ─── Search Products when user types (Debounced) ────────────────────────────
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      setShowSearchDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        // Chưa xác định kho (đang tải) thì tìm không theo kho, không ngầm dùng kho id 1
        const whId = activeWarehouse?.warehouseId || undefined;
        const prods = await productService.getProducts({
          warehouseId: whId,
          search: searchQuery,
          status: 'ACTIVE',
        });
        setSearchResults(prods);
        setShowSearchDropdown(true);
      } catch (err) {
        console.error('Error searching products:', err);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery, activeWarehouse]);

  // ─── Add Product to Items Table ─────────────────────────────────────────────
  /** Đang sửa phiếu đặt trong màn Nhập hàng: dòng mới thêm có SL đặt = SL của dòng */
  const toPoEditRow = (row: CreatePurchaseItemRow): CreatePurchaseItemRow =>
    isEditingPo ? { ...row, remainingQty: row.quantity, maxDeliveredQty: row.quantity } : row;

  /** Đang sửa phiếu đặt: đổi SL đặt của dòng (SL giao theo SL đặt mới, sau khi lưu sẽ nạp lại từ phiếu đặt) */
  const handleUpdateOrderedInPo = (productId: number, value: number) => {
    const qty = Math.max(0, value);
    setItems((prev) =>
      prev.map((it) =>
        it.productId === productId
          ? recalcRow({ ...it, remainingQty: qty, maxDeliveredQty: qty, quantity: qty, defectQuantity: 0 })
          : it
      )
    );
  };

  /** Lưu thay đổi vào phiếu đặt (hỏi xác nhận) → nạp lại phiếu đặt mới rồi mới cho nhập hàng */
  const checkPrices = () => confirmPurchasePrices(Number(selectedSupplier?.id),
    items.filter(row => (isEditingPo ? row.remainingQty ?? row.quantity : row.quantity) > 0)
      .map(row => ({ ...row, unitPrice: toBasePrice(row, row.unitPrice) })));

  const handleSavePoEdits = () => {
    if (!linkedPo) return;
    // Đang sửa phiếu đặt có thể đổi NCC: bắt buộc chọn lại NCC trước khi lưu
    if (!selectedSupplier) {
      focusSupplier();
      showToast('Vui lòng chọn Nhà cung cấp cho phiếu đặt', 'warning');
      setIsSidebarCollapsed(false);
      return;
    }
    if (items.length === 0) {
      showToast('Phiếu đặt phải có ít nhất 1 mặt hàng', 'warning');
      return;
    }
    const zero = items.find((it) => (it.remainingQty ?? 0) <= 0);
    if (zero) {
      showToast(`SL đặt của ${zero.productCode} phải lớn hơn 0 (không đặt nữa thì xóa dòng)`, 'warning');
      return;
    }
    const orderTotal = totalGoods;
    const amountError = documentAmountError(orderTotal, 'phiếu đặt hàng nhập');
    if (amountError) {
      showToast(amountError, 'error');
      return;
    }
    // Giảm giá phiếu tính lại từ state (không dùng orderDiscount khai báo phía dưới)
    const poDiscount = Math.round(
      discountAmount(orderTotal, orderDiscountType, orderDiscountValue)
    );
    // Tiền trả NCC nhập lúc đang sửa = trả trước thêm, ghi vào phiếu đặt (giống "Khách trả thêm" khi sửa đơn đặt hàng bán)
    const extraPaid = Math.max(0, Math.round(paidAmount));
    const orderNet = Math.max(0, Math.round(orderTotal) - poDiscount);
    if (isSubmitting || !validatePurchaseLines(orderTotal)) return;
    if (poDeposit > orderNet) {
      showToast('Giá trị phiếu đặt không được nhỏ hơn số tiền đã trả trước.', 'warning');
      return;
    }
    const excess = Math.max(0, poDeposit + extraPaid - orderNet);
    const methodLabel = paymentMethod === 'BANK_TRANSFER' ? 'chuyển khoản' : 'tiền mặt';
    setConfirmModal({
      isOpen: true,
      title: `Lưu thay đổi phiếu đặt ${linkedPo.code}`,
      confirmText: 'Lưu phiếu đặt',
      message:
        `Thay đổi (nhà cung cấp, hàng hóa, SL đặt, đơn giá, giảm giá) sẽ được lưu vào phiếu đặt hàng nhập ${linkedPo.code}.` +
        (extraPaid > 0 ? ` Trả thêm NCC ${formatVnd(extraPaid)} đ (${methodLabel}).` : '') +
        (excess > 0 ? ` Tiền thừa ${formatVnd(excess)} đ tính vào công nợ NCC.` : '') +
        ' Sau khi lưu, màn hình nạp lại theo phiếu đặt mới để bạn nhập hàng.',
      onConfirm: () => {
        setConfirmModal(null);
        void (async () => {
          try {
            setIsSubmitting(true);
            if (!(await checkPrices())) return;
            await purchaseOrderService.updatePurchaseOrder(linkedPo.id, {
              partnerId: Number(selectedSupplier.id),
              orderDate: poMeta?.orderDate ? poMeta.orderDate : undefined,
              status: 'ORDERED',
              notes: poMeta?.notes ?? null,
              expectedDate: poMeta?.expectedDate ?? null,
              discountAmount: poDiscount,
              paidAmount: extraPaid,
              paymentMethod,
              items: items.map((i) => ({
                productId: i.productId,
                quantity: toBaseQty(i, i.remainingQty ?? i.quantity),
                unitPrice: toBasePrice(i, i.unitPrice),
                discountPercent: i.discountPercent || 0,
              })),
            });
            showToast(
              `Đã lưu phiếu đặt ${linkedPo.code}${extraPaid > 0 ? `, ghi nhận trả trước NCC ${extraPaid.toLocaleString('vi-VN')} đ` : ''}. Kiểm tra SL giao rồi bấm Hoàn thành để nhập hàng.`
            );
            setPaidAmount(0); // đã ghi vào phiếu đặt → nạp lại hiện ở "Đã trả trước NCC"
            setIsEditingPo(false);
            setPoReloadTick((t) => t + 1); // nạp lại: SL còn phải nhập, giá, phiên bản phiếu đặt mới
          } catch (err: unknown) {
            showToast(err instanceof Error && err.message ? err.message : 'Không lưu được phiếu đặt hàng nhập', 'error');
          } finally {
            setIsSubmitting(false);
          }
        })();
      },
    });
  };

  /** Bỏ thay đổi đang sửa → nạp lại phiếu đặt như cũ */
  const handleCancelPoEdits = () => {
    setIsEditingPo(false);
    setPoReloadTick((t) => t + 1);
  };

  const handleSelectProduct = (prod: BackendProduct) => {
    setItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.productId === prod.productId);
      if (existingIdx >= 0) {
        const updated = [...prev];
        const cur = updated[existingIdx];
        updated[existingIdx] = recalcRow({
          ...cur,
          quantity: cur.quantity + 1,
          // Đang sửa phiếu đặt: SL đặt tăng theo
          ...(isEditingPo ? { remainingQty: (cur.remainingQty ?? 0) + 1, maxDeliveredQty: (cur.remainingQty ?? 0) + 1 } : {}),
        });
        return updated;
      }

      return [...prev, toPoEditRow(buildRowFromProduct(prod))];
    });

    setSearchQuery('');
    setShowSearchDropdown(false);
    showToast(`Đã thêm ${prod.name}`);
  };

  // ─── Thêm toàn bộ hàng hóa của nhóm hàng (bỏ qua hàng đã có trong phiếu) ─────
  const handleAddProductsFromCategories = (prods: BackendProduct[], categoryNames: string[]) => {
    const existing = new Set(items.map((i) => i.productId));
    const toAdd = prods.filter((p) => !existing.has(p.productId));
    if (toAdd.length === 0) {
      showToast(
        prods.length === 0
          ? `Nhóm ${categoryNames.join(', ')} chưa có hàng hóa đang kinh doanh`
          : 'Tất cả hàng hóa của nhóm đã có trong phiếu',
        'warning'
      );
      return;
    }
    setItems((prev) => [...prev, ...toAdd.map((p) => toPoEditRow(buildRowFromProduct(p)))]);
    showToast(`Đã thêm ${toAdd.length} hàng hóa từ nhóm ${categoryNames.join(', ')}`);
  };

  // ─── Quantity, Price, Discount Handlers ──────────────────────────────────────
  const handleUpdateQuantity = (productId: number, qty: number) => {
    setItems((prev) =>
      prev.map((it) => (it.productId === productId ? recalcRow({ ...it, quantity: Math.max(0, qty) }) : it))
    );
  };

  // Phiếu nhập: người dùng nhập SL giao (NCC giao tới, gồm cả hàng lỗi) + SL lỗi;
  // SL nhập kho (quantity) = SL giao − SL lỗi, chỉ phần này vào tồn kho và tính tiền.
  // SL giao được về 0 khi đang gõ (xoá ô để gõ lại); kiểm SL > 0 khi lưu (warnZeroReceived).
  // Nhập theo phiếu đặt: SL giao không vượt SL còn phải nhập (muốn nhận thêm thì sửa phiếu đặt trước).
  const handleUpdateDelivered = (productId: number, value: number) => {
    const row = items.find((it) => it.productId === productId);
    if (!row) return;
    let delivered = Math.max(0, value);
    const maxDelivered = row.maxDeliveredQty ?? row.remainingQty;
    if (maxDelivered !== undefined && delivered > maxDelivered) {
      delivered = maxDelivered;
      showToast(
        `${row.productCode}: phiếu đặt ${lockedPoCode} chỉ còn phải nhập ${formatQty(maxDelivered)} ${row.unitName}. Muốn nhận thêm, vui lòng sửa phiếu đặt trước.`,
        'warning'
      );
    }
    // SL giao giảm xuống dưới SL lỗi → SL lỗi giảm theo (cả dòng là hàng lỗi)
    const defect = Math.min(row.defectQuantity ?? 0, delivered);
    setItems((prev) =>
      prev.map((it) =>
        it.productId === productId ? recalcRow({ ...it, quantity: roundQty(delivered - defect), defectQuantity: defect }) : it
      )
    );
  };

  // SL lỗi: không âm và không lớn hơn SL giao (trước đây gõ SL lỗi lớn hơn thì SL nhận tự tăng theo → nhận vượt phiếu đặt).
  // SL giao giữ nguyên, SL nhập kho giảm tương ứng.
  const handleUpdateDefect = (productId: number, value: number) => {
    const row = items.find((it) => it.productId === productId);
    if (!row) return;
    const delivered = deliveredOf(row);
    let defect = Math.max(0, value);
    if (defect > delivered) {
      defect = delivered;
      showToast(
        `SL lỗi của ${row.productCode} không được lớn hơn SL giao (${formatQty(delivered)} ${row.unitName}). Nhập SL giao trước.`,
        'warning'
      );
    }
    setItems((prev) =>
      prev.map((it) =>
        it.productId === productId ? recalcRow({ ...it, quantity: roundQty(delivered - defect), defectQuantity: defect }) : it
      )
    );
  };

  const handleUpdatePrice = (productId: number, price: number) => {
    setItems((prev) =>
      prev.map((it) => (it.productId === productId ? recalcRow({ ...it, unitPrice: Math.max(0, price) }) : it))
    );
  };

  /** Giảm giá dòng theo VND (trên 1 đơn vị) hoặc % — popover Giảm giá [VND | %] */
  const handleUpdateDiscount = (productId: number, value: number, type: DiscountType) => {
    setItems((prev) =>
      prev.map((it) =>
        it.productId === productId ? recalcRow({ ...it, discountType: type, discountValue: Math.max(0, value) }) : it
      )
    );
  };

  const handleRemoveItem = (productId: number) => {
    setItems((prev) => prev.filter((it) => it.productId !== productId));
  };

  // ─── Financial Calculations ─────────────────────────────────────────────────
  // Phiếu nhập: tổng SL nhập kho (không gồm hàng lỗi); phiếu đặt: tổng SL đặt
  const totalQuantity = useMemo(() => {
    return items.reduce((sum, it) => sum + it.quantity, 0);
  }, [items]);
  const totalDefect = useMemo(() => items.reduce((sum, it) => sum + (it.defectQuantity ?? 0), 0), [items]);

  const totalGoods = useMemo(() => {
    return items.reduce((sum, it) => {
      const line = isEditingPo ? (it.remainingQty ?? 0) * (it.unitPrice - discountPerUnit(it)) : it.lineTotal;
      return sum + (isOrder || isEditingPo ? Math.round(line) : line);
    }, 0);
  }, [items, isEditingPo, isOrder]);

  const orderDiscount = useMemo(
    () => discountAmount(totalGoods, orderDiscountType, orderDiscountValue),
    [totalGoods, orderDiscountType, orderDiscountValue]
  );

  const finalPayable = useMemo(() => {
    return Math.max(0, totalGoods - orderDiscount);
  }, [totalGoods, orderDiscount]);

  // Nhập theo phiếu đặt: tiền trả trước NCC còn lại của phiếu đặt tự trừ vào phiếu nhập (tối đa bằng tiền hàng)
  const depositApplied = !isOrder && !isCompletedEdit && !isEditingPo ? Math.min(poDeposit, finalPayable) : 0;

  const debtAmount = useMemo(() => {
    return Math.max(0, finalPayable - depositApplied - paidAmount);
  }, [finalPayable, depositApplied, paidAmount]);

  // Phiếu đặt (và sửa phiếu đặt trong màn nhập hàng): còn cần trả NCC sau tiền đã trả trước + trả thêm lần này
  const orderRemaining = Math.max(0, finalPayable - poDeposit - paidAmount);
  const excessPayment = isCompletedEdit ? 0 : Math.max(0, paidAmount - Math.max(0,
    Math.round(finalPayable) - (isOrder || isEditingPo ? poDeposit : depositApplied)));
  function validatePurchaseLines(base: number) {
    setLineError(null);
    const badQty = items.find(row => {
      const qty = isEditingPo ? row.remainingQty ?? row.quantity : row.quantity;
      return ((isOrder || isEditingPo) && qty <= 0) ||
        [qty, row.defectQuantity ?? 0].some(n => {
          const converted = toBaseQty(row, n);
          return !Number.isInteger(n) || !Number.isInteger(converted);
        });
    });
    if (badQty) {
      focusLine(badQty.productId, 'Số lượng phải là số nguyên dương. Kiểm tra cả đơn vị quy đổi.');
      showToast(`Kiểm tra số lượng ${badQty.productCode}. SL đặt phải là số nguyên dương, số lượng sau quy đổi phải là số nguyên.`, 'warning');
      return false;
    }
    const bad = items.find(row => invalidDiscount(row.unitPrice, row.discountValue, row.discountType));
    if (bad || (!isPoLocked && invalidDiscount(base, orderDiscountValue, orderDiscountType))) {
      if (bad) focusLine(bad.productId, 'Giảm giá không được vượt đơn giá hoặc 100%.', true);
      else {
        setIsSidebarCollapsed(false);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-order-discount] button')?.focus());
      }
      showToast(bad ? `Giảm giá của ${bad.productCode} không được vượt đơn giá hoặc 100%.`
        : 'Giảm giá phiếu không được vượt tiền hàng hoặc 100%.', 'warning');
      return false;
    }
    return true;
  }

  // When finalPayable changes and user hasn't typed a custom paid amount, auto-fill if completed
  useEffect(() => {
    // Phiếu đã nhập: tiền đã trả NCC giữ nguyên, không tự điền lại
    if (isCompletedEdit) return;
    if (status === 'COMPLETED' && paidAmount === 0) {
      setPaidAmount(Math.max(0, Math.round(finalPayable - depositApplied)));
    }
  }, [finalPayable, status, isCompletedEdit]);

  // ─── Excel File Template & Import Handlers ──────────────────────────────────
  // Tải file mẫu (đúng cột mà import đọc). Không dùng hàng mẫu viết cứng:
  // phiếu đang có hàng thì điền sẵn các dòng đó, chưa có thì chỉ có dòng tiêu đề.
  const handleDownloadTemplate = () => {
    const header = ['Mã hàng', 'Tên hàng hóa', 'ĐVT', 'Số lượng', 'Đơn giá', 'Giảm giá(%)'];
    const rows = items.map((it) => [
      it.productCode,
      it.productName,
      it.unitName,
      it.quantity,
      it.unitPrice,
      it.discountType === 'PERCENT' ? it.discountValue : 0,
    ]);
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
    ws['!cols'] = [{ wch: 16 }, { wch: 40 }, { wch: 18 }, { wch: 12 }, { wch: 14 }, { wch: 12 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'NhapHang');
    XLSX.writeFile(wb, 'mau_nhap_hang_tinphat.xlsx');
    showToast('Đã tải file mẫu nhập hàng (cột Mã hàng, Số lượng, Đơn giá, Giảm giá(%)).');
  };

  // Import danh sách hàng nhập từ file Excel: cột "Mã hàng", "Số lượng" (tùy chọn "Đơn giá", "Giảm giá(%)").
  // Trước đây là import giả (luôn nạp 4 hàng đầu danh mục với SL bịa 15/30/45/60, không đọc file).
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;
    const num = (v: unknown) => Number(String(v ?? '').replace(/,/g, '').trim());
    try {
      const wb = XLSX.read(await file.arrayBuffer());
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const lines = data
        .map((r) => ({
          code: String(r['Mã hàng'] ?? r['Ma hang'] ?? r['code'] ?? '').trim(),
          qty: parseSheetQuantity(r['Số lượng'] ?? r['So luong'] ?? r['quantity']),
          price: num(r['Đơn giá'] ?? r['Don gia'] ?? r['price']),
          discount: num(r['Giảm giá(%)'] ?? r['Giảm giá (%)'] ?? r['discount']),
        }))
        .filter((l) => l.code);
      const badQuantity = lines.find(l => !Number.isSafeInteger(l.qty) || l.qty <= 0 || l.qty > MAX_QUANTITY);
      if (badQuantity) {
        showToast(`${badQuantity.code}: số lượng phải là số nguyên dương, tối đa 1.000.000.000.000.`, 'error');
        return;
      }
      if (lines.length === 0) {
        showToast('File không có dữ liệu. Cần cột "Mã hàng" và "Số lượng" (tùy chọn "Đơn giá", "Giảm giá(%)").', 'error');
        return;
      }

      const invalid = lines.find(l => !Number.isFinite(l.discount) || l.discount < 0 || l.discount > 100);
      if (invalid) {
        showToast(`Giảm giá của ${invalid.code} phải từ 0% đến 100%.`, 'error');
        return;
      }
      const whId = activeWarehouse?.warehouseId || undefined;
      const found = await Promise.all(
        lines.map((l) => productService.getProducts({ warehouseId: whId, search: l.code, status: 'ACTIVE' }).catch(() => [] as BackendProduct[]))
      );
      const missing: string[] = [];
      const imported: CreatePurchaseItemRow[] = [];
      lines.forEach((l, i) => {
        const upper = l.code.toUpperCase();
        // Mã hàng chính, hoặc mã đơn vị quy đổi (VD SP004346 = túi của SP004345) → chọn sẵn đơn vị đó
        const match = found[i].find(
          (p) =>
            p.code.toUpperCase() === upper ||
            parseSaleUnits(p.variantsJson, p.uom || 'Cái', p.code).some((u) => (u.code || '').toUpperCase() === upper)
        );
        if (!match) {
          missing.push(l.code);
          return;
        }
        let row = buildRowFromProduct(match);
        const unit = row.units?.find((u) => !u.isBase && (u.code || '').toUpperCase() === upper);
        if (unit) row = changeRowUnit(row, unit);
        imported.push(
          recalcRow({
            ...row,
            quantity: Number.isFinite(l.qty) && l.qty > 0 ? l.qty : 1,
            unitPrice: Number.isFinite(l.price) && l.price > 0 ? l.price : row.unitPrice,
            discountType: Number.isFinite(l.discount) && l.discount > 0 ? 'PERCENT' : row.discountType,
            discountValue: Number.isFinite(l.discount) && l.discount > 0 ? l.discount : row.discountValue,
          })
        );
      });

      // Hàng đã có trên phiếu thì thay bằng dòng trong file
      setItems((prev) => {
        const importedIds = new Set(imported.map((r) => r.productId));
        return [...prev.filter((r) => !importedIds.has(r.productId)), ...imported];
      });
      showToast(
        missing.length > 0
          ? `Đã thêm ${imported.length} hàng. Không tìm thấy: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '...' : ''}`
          : `Đã thêm ${imported.length} hàng từ file ${file.name}`,
        missing.length > 0 ? 'error' : 'success'
      );
    } catch {
      showToast('Không đọc được file Excel.', 'error');
    }
  };

  // ─── Validate giới hạn số lượng & tiền tránh tràn DB (NUMERIC(18,4)/(18,2)) ─
  const validateAmountLimits = (completing: boolean): typeof toastMessage => {
    for (const row of items) {
      if (row.quantity + (row.defectQuantity ?? 0) > MAX_PURCHASE_QTY) {
        return { text: `Số lượng của ${row.productCode} không được vượt quá ${MAX_PURCHASE_QTY.toLocaleString('vi-VN')}`, type: 'warning' };
      }
      if (row.unitPrice > MAX_UNIT_PRICE) {
        return { text: `Đơn giá nhập của ${row.productCode} không được vượt quá ${MAX_UNIT_PRICE.toLocaleString('vi-VN')} đ`, type: 'warning' };
      }
    }
    const amountError = documentAmountError(totalGoods, 'phiếu nhập hàng');
    if (amountError) return { text: amountError, type: 'warning' };
    if (!isOrder && exceedsMaxAggregateAmount(paidAmount)) {
      return { text: 'Tiền trả nhà cung cấp vượt quá giới hạn tối đa cho phép (10^24 đ)', type: 'warning' };
    }
    if (completing && selectedSupplier) {
      const currentPayable = selectedSupplier.currentPayable
        ?? suppliers.find((s) => s.id === selectedSupplier.id)?.currentPayable;
      if (currentPayable != null) {
        const text = purchasePayableError(currentPayable, finalPayable, isCompletedEdit ? originalTotal : paidAmount);
        if (text) return { text, type: 'error' };
      }
    }
    return null;
  };

  // Kiểm tra độ dài ghi chú & mã phiếu khớp giới hạn DB (500 / 30 ký tự) trước khi gửi API
  const validateTextLimits = (checkCode: boolean): boolean => {
    const dateError = actualError(purchaseDateTime, isOrder ? 'Thời gian đặt hàng' : 'Thời gian nhập hàng', isOrder ? undefined : (linkedPo?.orderDate ?? receiptOrderDate));
    if (dateError) {
      requestAnimationFrame(() => document.getElementById('purchase-actual-date')?.focus());
      setIsSidebarCollapsed(false);
      showToast(dateError, 'warning');
      return false;
    }
    if (checkCode && !editPurchaseId) {
      const error = documentCodeError(purchaseCode, isOrder ? 'PDN' : 'PN');
      if (error) {
        showToast(error, 'warning');
        setIsSidebarCollapsed(false);
        codeInputRef.current?.focus();
        return false;
      }
    }
    if (notes.trim().length > MAX_NOTES_LENGTH) {
      showToast(`Ghi chú không được vượt quá ${MAX_NOTES_LENGTH} ký tự.`, 'warning');
      setIsSidebarCollapsed(false);
      notesRef.current?.focus();
      return false;
    }
    return true;
  };

  // ─── Lưu phiếu đặt hàng nhập (mode order) ────────────────────────────────────
  const executeSaveOrder = async (targetStatus: 'DRAFT' | 'ORDERED') => {
    if (fromMrp && !destination) {
      showToast('Kho nhận từ MRP không còn khả dụng. Vui lòng quay lại MRP và chọn lại kho.', 'error');
      return;
    }
    if (items.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 mặt hàng vào phiếu đặt', 'warning');
      searchInputRef.current?.focus();
      return;
    }
    if (!selectedSupplier) {
      focusSupplier();
      showToast('Vui lòng chọn Nhà cung cấp', 'warning');
      setIsSidebarCollapsed(false);
      return;
    }
    if (isSubmitting || !validatePurchaseLines(totalGoods)) return;
    if (!validateTextLimits(true)) return;
    const orderAmountError = documentAmountError(totalGoods, 'phiếu đặt hàng nhập');
    if (orderAmountError) {
      showToast(orderAmountError, 'error');
      return;
    }
    if (expectedDate && purchaseDateTime && expectedDate < purchaseDateTime.slice(0, 10)) {
      requestAnimationFrame(() => document.getElementById('po-expected-date')?.focus());
      showToast('Ngày giao dự kiến không được trước ngày đặt hàng', 'warning');
      setIsSidebarCollapsed(false);
      return;
    }
    // Tiền trả trước NCC: chỉ ghi nhận khi Đặt hàng; phần vượt giá trị đơn chuyển sang công nợ NCC
    const extraPaid = Math.max(0, Math.round(paidAmount));
    if (targetStatus === 'DRAFT' && extraPaid > 0) {
      showToast('Lưu tạm không ghi nhận tiền trả NCC. Bấm "Đặt hàng" để trả trước cho nhà cung cấp, hoặc xóa số tiền trả.', 'warning');
      paidInputRef.current?.focus();
      return;
    }
    if (poDeposit > Math.round(finalPayable)) {
      showToast('Giá trị phiếu đặt không được nhỏ hơn số tiền đã trả trước.', 'warning');
      return;
    }
    try {
      setIsSubmitting(true);
      if (targetStatus === 'ORDERED' && !(await checkPrices())) return;
      const payload = {
        partnerId: Number(selectedSupplier.id),
        orderDate: purchaseDateTime ? vnIso(purchaseDateTime) : undefined,
        status: targetStatus,
        notes: notes.trim() || null,
        expectedDate: expectedDate || null,
        discountAmount: Math.round(orderDiscount),
        items: items.map((i) => ({
          productId: i.productId,
          quantity: toBaseQty(i, i.quantity),
          unitPrice: toBasePrice(i, i.unitPrice),
          discountPercent: i.discountPercent || 0,
        })),
        paidAmount: targetStatus === 'ORDERED' ? extraPaid : 0,
        paymentMethod,
      };
      if (editPurchaseId) {
        await purchaseOrderService.updatePurchaseOrder(editPurchaseId, payload);
        showToast('Đã cập nhật phiếu đặt hàng nhập');
      } else {
        const code = purchaseCode.trim();
        await purchaseOrderService.createPurchaseOrder({
          ...payload,
          warehouseId: activeWarehouse?.warehouseId,
          mrpRunId,
          poCode: code.toUpperCase() || undefined,
        });
        showToast(targetStatus === 'ORDERED' ? 'Đã đặt hàng nhập' : 'Đã lưu tạm phiếu đặt hàng nhập');
      }
      setTimeout(() => router.push('/purchase-orders'), 600);
    } catch (err: unknown) {
      showToast(err instanceof Error && err.message ? err.message : 'Lỗi khi lưu phiếu đặt hàng nhập', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // ─── Submit Actions (Save Draft / Complete) ──────────────────────────────────

  /**
   * Kiểm SL giao trước khi lưu, trả về true nếu có lỗi (đã báo).
   * - Nhập tự do: mọi dòng SL giao > 0.
   * - Nhập theo phiếu đặt: dòng SL giao = 0 là lần này chưa giao (bỏ qua khi lưu), nhưng phải có ít nhất 1 dòng > 0;
   *   SL giao không vượt SL còn phải nhập.
   */
  const warnZeroReceived = (): boolean => {
    if (isPoLocked) {
      if (!items.some((it) => deliveredOf(it) > 0)) {
        if (items[0]) focusLine(items[0].productId, 'Nhập số lượng giao cho ít nhất một mặt hàng.');
        showToast('Vui lòng nhập SL giao cho ít nhất 1 mặt hàng', 'warning');
        return true;
      }
      // SL nhập kho ≤ còn phải nhập; SL giao ≤ giới hạn của dòng (sửa phiếu cũ được giữ SL giao cũ)
      const overAccepted = items.find((it) => it.remainingQty !== undefined && it.quantity > it.remainingQty);
      if (overAccepted) {
        focusLine(overAccepted.productId, 'Số lượng đạt vượt số còn phải nhập.');
        showToast(
          `SL nhập kho của ${overAccepted.productCode} vượt SL còn phải nhập theo phiếu đặt ${lockedPoCode} (${formatQty(overAccepted.remainingQty ?? 0)}). Muốn nhận thêm, vui lòng sửa phiếu đặt trước.`,
          'error'
        );
        return true;
      }
      const overDelivered = items.find((it) => {
        const max = it.maxDeliveredQty ?? it.remainingQty;
        return max !== undefined && deliveredOf(it) > max;
      });
      if (overDelivered) {
        focusLine(overDelivered.productId, 'Số lượng giao vượt số còn phải nhập.');
        showToast(
          `SL giao của ${overDelivered.productCode} vượt SL còn phải nhập theo phiếu đặt ${lockedPoCode} (${formatQty(overDelivered.maxDeliveredQty ?? overDelivered.remainingQty ?? 0)}). Muốn nhận thêm, vui lòng sửa phiếu đặt trước.`,
          'error'
        );
        return true;
      }
      return false;
    }
    const zero = items.find((it) => deliveredOf(it) <= 0);
    if (!zero) return false;
    focusLine(zero.productId, 'Số lượng giao phải là số nguyên dương.');
    showToast(`SL giao của ${zero.productCode} phải lớn hơn 0 (hàng hỏng hết thì nhập SL lỗi bằng SL giao)`, 'warning');
    return true;
  };

  const executeSave = async (targetStatus: 'DRAFT' | 'COMPLETED') => {
    // Đang sửa phiếu đặt: phải lưu phiếu đặt trước rồi mới nhập hàng
    if (isEditingPo) {
      showToast('Đang sửa phiếu đặt: bấm "Lưu phiếu đặt" (hoặc "Hủy sửa") trước khi nhập hàng.', 'warning');
      return;
    }
    if (items.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 mặt hàng vào phiếu nhập', 'warning');
      searchInputRef.current?.focus();
      return;
    }

    if (!selectedSupplier) {
      focusSupplier();
      showToast('Vui lòng chọn Nhà cung cấp', 'warning');
      setIsSidebarCollapsed(false);
      return;
    }

    // Không ngầm dùng kho / nhà cung cấp id 1 khi chưa xác định được (trước đây `|| 1`)
    const partnerId = Number(selectedSupplier.id);
    if (!Number.isInteger(partnerId) || partnerId <= 0) {
      showToast('Nhà cung cấp không hợp lệ. Vui lòng chọn lại nhà cung cấp.', 'warning');
      setIsSidebarCollapsed(false);
      return;
    }
    const targetWarehouseId = fixedWarehouse?.id ?? activeWarehouse?.warehouseId ?? 0;
    if (!editPurchaseId && !(targetWarehouseId > 0)) {
      showToast('Chưa xác định kho nhập hàng. Vui lòng chọn chi nhánh làm việc ở góc trên.', 'warning');
      return;
    }

    if (warnZeroReceived()) return;
    if (!validateTextLimits(true)) return;
    const receiptLimitErr = validateAmountLimits(targetStatus === 'COMPLETED');
    if (receiptLimitErr) {
      showToast(receiptLimitErr.text, receiptLimitErr.type);
      return;
    }

    if (isSubmitting || !validatePurchaseLines(totalGoods)) return;
    try {
      setIsSubmitting(true);
      if (targetStatus === 'COMPLETED' && !(await checkPrices())) return;
      const receivedDate = purchaseDateTime ? vnIso(purchaseDateTime) : new Date().toISOString();
      // Quy về đơn vị cơ bản (dòng chọn đơn vị quy đổi: SL × hệ số, đơn giá ÷ hệ số).
      // Nhập theo phiếu đặt: bỏ dòng SL giao = 0 (mặt hàng lần này chưa giao)
      const lineItems = items.filter((i) => !isPoLocked || deliveredOf(i) > 0).map((i) => ({
        productId: i.productId,
        quantity: toBaseQty(i, i.quantity),
        unitPrice: toBasePrice(i, i.unitPrice),
        discountPercent: i.discountPercent || 0,
        lotNumber: i.lotNumber || null,
        defectQuantity: toBaseQty(i, i.defectQuantity || 0),
      }));
      const discount = Math.round(orderDiscount);

      if (editPurchaseId) {
        // Sửa phiếu (tạm hoặc đã nhập): cập nhật dòng hàng + giảm giá; backend tự đảo/ghi lại tồn kho nếu đã nhập
        const updated = await purchaseService.updatePurchase(editPurchaseId, {
          partnerId,
          externalPoNumber: externalPoNumber.trim() || null,
          receivedDate,
          notes: notes.trim() || null,
          discountAmount: discount,
          items: lineItems,
        });
        if (originalStatus === 'DRAFT' && targetStatus === 'COMPLETED') {
          await purchaseService.completePurchase(editPurchaseId, { paidAmount, paymentMethod });
          showToast(`Nhập hàng thành công! Mã phiếu: ${updated.grCode}. Tồn kho đã cập nhật.`);
        } else {
          showToast(`Đã cập nhật phiếu nhập: ${updated.grCode}`);
        }
      } else {
        const result = await purchaseService.createPurchase({
          warehouseId: targetWarehouseId,
          partnerId,
          purchaseOrderId: linkedPo?.id,
          // Hai người cùng mở 1 phiếu đặt và cùng bấm nhập hàng: máy chủ so phiên bản này, người sau bị chặn
          purchaseOrderVersion: linkedPo?.version,
          purchaseCode: purchaseCode.trim().toUpperCase() || undefined,
          externalPoNumber: externalPoNumber.trim() || null,
          receivedDate,
          status: targetStatus,
          paidAmount: targetStatus === 'COMPLETED' ? paidAmount : 0,
          paymentMethod: paymentMethod,
          notes: notes.trim() || null,
          discountAmount: discount,
          items: lineItems,
        });
        if (targetStatus === 'COMPLETED') {
          showToast(`Nhập hàng thành công! Mã phiếu: ${result.grCode}. Tồn kho đã cập nhật.`);
        } else {
          showToast(`Đã lưu tạm phiếu nhập: ${result.grCode}`);
        }
      }

      setTimeout(() => {
        // Nhập theo phiếu đặt: về danh sách đặt hàng nhập, mở sẵn phiếu để xem đối chiếu số lượng
        router.push(linkedPo ? `/purchase-orders?open=${linkedPo.id}` : '/purchases');
      }, 600);
    } catch (err: unknown) {
      showToast(err instanceof Error && err.message ? err.message : 'Lỗi khi lưu phiếu nhập hàng', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveDraft = () => {
    executeSave('DRAFT');
  };

  // Lưu phiếu đã nhập hàng (hỏi xác nhận cập nhật)
  const handleSaveCompleted = () => {
    if (items.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 mặt hàng vào phiếu nhập', 'warning');
      return;
    }
    if (!validateTextLimits(false)) return;
    const limitError = validateAmountLimits(true);
    if (limitError) {
      showToast(limitError.text, limitError.type);
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Cập nhật phiếu nhập hàng',
      message: `Bạn có chắc chắn muốn cập nhật lại thông tin của phiếu nhập hàng ${purchaseCode}? Tồn kho và công nợ nhà cung cấp sẽ được tính lại theo phiếu mới.`,
      onConfirm: () => {
        setConfirmModal(null);
        executeSave('COMPLETED');
      },
    });
  };

  const handleComplete = () => {
    if (isEditingPo) {
      showToast('Đang sửa phiếu đặt: bấm "Lưu phiếu đặt" (hoặc "Hủy sửa") trước khi nhập hàng.', 'warning');
      return;
    }
    if (items.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 mặt hàng trước khi hoàn thành', 'warning');
      return;
    }

    if (!selectedSupplier) {
      focusSupplier();
      showToast('Vui lòng chọn Nhà cung cấp trước khi hoàn thành', 'warning');
      setIsSidebarCollapsed(false);
      return;
    }

    // Nhập theo phiếu đặt: SL giao vượt SL còn phải nhập bị chặn hẳn ở warnZeroReceived (không còn "Vẫn nhập hàng")
    if (warnZeroReceived()) return;
    if (isSubmitting || !validatePurchaseLines(totalGoods)) return;
    if (!validateTextLimits(true)) return;
    const receiptLimitErr = validateAmountLimits(true);
    if (receiptLimitErr) {
      showToast(receiptLimitErr.text, receiptLimitErr.type);
      return;
    }

    setConfirmModal({
      isOpen: true,
      title: 'Xác nhận hoàn thành nhập kho',
      message:
        `Bạn có chắc chắn muốn hoàn thành phiếu nhập hàng từ nhà cung cấp "${selectedSupplier.name}"? Tồn kho tại kho "${fixedWarehouse?.name || activeWarehouse?.name || 'Kho làm việc'}" sẽ được cập nhật ngay lập tức.`,
      onConfirm: () => {
        setConfirmModal(null);
        executeSave('COMPLETED');
      },
    });
  };

  return (
    <div className="flex flex-col h-[calc(100vh-56px)] bg-transparent text-[13px] text-[#15171a] select-none overflow-hidden font-sans">
      {/* Toast Alert */}
      {toastMessage && (
        <div
          className={`fixed top-16 right-6 z-50 px-4 py-2.5 rounded-[8px] shadow-lg text-white font-medium flex items-center gap-2 transition ${
            toastMessage.type === 'error'
              ? 'bg-[#fb2c36]'
              : toastMessage.type === 'warning'
              ? 'bg-amber-600'
              : 'bg-[#00b63e]'
          }`}
        >
          {toastMessage.type === 'success' && <CheckCircle2 size={16} />}
          {toastMessage.type === 'warning' && <AlertTriangle size={16} />}
          {toastMessage.type === 'error' && <AlertCircle size={16} />}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmModal?.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[8px] shadow-[rgba(169,180,203,0.32)_0px_8px_20px_0px] max-w-md w-full p-5 flex flex-col gap-4 border border-slate-200 animate-in fade-in zoom-in-95">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-full bg-emerald-100 text-emerald-600 shrink-0">
                <CheckCircle2 size={20} />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#15171a]">{confirmModal.title}</h3>
                <p className="text-xs text-[#677484] mt-1 leading-relaxed">{confirmModal.message}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-3.5 py-1.5 rounded-[8px] border border-slate-300 text-[#15171a] hover:bg-[#f7f8f9] font-medium transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={confirmModal.onConfirm}
                className="px-4 py-1.5 rounded-[8px] text-white font-semibold shadow-xs transition cursor-pointer bg-[#00b63e] hover:bg-[#009e35]"
              >
                {confirmModal.confirmText ?? 'Đồng ý hoàn thành'}
              </button>
            </div>
          </div>
        </div>
      )}

      {fromMrp && !destination && (
        <div role="alert" className="bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Chưa xác minh được kho nhận từ MRP. Nếu kho đã ngừng hoạt động hoặc bạn không còn quyền, hãy quay lại MRP để chọn kho khác.
        </div>
      )}
      {/* ─── 1. Header Toolbar Bar (Theo đúng chuẩn chuyển hàng) ─── */}
      <header className="h-12 bg-white/85 backdrop-blur-[2px] border-b border-slate-200 px-4 flex items-center justify-between gap-3 shrink-0 relative z-30">
        {/* Left: Back Arrow + Nhập hàng title */}
        <div className="flex items-center gap-3">
          <Link
            href={isOrder || linkedPo ? '/purchase-orders' : '/purchases'}
            className="p-1 rounded-[8px] text-[#677484] hover:text-[#15171a] hover:bg-[#f7f8f9] transition cursor-pointer"
            title={isOrder ? 'Quay lại danh sách đặt hàng nhập' : 'Quay lại danh sách phiếu nhập'}
          >
            <ArrowLeft size={18} className="stroke-[2.5]" />
          </Link>
          <span className="text-[20px] font-semibold text-[#15171a] tracking-tight whitespace-nowrap leading-[36px]">
            {isOrder ? 'Đặt hàng nhập' : 'Nhập hàng'}
          </span>
        </div>

        {/* Center: Search Box & Utility Action Buttons */}
        <div className="flex-1 max-w-xl mx-4 relative" ref={searchContainerRef}>
          <div className="relative flex items-center">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#677484] pointer-events-none"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => {
                if (searchQuery.trim()) setShowSearchDropdown(true);
              }}
              // Nhập theo phiếu đặt: hàng hóa theo phiếu đặt, không thêm hàng tại đây
              disabled={isPoLocked}
              title={isPoLocked ? `Hàng hóa theo phiếu đặt ${lockedPoCode}. Muốn thêm hàng, vui lòng sửa phiếu đặt trước.` : undefined}
              placeholder={isPoLocked ? 'Nhập theo phiếu đặt: không thêm hàng hóa ngoài phiếu đặt' : 'Tìm hàng hóa theo mã hoặc tên'}
              className="w-full h-8 pl-8 pr-10 rounded-full bg-[#f7f8f9] border border-slate-300 text-[13px] text-[#15171a] placeholder-[#677484] focus:outline-none focus:border-[#0070f4] focus:bg-white transition disabled:cursor-not-allowed disabled:opacity-70"
            />
            {/* Bên trong ô tìm kiếm: Thêm hàng hóa từ nhóm hàng (ẩn khi nhập theo phiếu đặt) */}
            {!isPoLocked && (
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                <AddFromCategoryPopover
                  warehouseId={activeWarehouse?.warehouseId}
                  onAddProducts={handleAddProductsFromCategories}
                  onError={(msg) => showToast(msg, 'error')}
                />
              </div>
            )}

            {/* Product Suggestions Dropdown */}
            {showSearchDropdown && (
              <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-[8px] shadow-[rgba(169,180,203,0.32)_0px_8px_20px_0px] z-50 max-h-80 overflow-y-auto divide-y divide-slate-100">
                {isSearching ? (
                  <div className="p-4 text-center text-[#677484] italic">Đang tìm hàng hóa...</div>
                ) : searchResults.length === 0 ? (
                  <div className="p-4 text-center text-[#677484]">
                    Không tìm thấy hàng hóa nào phù hợp với từ khóa &quot;{searchQuery}&quot;
                  </div>
                ) : (
                  sortedSearchResults.map((prod) => (
                    <div
                      key={prod.productId}
                      onClick={() => handleSelectProduct(prod)}
                      className="p-2.5 hover:bg-[#eff6ff] transition flex items-center justify-between cursor-pointer group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                      <ProductThumb src={prod.imageUrl} alt={prod.name} />
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[#0070f4] group-hover:underline">
                            {prod.code}
                          </span>
                          <span className="text-[11px] font-medium text-[#15171a]">
                            {prod.name}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded-[4px] bg-[#f7f8f9] text-[#677484]">
                            {prod.uom || 'Cái'}
                          </span>
                          {selectedSupplierProducts?.has(prod.productId) && (
                            <span
                              className="text-[10px] px-1.5 py-0.2 rounded-[4px] bg-[#e6f8ec] text-[#16a34a] font-semibold whitespace-nowrap"
                              title={`${selectedSupplier?.name} đã từng giao hàng này`}
                            >
                              NCC đã giao
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-[#677484]">
                          <span>
                            Giá nhập:{' '}
                            <strong className="text-[#15171a]">
                              {formatVnd(prod.costPrice || prod.standardPrice || 0)} đ
                            </strong>
                          </span>
                        </div>
                      </div>
                      </div>

                      <div className="text-right flex items-center gap-4">
                        <div className="flex flex-col items-end">
                          <span className="text-[10px] text-[#677484]">Tồn kho:</span>
                          <span
                            className={`font-bold ${
                              prod.stockQuantity > 0 ? 'text-[#00b63e]' : 'text-[#fb2c36]'
                            }`}
                          >
                            {prod.stockQuantity.toLocaleString('vi-VN')} {prod.uom || 'Cái'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Tùy chọn hiển thị cột (Ảnh hàng hóa, Tồn kho, Giá vốn, Giá bán) */}
        <div className="shrink-0 -ml-1 mr-auto">
          <PurchaseDisplayOptions columns={columns} onToggle={toggleColumn} />
        </div>

        {/* Right: Branch Selector & User Profile (Giống chuẩn Chuyển hàng) */}
        <div className="flex items-center gap-3 relative shrink-0">
          {/* 1. Bộ chọn Chi Nhánh Kho Làm Việc */}
          <div className="relative">
            <button
              type="button"
              disabled={fromMrp}
              onClick={() => setBranchDropdownOpen(!branchDropdownOpen)}
              className="h-8 px-3 rounded-[8px] border border-slate-300 bg-white hover:bg-[#f7f8f9] hover:border-[#0070f4] text-xs text-[#15171a] flex items-center gap-2 transition cursor-pointer shadow-2xs"
              title={fromMrp ? 'Kho nhận đã chọn tại MRP' : 'Click để chọn chi nhánh kho làm việc'}
            >
              <div className="w-5 h-5 rounded-[4px] bg-[#eff6ff] text-[#0070f4] flex items-center justify-center shrink-0">
                <Warehouse size={12} />
              </div>
              <div className="text-left max-w-[130px] sm:max-w-[160px] truncate">
                <div className="text-[10px] text-[#677484] font-bold uppercase tracking-wider leading-none">
                  {fromMrp ? 'KHO NHẬN TỪ MRP' : 'KHO LÀM VIỆC'}
                </div>
                <div className="font-bold text-[#15171a] truncate leading-tight">
                  {activeWarehouse?.name || 'Chưa chọn kho'}
                </div>
              </div>
              <ChevronDown
                size={13}
                className={`text-[#677484] transition-transform duration-200 ${
                  branchDropdownOpen ? 'rotate-180 text-[#0070f4]' : ''
                }`}
              />
            </button>

            {!fromMrp && branchDropdownOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setBranchDropdownOpen(false)} />
                <div className="absolute right-0 top-10 w-64 bg-white text-[#15171a] rounded-[8px] shadow-[rgba(169,180,203,0.32)_0px_8px_20px_0px] border border-slate-200 p-2 z-50 animate-in fade-in zoom-in-95">
                  <div className="px-2 py-1 text-[10px] font-bold text-[#677484] uppercase tracking-wider border-b border-slate-100 mb-1">
                    Chi nhánh kho làm việc
                  </div>
                  {allWarehouses.map((fac) => {
                    const isSelected = activeWarehouse?.warehouseId === fac.warehouseId;
                    return (
                      <button
                        key={fac.warehouseId}
                        type="button"
                        onClick={() => {
                          setActiveWarehouse(fac);
                          setBranchDropdownOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-[6px] flex items-center justify-between text-xs transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#eff6ff] text-[#0070f4] font-bold'
                            : 'hover:bg-[#f7f8f9] text-[#15171a]'
                        }`}
                      >
                        <span>{fac.name}</span>
                        {isSelected && <Check size={14} className="text-[#0070f4]" />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* 2. User Profile (Avatar + Tên + Badge + Trạng thái) */}
          <div className="flex items-center gap-2.5 p-1 rounded-[8px]">
            <div className="relative">
              {currentUser.avatar ? (
                <img
                  src={currentUser.avatar}
                  alt={currentUser.name}
                  className="w-9 h-9 rounded-full object-cover ring-2 ring-white shadow-xs"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-[#0070f4] text-white flex items-center justify-center font-bold text-xs ring-2 ring-white shadow-xs">
                  <span>{currentUser.initials}</span>
                </div>
              )}
            </div>
            <div className="text-left">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-[#15171a]">{currentUser.name}</span>
                <span className="px-1.5 py-0.2 rounded-[4px] bg-[#eff6ff] text-[#1050cf] font-mono text-[10px] font-bold">
                  {currentUser.code}
                </span>
                <ChevronDown size={13} className="text-[#677484]" />
              </div>
              <div className="flex items-center gap-1 text-[11px] text-[#677484] font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-[#00b63e]"></span>
                <span>{currentUser.title}</span>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ─── 2. Main Content Split View (Left Table + Right Sidebar) ─── */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* LEFT COLUMN: Products Table or Empty Excel State */}
        <div className="flex-1 flex flex-col bg-white/65 overflow-hidden">
          {/* Nhập theo phiếu đặt: nói rõ phần nào bị khoá và muốn đổi thì làm ở đâu */}
          {isPoLocked && (
            <div className="shrink-0 mx-3 mt-2 px-3 py-2 rounded-[8px] border border-[#bfdbfe] bg-[#eff6ff] text-[12px] text-[#1e3a8a] flex items-start gap-2">
              <Info size={15} className="shrink-0 mt-0.5 text-[#0071BA]" />
              <span className="flex-1">
                Nhập hàng theo phiếu đặt <b>{lockedPoCode}</b>: hàng hóa, đơn giá và giảm giá lấy theo phiếu đặt. Mặt hàng lần
                này chưa giao thì để <b>SL giao = 0</b>.{' '}
                {poEditable ? (
                  <>Cần thêm hàng, đổi giá hoặc nhận nhiều hơn: bấm <b>Sửa phiếu đặt</b>, lưu lại rồi nhập hàng.</>
                ) : (
                  <>Phiếu đặt đã có phiếu nhập nên không sửa được; cần thêm hàng thì <b>Kết thúc</b> phiếu đặt và lập phiếu đặt mới.</>
                )}
              </span>
              {poEditable && (
                <button
                  type="button"
                  onClick={() => setIsEditingPo(true)}
                  className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-[6px] border border-[#0071BA] bg-white text-[#0071BA] font-semibold hover:bg-[#e8f2ff] cursor-pointer"
                >
                  <Pencil size={13} /> Sửa phiếu đặt
                </button>
              )}
            </div>
          )}
          {/* Đang sửa phiếu đặt ngay trong màn Nhập hàng: phải lưu (xác nhận) rồi mới nhập hàng */}
          {isFromPo && isEditingPo && (
            <div className="shrink-0 mx-3 mt-2 px-3 py-2 rounded-[8px] border border-amber-300 bg-amber-50 text-[12px] text-amber-900 flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
              <span className="flex-1">
                Đang sửa phiếu đặt <b>{lockedPoCode}</b>: đổi nhà cung cấp, thêm / xóa hàng, sửa <b>SL đặt</b>, đơn giá, giảm giá. Bấm{' '}
                <b>Lưu phiếu đặt</b> để lưu và xác nhận; sau đó mới Hoàn thành phiếu nhập được.
              </span>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCancelPoEdits}
                className="shrink-0 h-7 px-2.5 rounded-[6px] border border-slate-300 bg-white text-[#15171a] font-semibold hover:bg-[#f7f8f9] cursor-pointer disabled:opacity-50"
              >
                Hủy sửa
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleSavePoEdits}
                className="shrink-0 h-7 px-2.5 rounded-[6px] bg-[#0071BA] text-white font-semibold hover:bg-[#005a94] cursor-pointer disabled:opacity-50"
              >
                Lưu phiếu đặt
              </button>
            </div>
          )}
          {/* Bảng hàng hóa: cột Ảnh / Tồn kho / Giá vốn / Giá bán bật-tắt bằng nút con mắt */}
          <div className="flex-1 overflow-auto">
            <div style={{ minWidth: tableMinWidth }}>
              {/* Table Header Row */}
              <div
                className="h-10 bg-[#e8f2ff] border-b border-slate-200 grid items-center px-3 font-semibold text-[#15171a] text-[13px] sticky top-0 z-10"
                style={{ gridTemplateColumns: gridTemplate }}
              >
                <div />
                <div className="text-center">STT</div>
                {columns.image && <div />}
                <div className="pl-2">Mã hàng</div>
                <div className="pl-2">Tên hàng</div>
                <div className="pl-2">ĐVT</div>
                {columns.stock && <div className="text-right pr-2">Tồn kho</div>}
                {columns.costPrice && <div className="text-right pr-2">Giá vốn</div>}
                {columns.salePrice && <div className="text-right pr-2">Giá bán</div>}
                {isFromPo && (
                  <div
                    className="text-right pr-2"
                    title={
                      isEditingPo
                        ? 'Số lượng đặt trên phiếu đặt (đang sửa)'
                        : 'SL đặt − SL đã nhập kho ở các lần nhập trước. SL giao không được vượt số này'
                    }
                  >
                    {isEditingPo ? 'SL đặt' : 'Còn phải nhập'}
                  </div>
                )}
                <div
                  className="text-right pr-2"
                  title={isOrder ? 'Số lượng đặt mua của nhà cung cấp' : 'Số lượng nhà cung cấp giao tới, gồm cả hàng lỗi'}
                >
                  {isOrder ? 'SL đặt' : 'SL giao'}
                </div>
                {!isOrder && (
                  <>
                    <div className="text-right pr-2" title="Hàng lỗi trả lại NCC: không vào tồn kho, không tính tiền">
                      SL lỗi
                    </div>
                    <div className="text-right pr-2" title="SL nhập kho = SL giao − SL lỗi: cộng vào tồn kho và tính tiền trả NCC">
                      SL nhập kho
                    </div>
                  </>
                )}
                <div className="text-right pr-2">Đơn giá</div>
                <div className="text-right pr-2">Giảm giá</div>
                {/* Ghim mép phải (-mr-3 pr-5 phủ cả lề phải của hàng) để luôn thấy Thành tiền khi bảng phải cuộn ngang */}
                <div className="sticky right-0 z-[1] -mr-3 h-full flex items-center justify-end pr-5 bg-[#e8f2ff]">Thành tiền</div>
              </div>

              {items.length === 0 ? (
                /* EMPTY STATE: thêm hàng từ file excel */
                <div className="py-24 flex flex-col items-center justify-center p-8 text-center select-none">
                  <p className="text-sm font-semibold text-[#15171a] mb-2">Thêm sản phẩm từ file excel</p>
                  <p className="text-xs text-[#677484] mb-6">
                    (Tải về file mẫu:{' '}
                    <button
                      type="button"
                      onClick={handleDownloadTemplate}
                      className="text-[#0070f4] hover:text-[#005ac3] hover:underline cursor-pointer font-medium"
                    >
                      Excel file
                    </button>
                    )
                  </p>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white font-semibold text-xs shadow-xs transition cursor-pointer"
                  >
                    <FileSpreadsheet size={16} />
                    <span>Chọn file dữ liệu</span>
                  </button>
                </div>
              ) : (
                /* PRODUCT ROWS */
                <div>
                  {items.map((row, index) => {
                    const priceAboveSale = row.unitPrice > row.salePrice;
                    const zeroPrice = row.quantity > 0 && row.unitPrice === 0;
                    const lineTotalText = formatVnd(row.lineTotal);
                    return (
                      <div
                        key={row.productId}
                        id={`purchase-row-${row.productId}`}
                        onChangeCapture={() => { if (lineError?.id === row.productId) setLineError(null); }}
                        className="group grid items-start px-3 py-2.5 text-[13px] transition hover:bg-[#f7f8f9] border-b border-slate-100"
                        style={{ gridTemplateColumns: gridTemplate }}
                      >
                        {/* Xóa dòng (nhập theo phiếu đặt: không xoá, mặt hàng chưa giao thì để SL giao = 0) */}
                        <div className="pt-1">
                          {!isPoLocked && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(row.productId)}
                              className="p-1 rounded-[4px] text-[#15171a] hover:text-[#fb2c36] hover:bg-[#fef2f2] transition cursor-pointer"
                              title="Xóa hàng hóa khỏi phiếu"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>

                        {/* STT */}
                        <div className="text-center text-[#15171a] pt-1.5">{index + 1}</div>

                        {/* Ảnh hàng hóa */}
                        {columns.image && (
                          <div className="pt-0.5">
                            {row.imageUrl ? (
                              <img
                                src={row.imageUrl}
                                alt={row.productName}
                                className="w-8 h-8 rounded-[4px] object-cover border border-slate-200"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-[4px] bg-[#e8f2ff] text-[#0070f4] flex items-center justify-center">
                                <ImageIcon size={16} />
                              </div>
                            )}
                          </div>
                        )}

                        {/* Mã hàng */}
                        <div className="pl-2 pt-1.5 text-[#0070f4] truncate" title={row.productCode}>
                          {row.productCode}
                        </div>

                        {/* Tên hàng + thông tin + ghi chú dòng */}
                        <div className="pl-2 pr-2 min-w-0">
                          <div className="flex items-center gap-1.5 pt-1.5">
                            <span className="text-[#15171a] truncate" title={row.productName}>
                              {row.productName}
                            </span>
                            <span
                              className="text-[#677484] shrink-0 cursor-help"
                              title={`Mã: ${row.productCode}${row.categoryName ? `\nNhóm hàng: ${row.categoryName}` : ''}\nTồn kho: ${row.currentStock.toLocaleString('vi-VN')} ${row.unitName}\nGiá vốn: ${formatVnd(row.costPrice)}\nGiá bán: ${formatVnd(row.salePrice)}`}
                            >
                              <Info size={15} />
                            </span>
                          </div>
                        </div>

                        {/* ĐVT */}
                        <div className="pl-2 pt-1.5 text-[#0070f4] min-w-0">
                          <UnitSelect
                            units={row.units}
                            value={row.unitName}
                            onChange={(u) =>
                              setItems((prev) => prev.map((it) => (it.productId === row.productId ? changeRowUnit(it, u) : it)))
                            }
                            className="text-[#0070f4]"
                          />
                        </div>

                        {/* Tồn kho */}
                        {columns.stock && (
                          <div className={`${numCellCls} text-[#15171a]`} title={row.currentStock.toLocaleString('vi-VN')}>
                            {row.currentStock.toLocaleString('vi-VN')}
                          </div>
                        )}

                        {/* Giá vốn */}
                        {columns.costPrice && (
                          <div className={`${numCellCls} text-[#15171a]`} title={formatMoneyFull(row.costPrice)}>
                            {formatCost(row.costPrice)}
                          </div>
                        )}

                        {/* Giá bán */}
                        {columns.salePrice && (
                          <div className={`${numCellCls} text-[#15171a]`} title={formatMoneyFull(row.salePrice)}>
                            {formatVnd(row.salePrice)}
                          </div>
                        )}

                        {/* Còn phải nhập (nhập theo phiếu đặt) */}
                        {isFromPo &&
                          (isEditingPo ? (
                            // Đang sửa phiếu đặt: sửa SL đặt (chưa có phiếu nhập nào nên SL đặt = còn phải nhập)
                            <div className="px-1">
                              <DecimalInput positive
                                value={row.remainingQty ?? 0}
                                onChange={(v) => handleUpdateOrderedInPo(row.productId, v ?? 0)}
                                title="SL đặt trên phiếu đặt"
                                className="h-8 px-2.5 text-right rounded-lg border border-slate-300 focus:border-[#0070f4] focus:outline-none text-[13px] bg-white w-full !border-amber-400"
                              />
                            </div>
                          ) : (
                            <div
                              className={`${numCellCls} text-[#677484]`}
                              title={row.remainingQty !== undefined ? formatQty(row.remainingQty) : undefined}
                            >
                              {row.remainingQty !== undefined ? formatQty(row.remainingQty) : '—'}
                            </div>
                          ))}

                        {/* SL đặt (phiếu đặt) / SL giao = SL nhập kho + SL lỗi (phiếu nhập) */}
                        <div className="px-1">
                          {isOrder ? (
                            <DecimalInput positive
                              value={row.quantity}
                              onChange={(v) => handleUpdateQuantity(row.productId, v ?? 0)}
                              className="h-8 px-2.5 text-right rounded-lg border border-slate-300 focus:border-[#0070f4] focus:outline-none text-[13px] bg-white w-full"
                            />
                          ) : (
                            <DecimalInput positive={!isFromPo}
                              value={deliveredOf(row)}
                              onChange={(v) => handleUpdateDelivered(row.productId, v ?? 0)}
                              title="Số lượng nhà cung cấp giao tới, gồm cả hàng lỗi"
                              className="h-8 px-2.5 text-right rounded-lg border border-slate-300 focus:border-[#0070f4] focus:outline-none text-[13px] bg-white w-full"
                            />
                          )}
                        </div>

                        {lineError?.id === row.productId && (
                          <p role="alert" className="col-span-full order-last text-xs text-red-600 mt-1">{lineError.text}</p>
                        )}
                        {/* SL lỗi + SL nhập kho (chỉ phiếu nhập) */}
                        {!isOrder && (
                          <>
                            <div className="px-1">
                              <DecimalInput
                                value={row.defectQuantity ?? 0}
                                onChange={(v) => handleUpdateDefect(row.productId, v ?? 0)}
                                title="Hàng lỗi trả lại NCC: không vào tồn kho, không tính tiền. Không lớn hơn SL giao"
                                className={`h-8 px-2.5 text-right rounded-lg border border-slate-300 focus:border-[#0070f4] focus:outline-none text-[13px] bg-white w-full ${(row.defectQuantity ?? 0) > 0 ? "!border-[#fb2c36] text-[#fb2c36] font-semibold" : ""}`}
                              />
                            </div>
                            <div
                              className={`${numCellCls} font-semibold text-[#15171a]`}
                              title="SL nhập kho = SL giao − SL lỗi: cộng vào tồn kho và tính tiền trả NCC"
                            >
                              {formatQty(row.quantity)}
                            </div>
                          </>
                        )}

                        {/* Đơn giá: đỏ khi cao hơn giá bán; nhập theo phiếu đặt thì chỉ xem (giá theo phiếu đặt) */}
                        <div className="px-1">
                          {isPoLocked ? (
                            <div
                              className={`h-8 px-2.5 flex items-center justify-end rounded-[8px] border border-slate-200 bg-[#f7f8f9] tabular-nums ${priceAboveSale ? 'text-[#fb2c36] font-semibold' : 'text-[#15171a]'}`}
                              title={`Đơn giá theo phiếu đặt ${lockedPoCode}. Muốn đổi giá, vui lòng sửa phiếu đặt trước.`}
                            >
                              {formatVnd(row.unitPrice)}
                            </div>
                          ) : (
                            <NumberInput
                              value={row.unitPrice}
                              max={MAX_UNIT_PRICE}
                              blockOnExceed
                              maxDigits={MAX_UNIT_PRICE_DIGITS}
                              onChange={(v) => handleUpdatePrice(row.productId, v)}
                              title={
                                priceAboveSale
                                  ? `Đơn giá nhập cao hơn giá bán (${row.salePrice.toLocaleString('vi-VN')})`
                                  : undefined
                              }
                              className={`w-full ${priceAboveSale ? 'text-[#fb2c36] font-semibold' : 'text-[#15171a]'}`}
                            />
                          )}
                            {zeroPrice && <p className="text-amber-700 text-xs mt-1">Đơn giá 0 đ</p>}
                        </div>

                        {/* Giảm giá: bấm mở popover [VND | %]; nhập theo phiếu đặt thì chỉ xem */}
                        <div data-line-discount className="px-1">
                          {isPoLocked ? (
                            <div
                              className="h-8 px-2.5 flex items-center justify-end rounded-[8px] border border-slate-200 bg-[#f7f8f9] text-[#15171a] tabular-nums"
                              title={`Giảm giá theo phiếu đặt ${lockedPoCode}`}
                            >
                              {row.discountType === 'PERCENT' && row.discountValue > 0
                                ? `${row.discountValue.toLocaleString('vi-VN')}%`
                                : formatVnd(discountPerUnit(row))}
                            </div>
                          ) : (
                            <DiscountInput
                              validateRange
                              value={row.discountValue}
                              type={row.discountType}
                              base={row.unitPrice}
                              percentHint="/ đơn vị"
                              onChange={(value, type) => handleUpdateDiscount(row.productId, value, type)}
                            />
                          )}
                        </div>

                        {/* Thành tiền */}
                        {/* min-w-0 + overflow-hidden: số dài không tràn ra ngoài ô; quá 15 ký tự thì thu nhỏ chữ, rê chuột xem đủ */}
                        <div className="sticky right-0 z-[1] -mr-3 pl-1 pr-4 min-w-0 bg-white group-hover:bg-[#f7f8f9] transition">
                          <div
                            title={formatMoneyFull(row.lineTotal)}
                            className={`h-8 px-2 flex items-center justify-end rounded-[8px] border border-slate-300 bg-white text-[#15171a] overflow-hidden whitespace-nowrap tabular-nums ${
                              lineTotalText.length > 20 ? 'text-[11px]' : ''
                            }`}
                          >
                            {lineTotalText}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Table Footer Summary (when rows exist) */}
          {items.length > 0 && (
            <div className="min-h-10 bg-[#f7f8f9] border-t border-slate-200 px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-[#677484] shrink-0">
              <div className="flex items-center gap-4">
                <span>
                  Số mặt hàng: <strong className="text-[#15171a]">{items.length}</strong>
                </span>
                <span>
                  {isOrder ? 'Tổng SL đặt' : 'Tổng SL nhập kho'}:{' '}
                  <strong className="text-[#0070f4] text-sm font-bold">
                    {totalQuantity.toLocaleString('vi-VN')}
                  </strong>
                </span>
                {!isOrder && totalDefect > 0 && (
                  <span>
                    Tổng SL lỗi: <strong className="text-[#fb2c36]">{formatQty(totalDefect)}</strong>
                  </span>
                )}
              </div>
              <div className="text-right">
                <span className="text-xs text-[#677484] mr-2">Tổng tiền hàng:</span>
                <span className="text-sm font-bold text-[#15171a] font-mono">
                  {totalGoods.toLocaleString('vi-VN')} đ
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Divider with Collapse Toggle Arrow Button */}
        <div className="relative z-10 w-0 flex items-center justify-center">
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className="absolute -left-3.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white border border-slate-300 shadow-xs flex items-center justify-center text-[#0070f4] hover:bg-[#eff6ff] transition cursor-pointer"
            title={isSidebarCollapsed ? 'Mở rộng khung thông tin' : 'Thu gọn khung thông tin'}
          >
            {isSidebarCollapsed ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </button>
        </div>

        {/* ─── 3. RIGHT SIDEBAR: Purchase Header & Actions ─── */}
        {!isSidebarCollapsed && (
          <aside className="w-[380px] bg-white/80 backdrop-blur-[2px] border-l border-slate-200 flex flex-col shrink-0 text-[13px] text-[#15171a]">
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Người nhập + Thời gian nhập */}
              <div className="flex items-center justify-between gap-3">
                <div className="h-8 px-2.5 rounded-[8px] border border-slate-300 flex items-center gap-2 min-w-0 flex-1">
                  <CircleUserRound size={16} className="text-[#15171a] shrink-0" />
                  <span className="truncate">{userDisplay}</span>
                </div>
                <BusinessTimeInput id="purchase-actual-date" label={isOrder ? 'Thời gian đặt hàng' : 'Thời gian nhập hàng'} earliest={isOrder ? undefined : (linkedPo?.orderDate ?? receiptOrderDate)}
                  value={purchaseDateTime}
                  onChange={(e) => setPurchaseDateTime(e.target.value)}
                  className="h-8 px-2 rounded-[8px] border border-slate-300 text-[12px] text-[#677484] bg-white hover:border-[#0070f4] focus:border-[#0070f4] focus:outline-none cursor-pointer transition"
                  title={isOrder ? 'Thời gian đặt hàng' : 'Thời gian nhập hàng'}
                />
              </div>

              {/* Ngày giao dự kiến (chỉ phiếu đặt): MRP dùng để tính hàng đang đặt sẽ về ngày nào */}
              {isOrder && (
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="po-expected-date" className="text-[#677484]" title="Không có ngày giao thì MRP chỉ hiển thị, không tính hàng đặt này vào nguồn">
                    Ngày giao dự kiến
                  </label>
                  <input
                    id="po-expected-date"
                    type="date"
                    value={expectedDate}
                    min={purchaseDateTime ? purchaseDateTime.slice(0, 10) : undefined}
                    aria-invalid={!!expectedDate && expectedDate < purchaseDateTime.slice(0, 10)}
                    onChange={(e) => setExpectedDate(e.target.value)}
                    className="h-8 px-2 rounded-[8px] border border-slate-300 text-[12px] text-[#15171a] bg-white hover:border-[#0070f4] focus:border-[#0070f4] focus:outline-none cursor-pointer transition"
                  />
                  {expectedDate && expectedDate < purchaseDateTime.slice(0, 10) && (
                    <p role="alert" className="text-xs text-red-600">Ngày giao không được trước ngày đặt.</p>
                  )}
                </div>
              )}

              {/* Tìm nhà cung cấp (+ thêm nhanh) */}
              <div className="relative" ref={supplierRef}>
                {missingSupplier && !selectedSupplier && <p role="alert" className="text-xs text-red-600 mb-1">Vui lòng chọn nhà cung cấp.</p>}
                {selectedSupplier ? (
                  <div className="h-8 px-2.5 rounded-[8px] border border-[#0070f4] bg-[#eff6ff] flex items-center justify-between gap-2">
                    <span className="truncate text-[#0070f4] font-semibold">
                      {selectedSupplier.name}
                      <span className="ml-1.5 font-normal text-[#677484]">{selectedSupplier.code}</span>
                    </span>
                    {(!linkedPo || isEditingPo) && !isPoLocked && !isCompletedEdit && poDeposit === 0 && (
                      <button
                        type="button"
                        onClick={() => { setMissingSupplier(false); setSelectedSupplier(null); }}
                        className="text-[#677484] hover:text-[#fb2c36] cursor-pointer shrink-0"
                        title="Bỏ chọn nhà cung cấp"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="h-8 px-2.5 rounded-[8px] border border-slate-300 focus-within:border-[#0070f4] flex items-center gap-2 bg-white">
                    <input
                      type="text"
                      aria-invalid={missingSupplier && !selectedSupplier}
                      value={supplierSearchKeyword}
                      onChange={(e) => {
                        setSupplierSearchKeyword(e.target.value);
                        setShowSupplierDropdown(true);
                      }}
                      onFocus={() => setShowSupplierDropdown(true)}
                      placeholder="Tìm nhà cung cấp"
                      className="flex-1 min-w-0 bg-transparent outline-none placeholder-[#677484]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowQuickAddSupplier(true)}
                      className="text-[#15171a] hover:text-[#0070f4] cursor-pointer shrink-0"
                      title="Thêm nhà cung cấp mới"
                    >
                      <Plus size={16} />
                    </button>
                  </div>
                )}

                {/* NCC đang chọn chưa từng giao một số hàng trong phiếu → nhắc kiểm tra (không chặn: có thể là NCC / hàng mới) */}
                {selectedSupplier && (!linkedPo || isEditingPo) && notSuppliedBySelected.length > 0 && supplierProducts.size > 0 && (
                  <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-700 leading-snug">
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    <span>
                      {supplierProducts.has(Number(selectedSupplier.id))
                        ? `${selectedSupplier.name} chưa từng giao ${notSuppliedBySelected.length}/${distinctItemCount} mặt hàng: ${notSuppliedBySelected
                            .slice(0, 3)
                            .map((it) => it.productCode)
                            .join(', ')}${notSuppliedBySelected.length > 3 ? '...' : ''}. Kiểm tra lại nhà cung cấp.`
                        : `${selectedSupplier.name} chưa có lịch sử nhập hàng. Kiểm tra lại nhà cung cấp nếu không phải NCC mới.`}
                    </span>
                  </div>
                )}

                {showSupplierDropdown && !selectedSupplier && (
                  <SupplierPickerDropdown
                    suppliers={suppliers}
                    keyword={supplierSearchKeyword}
                    items={items}
                    onSelect={(s) => {
                            setMissingSupplier(false);
                      setSelectedSupplier(s);
                      setSupplierSearchKeyword('');
                      setShowSupplierDropdown(false);
                    }}
                  />
                )}
              </div>

              {/* Mã phiếu nhập */}
              <div className="flex items-center justify-between gap-3">
                <span>{isOrder ? 'Mã đặt hàng nhập' : 'Mã phiếu nhập'}</span>
                <DocumentCodeInput
                  prefix={isOrder ? 'PDN' : 'PN'}
                  value={purchaseCode}
                  onChange={setPurchaseCode}
                  readOnly={Boolean(editPurchaseId)}
                  inputRef={codeInputRef}
                />
              </div>

              {/* Kho nhận hàng (giữ từ form cũ) */}
              <div className="flex items-center justify-between gap-3">
                <span>Kho nhận hàng</span>
                <span className="text-right truncate">{fixedWarehouse?.name || activeWarehouse?.name || 'Chưa chọn kho'}</span>
              </div>

              {/* Mã đặt hàng nhập */}
              {!isOrder && (
                <div className="flex items-center justify-between gap-3">
                  <span>Mã đặt hàng nhập</span>
                  <span className="text-right text-[#677484]">{externalPoNumber}</span>
                </div>
              )}

              {/* Trạng thái */}
              <div className="flex items-center justify-between gap-3">
                <span>Trạng thái</span>
                <span>
                  {isOrder
                    ? PO_STATUS[orderOriginalStatus ?? 'DRAFT'].label
                    : status === 'COMPLETED'
                    ? 'Đã nhập hàng'
                    : 'Phiếu tạm'}
                </span>
              </div>

              {/* Tổng tiền hàng */}
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-1.5">
                  Tổng tiền hàng
                  <span
                    className="min-w-[18px] h-[18px] px-1 rounded-full border border-[#677484] text-[11px] leading-none flex items-center justify-center text-[#677484]"
                    title={`${items.length} mặt hàng, tổng số lượng ${totalQuantity.toLocaleString('vi-VN')}`}
                  >
                    {items.length}
                  </span>
                </span>
                <span>{Math.round(totalGoods).toLocaleString('vi-VN')}</span>
              </div>

              {/* Giảm giá */}
              <div data-order-discount className="flex items-center justify-between gap-3">
                <span>Giảm giá</span>
                {isPoLocked ? (
                  // Nhập theo phiếu đặt: giảm giá phiếu lấy theo phiếu đặt (chỉ áp vào lần nhập đầu tiên)
                  <span className="w-44 text-right" title={`Giảm giá theo phiếu đặt ${lockedPoCode}`}>
                    {Math.round(orderDiscount).toLocaleString('vi-VN')}
                  </span>
                ) : (
                  <DiscountInput
                    validateRange
                    value={orderDiscountValue}
                    type={orderDiscountType}
                    base={totalGoods}
                    percentHint="tổng tiền hàng"
                    className="w-44"
                    popoverClassName="w-[300px]"
                    onChange={(value, type) => {
                      setOrderDiscountValue(value);
                      setOrderDiscountType(type);
                    }}
                  />
                )}
              </div>
              {!isPoLocked && invalidDiscount(totalGoods, orderDiscountValue, orderDiscountType) &&
                <p role="alert" className="text-xs text-red-600">Giảm giá không được vượt tổng tiền hàng.</p>}

              {/* Cần trả nhà cung cấp */}
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold">{isOrder ? 'Tổng cộng' : 'Cần trả nhà cung cấp'}</span>
                <span className="font-bold text-[#0070f4]">{Math.round(finalPayable).toLocaleString('vi-VN')}</span>
              </div>

              {/* Đã trả trước NCC theo phiếu đặt */}
              {(isOrder || isEditingPo) && poDeposit > 0 && (
                <div className="flex items-center justify-between gap-3" title="Tiền đã trả trước cho NCC theo phiếu đặt này">
                  <span>Đã trả trước NCC</span>
                  <span className="text-[#16a34a]">{Math.round(poDeposit).toLocaleString('vi-VN')}</span>
                </div>
              )}
              {depositApplied > 0 && (
                <div
                  className="flex items-center justify-between gap-3"
                  title={`Tiền đã trả trước NCC theo phiếu đặt ${lockedPoCode ?? ''} — tự trừ vào phiếu nhập này`}
                >
                  <span>Đã trả trước NCC (phiếu đặt)</span>
                  <span className="text-[#16a34a]">{Math.round(depositApplied).toLocaleString('vi-VN')}</span>
                </div>
              )}

              {/* Tiền trả nhà cung cấp + hình thức thanh toán */}
              {/* Hai hàng: [nhãn | ô tiền] rồi [Tiền mặt | Chuyển khoản] — để chung một hàng thì nút bị ô nhập đè khi khung hẹp */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="shrink-0 leading-tight">
                    {isOrder || isEditingPo
                      ? poDeposit > 0
                        ? 'Trả thêm NCC'
                        : 'Trả trước NCC'
                      : depositApplied > 0
                      ? 'Trả thêm NCC'
                      : 'Tiền trả nhà cung cấp'}
                    {/* Đang sửa phiếu đặt trong màn nhập hàng: số tiền này ghi vào phiếu đặt khi bấm Lưu phiếu đặt */}
                    {isEditingPo && <span className="block text-[11px] text-[#677484]">ghi vào phiếu đặt</span>}
                  </span>
                  {isCompletedEdit ? (
                    // Phiếu đã nhập: tiền đã trả không sửa tại đây (thanh toán thêm qua phiếu chi ở NCC)
                    <span className="w-44 text-right" title="Thanh toán thêm tại Nhà cung cấp → Thanh toán">
                      {Math.round(paidAmount).toLocaleString('vi-VN')}
                    </span>
                  ) : (
                    <NumberInput
                      inputRef={paidInputRef}
                      value={paidAmount}
                      max={MAX_PAYMENT_AMOUNT}
                      blockOnExceed
                      maxDigits={MAX_PAYMENT_AMOUNT_DIGITS}
                      errorMessage={`Tiền trả nhà cung cấp không được vượt quá ${MAX_PAYMENT_AMOUNT.toLocaleString('vi-VN')} đ.`}
                      onChange={setPaidAmount}
                      className="w-44"
                    />
                  )}
                </div>
                {isCompletedEdit && receiptDeposit > 0 && (
                  <div className="flex items-center justify-between gap-3 text-[12px] text-[#677484]">
                    <span className="pl-3">trong đó trả trước theo phiếu đặt</span>
                    <span>{Math.round(receiptDeposit).toLocaleString('vi-VN')}</span>
                  </div>
                )}
                <div className="flex justify-end">
                  <div className="inline-flex rounded-[6px] border border-slate-300 overflow-hidden text-[12px]">
                    {([
                      ['CASH', 'Tiền mặt'],
                      ['BANK_TRANSFER', 'Chuyển khoản'],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        disabled={isCompletedEdit}
                        onClick={() => setPaymentMethod(key)}
                        className={`px-2.5 h-6 whitespace-nowrap transition cursor-pointer disabled:cursor-not-allowed ${
                          paymentMethod === key
                            ? 'bg-[#0070f4] text-white'
                            : 'bg-white text-[#15171a] hover:bg-[#eff6ff] disabled:hover:bg-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Phiếu đặt: còn cần trả NCC; phiếu nhập: tính vào công nợ (âm = còn nợ nhà cung cấp) */}
              {excessPayment > 0 ? (
                <div role="status" className="flex justify-between gap-3 text-blue-700 font-semibold">
                  <label className="flex items-center gap-1.5"><input type="radio" checked readOnly /> Tiền thừa tính vào công nợ NCC</label>
                  <span>{formatVnd(excessPayment)} đ</span>
                </div>
              ) : isOrder || isEditingPo ? (
                <div className="flex items-center justify-between gap-3">
                  <span>Còn cần trả NCC</span>
                  <span>{Math.round(orderRemaining).toLocaleString('vi-VN')}</span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <span>Tính vào công nợ</span>
                  <span>{debtAmount > 0 ? `-${Math.round(debtAmount).toLocaleString('vi-VN')}` : '0'}</span>
                </div>
              )}

              {/* Ghi chú */}
              <div>
                <LimitedText as="textarea"
                  ref={notesRef}
                  value={notes}
                  maxLength={MAX_NOTES_LENGTH}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ghi chú"
                  rows={3}
                  className={`w-full p-2.5 rounded-[8px] border text-[13px] placeholder-[#677484] focus:outline-none resize-none bg-white ${
                    notes.length >= MAX_NOTES_LENGTH
                      ? 'border-amber-500 focus:border-amber-500'
                      : 'border-slate-300 focus:border-[#0070f4]'
                  }`}
                />
              </div>
            </div>

            {/* Lưu tạm / Hoàn thành */}
            {isOrder ? (
              orderOriginalStatus === 'ORDERED' ? (
                <div className="p-4">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void executeSaveOrder('ORDERED')}
                    className="w-full h-11 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white font-semibold text-[14px] transition cursor-pointer disabled:opacity-50"
                  >
                    Lưu
                  </button>
                </div>
              ) : (
                <div className="p-4 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void executeSaveOrder('DRAFT')}
                    className="h-11 rounded-[8px] border border-[#0070f4] bg-white hover:bg-[#eff6ff] text-[#0070f4] font-semibold text-[14px] transition cursor-pointer disabled:opacity-50"
                  >
                    Lưu tạm
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void executeSaveOrder('ORDERED')}
                    className="h-11 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white font-semibold text-[14px] transition cursor-pointer disabled:opacity-50"
                  >
                    Đặt hàng
                  </button>
                </div>
              )
            ) : isCompletedEdit ? (
              <div className="p-4">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSaveCompleted}
                  className="w-full h-11 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white font-semibold text-[14px] transition cursor-pointer disabled:opacity-50"
                >
                  Lưu
                </button>
              </div>
            ) : (
            // Xử lý phiếu đặt (nhập hàng theo phiếu đặt, ?po=): chỉ có Hoàn thành — bỏ Lưu tạm (thừa: phiếu đặt đã là bản lưu,
            // muốn đổi thì Sửa phiếu đặt). Nhập hàng tự do / sửa phiếu tạm vẫn có Lưu tạm.
            <div className={`p-4 grid gap-3 ${linkedPo ? 'grid-cols-1' : 'grid-cols-2'}`}>
              {!linkedPo && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSaveDraft}
                  className="h-11 rounded-[8px] border border-[#0070f4] bg-white hover:bg-[#eff6ff] text-[#0070f4] font-semibold text-[14px] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Lưu tạm
                </button>
              )}
              <button
                type="button"
                disabled={isSubmitting || isEditingPo}
                title={isEditingPo ? 'Lưu phiếu đặt trước khi nhập hàng' : undefined}
                onClick={handleComplete}
                className="h-11 rounded-[8px] bg-[#0070f4] hover:bg-[#005ac3] text-white font-semibold text-[14px] transition cursor-pointer disabled:opacity-50"
              >
                Hoàn thành
              </button>
            </div>
            )}
          </aside>
        )}
      </div>

      {/* ─── 4. Quick Add Supplier Modal ─── */}
      <QuickAddSupplierModal
        open={showQuickAddSupplier}
        onClose={() => setShowQuickAddSupplier(false)}
        onSuccess={(created) => {
          setSuppliers((prev) => [created, ...prev]);
          setSelectedSupplier(created);
        }}
      />

    </div>
  );
}
