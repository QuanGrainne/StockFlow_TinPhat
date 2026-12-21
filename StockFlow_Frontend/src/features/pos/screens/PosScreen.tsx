// src/features/pos/screens/PosScreen.tsx
// Màn hình Bán hàng tại quầy (POS):
// - Thanh trên màu xanh: tìm hàng hóa (F3), các tab hóa đơn, nút tải lại, người dùng, menu (Hiển thị, Về trang quản lý).
// - Bên trái: danh sách hàng trong hóa đơn (ảnh, mã, tên, ĐVT, SL ± có tồn/đặt, đơn giá có popover giảm giá, thành tiền, ghi chú),
//   ghi chú đơn hàng ở dưới.
// - Bên phải: người bán + thời gian, khách hàng (F4) + bảng giá, tổng tiền hàng, giảm giá, khách cần trả,
//   khách thanh toán, phương thức (Tiền mặt / Chuyển khoản), nút THANH TOÁN (F9).

'use client';

import BusinessTimeInput from '@/components/BusinessTimeInput';
import { actualError, deliveryError, vnIso, vnMinute } from '@/utils/businessTime';
import LimitedText from '@/components/LimitedText';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { message, Tag, Tooltip } from 'antd';
import { FormHeaderUserBar } from '@/components/layout/FormHeaderUserBar';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronDown,
  CircleAlert,
  CircleUserRound,
  Info,
  Menu,
  Minus,
  TriangleAlert,
  Pencil,
  Plus,
  PlusCircle,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  Undo2,
  UserPlus,
  X,
} from 'lucide-react';
import { ProductThumb } from '@/components/ProductThumb';
import { CustomerFormModal } from '@/features/customers';
import { customerService } from '@/features/customers/services/customerService';
import type { CreateCustomerPayload } from '@/features/customers/types';
import { orderSettingsService } from '@/features/settings/services/orderSettingsService';
import { salesBookingService } from '@/features/sales-bookings/services/salesBookingService';
import { printSalesBooking } from '@/features/sales-bookings';
import { printInvoice } from '@/features/orders';
import { orderService } from '@/features/orders/services/orderService';
import { ProductCodeLink } from '@/components/links/EntityLinks';
import type { SaveSalesBookingPayload } from '@/features/sales-bookings/types';
import { permissionService } from '@/features/admin/services/permissionService';
import { getStoredRole } from '@/lib/navigation/currentRole';
import { getActiveWarehouse, getAuthorizedWarehouses, useActiveWarehouse } from '@/lib/warehouse/useActiveWarehouse';
import { tabSession } from '@/lib/auth/tabSession';
import { MAX_UNIT_PRICE, MAX_QUANTITY, MAX_QUANTITY_DIGITS, MAX_UNIT_PRICE_DIGITS, guardUnitPriceKeystroke, indexAfterNDigits, formatMoneyDisplay , formatMoneyFull } from '@/lib/utils/money';
import { posService, type PosSaleRequest } from '../services/posService';
import { ReturnTabView } from '../components/ReturnTabView';
import { PickBookingDialog, PickInvoiceDialog } from '../components/PosPickerDialogs';
import { BookingShortageDialog, type BookingShortageLine } from '../components/BookingShortageDialog';
import { CreditRequestDialog } from '../components/CreditRequestDialog';
import PayosQrDialog from '../components/PayosQrDialog';
import type { PayosPayment } from '../types';
import { MyCreditRequestsDialog } from '../components/MyCreditRequestsDialog';
import { isOverCreditLimitError } from '@/features/credit-requests';
import type { ApiClientError } from '@/lib/api/client';
import { salesReturnService } from '@/features/sales-returns/services/salesReturnService';
import type { PosCustomer, PosPriceBook, PosProduct, PosSaleUnit } from '../types';
import ConfirmActionDialog from '@/components/feedback/ConfirmActionDialog';
import { documentAmountError, MAX_PAYMENT_AMOUNT, MAX_PAYMENT_AMOUNT_DIGITS } from '@/lib/utils/money';
import {
  newPosId as newId,
  nextTabNumber,
  POS_TABS_KEY as TABS_KEY,
  readPosTabs,
  tabPrefix,
  type DiscountMode,
  type PayMethod,
  type PosLine,
  type PosTab,
  type PosTabKind,
} from '../utils/posTabs';

// ─── Kiểu dữ liệu ─────────────────────────────────────────────────────────────
interface DisplayPrefs {
  image: boolean;
  code: boolean;
  stock: boolean;
  note: boolean;
  /** Tự mở hộp thoại in hóa đơn / đơn đặt hàng ngay sau khi thanh toán / lưu đơn */
  autoPrint: boolean;
}

const PREFS_KEY = 'stockflow_pos_display_v1';
const DEFAULT_PREFS: DisplayPrefs = { image: true, code: true, stock: true, note: true, autoPrint: true };
const PAY_METHODS: { value: PayMethod; label: string }[] = [
  { value: 'CASH', label: 'Tiền mặt' },
  { value: 'VIETQR', label: 'Chuyển khoản' },
];

const fmt = (n: number) => formatMoneyDisplay(n || 0);
/** Số lượng (tồn theo đơn vị quy đổi có thể lẻ, VD 79 hộp = 6,583 thùng) */
const fmtQty = (n: number) => (n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const parseNum = (s: string) => Number(s.replace(/[^\d]/g, '')) || 0;

function emptyTab(index: number, priceBookId: number | null, kind: PosTabKind = 'INVOICE'): PosTab {
  return {
    id: newId(),
    kind,
    name: `${tabPrefix(kind)} ${index}`,
    lines: [],
    customer: null,
    priceBookId,
    discountMode: 'VND',
    discountValue: 0,
    paid: null,
    payMethod: 'CASH',
    notes: '',
  };
}

/** Tab Trả nhanh: khách quên hóa đơn — chưa có hàng, chưa có khách */
function quickReturnTab(index: number): PosTab {
  return { ...emptyTab(index, null, 'RETURN'), returnQuick: true, returnFee: 0 };
}

/**
 * Sau khi đổi hàng / số lượng / giảm giá / bảng giá: giữ nguyên số "Khách thanh toán" người dùng đã nhập (kể cả 0 khi đã
 * xóa trắng) — trước đây hóa đơn tự điền lại bằng Khách cần trả mỗi lần đổi số lượng. Chưa nhập gì (null) thì ô vẫn tự
 * theo Khách cần trả như cũ. Khách lẻ vẫn phải trả đủ (kiểm khi thanh toán).
 */
const resetPaid = (t: PosTab): number | null => t.paid;

/** Giảm giá trên 1 đơn vị (không vượt đơn giá). Giá trị âm (VND) = bán cao hơn đơn giá. */
const unitDiscount = (price: number, mode: DiscountMode, value: number) =>
  Math.min(price, mode === 'PERCENT' ? Math.round((price * Math.round(value * 100)) / 10_000) : value);

function discountError(base: number, mode: DiscountMode, value: number, allowMarkup = false) {
  if (!Number.isFinite(value) || Number(value.toFixed(2)) !== value)
    return 'Giảm giá chỉ được có tối đa 2 chữ số thập phân.';
  if (mode === 'PERCENT' && (value < 0 || value > 100)) return 'Giảm giá phải từ 0 đến 100%.';
  if (mode === 'VND' && ((!allowMarkup && value < 0) || value > base))
    return `Giảm giá phải từ 0 đến ${fmt(base)} đ.`;
  return null;
}

/** Ngày giờ API (giờ VN, không múi giờ) → giá trị ô datetime-local */
function toLocalInput(value?: string | null): string | null {
  return value ? vnMinute(value) : null;
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

// ─── Ô nhập tiền có dấu chấm nghìn ────────────────────────────────────────────
// Không tự cắt giá trị khi vượt `max` — giữ giá trị thật người dùng gõ và báo lỗi nhỏ dưới ô
// (để màn cha có thể chặn submit dựa trên giá trị đó), theo đúng quy tắc chống nhập tràn số.
// `blockOnExceed` (dùng cho ô Đơn giá) chặn NGAY ký tự khiến giá trị vượt ngưỡng, không đợi blur/submit.
function MoneyInput({
  value,
  onChange,
  className = '',
  autoFocus,
  max,
  errorMessage,
  blockOnExceed = false,
}: {
  value: number;
  onChange: (v: number) => void;
  className?: string;
  autoFocus?: boolean;
  max?: number;
  errorMessage?: string;
  /** Chặn ký tự ngay lúc gõ nếu khiến giá trị vượt ngưỡng (chỉ dùng cho ô Đơn giá). Mặc định false. */
  blockOnExceed?: boolean;
}) {
  const isOverMax = max !== undefined && Number.isFinite(value) && value > max;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaretDigits = useRef<number | null>(null);
  const maxDigits = max !== undefined ? Math.trunc(max).toString() : MAX_UNIT_PRICE_DIGITS;

  useLayoutEffect(() => {
    if (blockOnExceed && pendingCaretDigits.current !== null && inputRef.current) {
      const formatted = value ? value.toLocaleString('vi-VN') : '0';
      const pos = indexAfterNDigits(formatted, pendingCaretDigits.current);
      inputRef.current.setSelectionRange(pos, pos);
      pendingCaretDigits.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className="flex-1 min-w-0">
      <input
        ref={inputRef}
        inputMode="numeric"
        autoFocus={autoFocus}
        value={value ? value.toLocaleString('vi-VN') : '0'}
        onChange={(e) => {
          if (blockOnExceed) {
            const result = guardUnitPriceKeystroke(e.target, value, maxDigits);
            if (!result) return; // bị chặn, DOM đã tự khôi phục, không gọi onChange
            pendingCaretDigits.current = result.digitsBeforeCaret;
            onChange(result.numericValue);
            return;
          }
          onChange(parseNum(e.target.value));
        }}
        onFocus={(e) => e.target.select()}
        className={`w-full bg-transparent text-right border-b outline-none py-0.5 ${
          isOverMax ? 'border-[#fb2c36] text-[#fb2c36]' : 'border-slate-300 focus:border-[#0070f4]'
        } ${className}`}
      />
      {isOverMax && (
        <div className="text-[11px] font-medium text-[#fb2c36] text-right">
          {errorMessage ?? `Không được vượt quá ${max.toLocaleString('vi-VN')}`}
        </div>
      )}
    </div>
  );
}

// ─── Ô số lượng trong giỏ hàng: số TRƠN không dấu phân cách (giữ nguyên định dạng hiện có) ────
// Chặn NGAY ký tự khiến giá trị vượt mốc số lượng tối đa (999.999.999), không đợi blur/submit —
// dùng `guardUnitPriceKeystroke` với `formatValue: String` để khôi phục đúng số trơn (không chèn dấu chấm).
function CartQtyInput({
  value,
  onChange,
  overStock,
  overMaxQty,
  title,
}: {
  value: number;
  onChange: (v: number) => void;
  overStock: boolean;
  overMaxQty: boolean;
  title?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaretDigits = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (pendingCaretDigits.current !== null && inputRef.current) {
      const pos = indexAfterNDigits(String(value), pendingCaretDigits.current);
      inputRef.current.setSelectionRange(pos, pos);
      pendingCaretDigits.current = null;
    }
  }, [value]);

  return (
    <input
      ref={inputRef}
      inputMode="numeric"
      value={value}
      onChange={(e) => {
        if (!/^\d*$/.test(e.target.value)) return;
        const result = guardUnitPriceKeystroke(e.target, value, MAX_QUANTITY_DIGITS, (v) => String(v));
        if (!result) return; // bị chặn, DOM đã tự khôi phục số trơn cũ, không gọi onChange
        pendingCaretDigits.current = result.digitsBeforeCaret;
        onChange(result.numericValue);
      }}
      onFocus={(e) => e.target.select()}
      title={title}
      className={`w-28 text-center bg-transparent border-b outline-none py-0.5 tabular-nums ${
        overStock || overMaxQty ? 'border-[#fb2c36] text-[#fb2c36]' : 'border-slate-300 focus:border-[#0070f4]'
      }`}
    />
  );
}

/** Popover giảm giá: Đơn giá / Giảm giá (VND | %) / Giá bán — dùng cho dòng hàng (và giảm giá hóa đơn khi không có đơn giá) */
function DiscountPopover({
  base,
  baseLabel,
  editableBase,
  mode,
  value,
  resultLabel,
  costPrice = 0,
  onChange,
  onClose,
}: {
  base: number;
  baseLabel: string;
  editableBase?: (v: number) => void;
  mode: DiscountMode;
  value: number;
  /** Có ô Giá bán: được nhập giá bán cao hơn đơn giá */
  resultLabel?: string;
  /** Giá vốn: giá bán thấp hơn thì cảnh báo */
  costPrice?: number;
  onChange: (mode: DiscountMode, value: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const [percentText, setPercentText] = useState<string | null>(null);
  const disc = unitDiscount(base, mode, value);
  const sale = base - disc;
  const belowCost = !!resultLabel && costPrice > 0 && sale < costPrice;
  return (
    <div
      ref={ref}
      onClick={(e) => e.stopPropagation()}
      className="absolute right-0 top-full mt-2 z-40 w-[330px] bg-white rounded-xl shadow-[0_8px_30px_rgba(15,23,42,0.18)] border border-slate-200 p-4 space-y-3 text-[13px] text-[#15171a]"
    >
      <div className="flex items-center gap-3">
        <span className="w-24 shrink-0">{baseLabel}</span>
        {editableBase ? (
          <MoneyInput
            value={base}
            onChange={editableBase}
            max={MAX_UNIT_PRICE}
            blockOnExceed
            errorMessage={`Đơn giá không được vượt quá ${MAX_UNIT_PRICE.toLocaleString('vi-VN')} VNĐ.`}
          />
        ) : (
          <span className="flex-1 text-right">{fmt(base)}</span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <span className="w-24 shrink-0">Giảm giá</span>
        {mode === 'PERCENT' ? (
          <input
            inputMode="decimal"
            autoFocus
            value={percentText ?? value}
            onBlur={() => setPercentText(null)}
            onChange={(e) => {
              const raw = e.target.value.replace(',', '.');
              if (!/^\d*(\.\d{0,2})?$/.test(raw) || Number(raw) > 100) {
                message.warning('Giảm giá phải từ 0 đến 100%, tối đa 2 chữ số thập phân.');
                return;
              }
              setPercentText(raw);
              onChange('PERCENT', Number(raw) || 0);
            }}
            onFocus={(e) => e.target.select()}
            className="w-full bg-transparent text-right border-b border-slate-300 focus:border-[#0070f4] outline-none py-0.5"
          />
        ) : (
          <MoneyInput
            value={Math.max(0, value)}
            onChange={(v) => {
              if (v > base) {
                message.warning(`Giảm giá không được vượt quá ${fmt(base)} đ.`);
                return;
              }
              onChange('VND', v);
            }}
            max={MAX_UNIT_PRICE} blockOnExceed autoFocus
          />
        )}
        <div className="flex shrink-0">
          {(['VND', 'PERCENT'] as DiscountMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                // Đổi kiểu giảm giá: quy đổi giá trị đang có cho tương đương
                if (m === mode) return;
                const d = Math.max(0, disc);
                const converted = m === 'PERCENT' ? (base > 0 ? Math.round((d / base) * 10000) / 100 : 0) : d;
                onChange(m, converted);
              }}
              className={`px-2.5 h-7 text-[12px] font-semibold rounded-md cursor-pointer ${
                mode === m ? 'bg-[#0070f4] text-white' : 'bg-slate-100 text-[#15171a] hover:bg-slate-200'
              } ${m === 'VND' ? 'mr-1' : ''}`}
            >
              {m === 'VND' ? 'VND' : '%'}
            </button>
          ))}
        </div>
      </div>
      {resultLabel && (
        <div className="flex items-center gap-3">
          <span className="w-24 shrink-0">{resultLabel}</span>
          {/* Giá bán được phép cao hơn đơn giá (lưu dạng giảm giá âm) */}
          <MoneyInput value={sale} onChange={(v) => onChange('VND', base - v)} max={MAX_UNIT_PRICE} blockOnExceed className="font-semibold" />
        </div>
      )}
      {belowCost && (
        <div className="flex items-center justify-end gap-1.5 text-[13px] text-[#fb2c36]">
          <TriangleAlert size={15} className="fill-[#fb2c36] text-white" />
          <span>Giá bán đang nhỏ hơn giá vốn</span>
        </div>
      )}
    </div>
  );
}

// ─── Màn hình chính ───────────────────────────────────────────────────────────
export default function PosScreen() {
  const { activeWarehouse, setActiveWarehouse } = useActiveWarehouse();
  // 0 = chưa tải xong danh sách kho được phân quyền (không gán cứng kho mặc định)
  const warehouseId = activeWarehouse.warehouseId;
  /** Hàng khách đặt chưa giao tại chi nhánh (productId → SL) */
  const [reserved, setReserved] = useState<Record<number, number>>({});
  /** Quyền theo ma trận chức năng: Bán hàng (hóa đơn) / Đặt hàng */
  const [canInvoice, setCanInvoice] = useState(true);
  const [canBooking, setCanBooking] = useState(true);
  const [canReturn, setCanReturn] = useState(true);
  /** Popup trên thanh: chọn hóa đơn trả hàng / xử lý đơn đặt hàng */
  const [picker, setPicker] = useState<'return' | 'booking' | null>(null);
  /** Menu thêm tab theo loại (vẽ ngoài vùng cuộn ngang của thanh tab để không bị cắt) */
  const [tabMenu, setTabMenu] = useState<{ left: number; top: number } | null>(null);
  const openAddMenu = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTabMenu((m) => (m ? null : { left: r.left, top: r.bottom + 6 }));
  };

  const [products, setProducts] = useState<PosProduct[]>([]);
  const [priceBooks, setPriceBooks] = useState<PosPriceBook[]>([]);
  const [priceMatrix, setPriceMatrix] = useState<Record<number, Record<number, number>>>({});
  const [allowNegativeStock, setAllowNegativeStock] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  // Tab đã lưu; mở từ "+ Đặt hàng" (?newBooking=1) thì thêm sẵn 1 tab đặt hàng trống và mở tab đó
  const [initialTabs] = useState(() => {
    const saved = readPosTabs();
    const base = saved.length > 0 ? saved : [emptyTab(1, null)];
    if (new URLSearchParams(window.location.search).has('quickReturn')) {
      const t = quickReturnTab(nextTabNumber(base, 'RETURN'));
      return { tabs: [...base, t], activeId: t.id };
    }
    if (new URLSearchParams(window.location.search).has('newBooking')) {
      const t = emptyTab(nextTabNumber(base, 'BOOKING'), null, 'BOOKING');
      return { tabs: [...base, t], activeId: t.id };
    }
    return { tabs: base, activeId: base[0]?.id ?? '' };
  });
  const [tabs, setTabs] = useState<PosTab[]>(initialTabs.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initialTabs.activeId);
  const [prefs, setPrefs] = useState<DisplayPrefs>(() => ({ ...DEFAULT_PREFS, ...readStorage<Partial<DisplayPrefs>>(PREFS_KEY, {}) }));

  const [productQuery, setProductQuery] = useState('');
  const [productDropdown, setProductDropdown] = useState(false);
  const [productActive, setProductActive] = useState(0);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerResults, setCustomerResults] = useState<{ q: string; items: PosCustomer[] }>({ q: '', items: [] });
  const [customerDropdown, setCustomerDropdown] = useState(false);
  const [customerFormOpen, setCustomerFormOpen] = useState(false);
  const [pricePopoverKey, setPricePopoverKey] = useState<string | null>(null);
  const [orderDiscountOpen, setOrderDiscountOpen] = useState(false);
  // QR thanh toán payOS đang mở: chốt số tiền + tab lúc bấm (đổi tab trong lúc chờ vẫn điền đúng tab)
  const [payosQr, setPayosQr] = useState<{
    tabId: string;
    amount: number;
    kind: 'POS_INVOICE' | 'POS_BOOKING';
    referenceCode: string | null;
  } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  /** Hóa đơn từ đơn đặt, khách lấy thiếu: các dòng thiếu (mở hộp hỏi tạo đơn chờ) */
  const [shortage, setShortage] = useState<BookingShortageLine[] | null>(null);
  /** Hỏi xác nhận trước khi gửi hóa đơn / đơn đặt hàng (bấm THANH TOÁN / ĐẶT HÀNG hoặc F9) */
  const [confirmSubmit, setConfirmSubmit] = useState<'INVOICE' | 'BOOKING' | 'BOOKING_EDIT' | null>(null);
  /** Tab hóa đơn giao đơn đặt đang "Sửa đơn đặt" ngay tại chỗ (null = không sửa) */
  const [editingBookingTabId, setEditingBookingTabId] = useState<string | null>(null);
  /** Thanh toán bị chặn vì vượt hạn mức (CUS-008/009) → hộp gửi yêu cầu duyệt (UC-27) */
  const [creditBlock, setCreditBlock] = useState<{ message: string; expectedNewDebt: number; minLimitFromBlock?: string } | null>(null);
  /** Hộp "Yêu cầu hạn mức của tôi" cho khách đang chọn */
  const [myCreditOpen, setMyCreditOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const productSearchRef = useRef<HTMLInputElement>(null);
  const customerSearchRef = useRef<HTMLInputElement>(null);
  const productBoxRef = useRef<HTMLDivElement>(null);
  const customerBoxRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [userName] = useState(() => {
    // Người dùng của phiên tab hiện tại (mỗi tab một phiên đăng nhập)
    let u: { fullName?: string; username?: string } | null = null;
    try {
      const raw = tabSession.get('stockflow_user');
      u = raw ? (JSON.parse(raw) as { fullName?: string; username?: string }) : null;
    } catch {
      u = null;
    }
    return u?.fullName || u?.username || 'Thu ngân';
  });

  const tab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const saleTime = tab.saleTime ?? null;
  const defaultPriceBookId = priceBooks.find((p) => p.isDefault)?.priceBookId ?? priceBooks[0]?.priceBookId ?? null;
  const priceBookId = tab.priceBookId ?? defaultPriceBookId;

  // ── Bảng giá dùng được cho chi nhánh + khách đang chọn (phạm vi áp dụng, hiệu lực) ──
  const saleCustomerId = tab.kind === 'RETURN' ? null : tab.customer?.id ?? null;
  const saleBooksKey = `${warehouseId}|${saleCustomerId ?? 0}`;
  const [saleBooks, setSaleBooks] = useState<{ key: string; books: PosPriceBook[] }>({ key: '', books: [] });
  /** Đã đề xuất bảng giá riêng cho (tab, khách) này chưa: chỉ đề xuất 1 lần, người dùng đổi tay thì giữ */
  const suggestedBookRef = useRef<string>('');
  const syncPriceBookRef = useRef<(books: PosPriceBook[], customerId: number | null) => void>(() => {});
  useEffect(() => {
    let alive = true;
    posService
      .getPriceBooks({ warehouseId, customerId: saleCustomerId ?? undefined, forSale: true })
      .then((books) => {
        if (!alive) return;
        setSaleBooks({ key: saleBooksKey, books });
        if (books.length > 0) syncPriceBookRef.current(books, saleCustomerId);
      });
    return () => {
      alive = false;
    };
  }, [saleBooksKey, warehouseId, saleCustomerId]);
  // Đang tải / lỗi: tạm hiện danh sách đầy đủ để không trống ô chọn
  const selectableBooks = saleBooks.key === saleBooksKey && saleBooks.books.length > 0 ? saleBooks.books : priceBooks;

  // ── Tải dữ liệu: hàng hóa theo kho làm việc, bảng giá, ma trận giá, thiết lập bán âm ──
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      posService.getProducts(undefined, undefined, warehouseId),
      posService.getPriceBooks(),
      posService.getPriceMatrix(),
      orderSettingsService.getSettings().catch(() => null),
      salesBookingService.getReserved(warehouseId),
    ]).then(([prods, pbs, matrix, settings, reservedMap]) => {
      if (cancelled) return;
      setReserved(reservedMap);
      setProducts(prods.filter((p) => p.status !== 'INACTIVE'));
      setPriceBooks(pbs.filter((p) => p.isActive !== false));
      setPriceMatrix(matrix);
      setAllowNegativeStock(Boolean(settings?.allowNegativeStockSale));
      // Đổi kho làm việc → tồn kho của các dòng đang có trong giỏ lấy theo kho mới
      // (dòng nạp từ đơn đặt hàng chưa có ảnh → lấy ảnh theo danh mục hàng)
      const prodOf = new Map(prods.map((p) => [p.productId, p]));
      setTabs((prev) =>
        prev.map((t) => ({
          ...t,
          lines: t.lines.map((l) => ({
            ...l,
            stock: prodOf.get(l.productId)?.stockQuantity ?? 0,
            imageUrl: l.imageUrl ?? prodOf.get(l.productId)?.imageUrl ?? null,
          })),
        }))
      );
    });
    return () => {
      cancelled = true;
    };
  }, [warehouseId, reloadTick]);

  // Quyền: chỉ hiện loại tab người dùng được dùng (backend vẫn chặn API)
  useEffect(() => {
    let alive = true;
    permissionService
      .getAllowedFeatures(`ROLE_${getStoredRole()}`)
      .then((feats) => {
        if (!alive) return;
        const inv = feats.has('feat-pos');
        const bk = feats.has('feat-sales-booking');
        setCanInvoice(inv);
        setCanBooking(bk);
        setCanReturn(feats.has('feat-sales-returns'));
        // Chỉ được đặt hàng: tab hóa đơn trống đổi thành tab đặt hàng
        if (!inv && bk) {
          setTabs((prev) =>
            prev.map((t) =>
              (t.kind ?? 'INVOICE') === 'INVOICE' && !t.bookingId && t.lines.length === 0
                ? { ...t, kind: 'BOOKING', name: `${tabPrefix('BOOKING')} ${nextTabNumber(prev, 'BOOKING')}` }
                : t
            )
          );
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  /** Mở tab Trả hàng theo hóa đơn (link ?returnInvoice= hoặc popup Trả hàng trên thanh POS) */
  const openReturnTab = (returnInvoiceId: number) => {
    salesReturnService
      .getSource(returnInvoiceId)
      .then((src) => {
        if (src.warehouseId !== getActiveWarehouse().warehouseId) {
          const wh = getAuthorizedWarehouses().find((w) => w.warehouseId === src.warehouseId);
          if (wh) {
            setActiveWarehouse(wh);
            message.info(`Đã chuyển chi nhánh làm việc sang ${wh.name} (chi nhánh bán của hóa đơn ${src.invoiceCode}).`);
          }
        }
        const lines: PosLine[] = src.items
          .filter((it) => it.remainingQuantity > 0)
          .map((it) => ({
            key: newId(),
            productId: it.productId,
            code: it.productCode,
            name: it.productName,
            imageUrl: it.imageUrl ?? null,
            uom: it.unit,
            unitId: it.unitId,
            stock: 0,
            unitPrice: it.salePrice,
            discountMode: 'VND',
            discountValue: 0,
            quantity: 0,
            note: '',
            orderItemId: it.orderItemId,
            maxQty: it.remainingQuantity,
            returnSalePrice: it.salePrice,
          }));
        if (lines.length === 0) {
          message.warning(`Hóa đơn ${src.invoiceCode} đã được trả hết hàng.`);
          return;
        }
        const t: PosTab = {
          id: newId(),
          kind: 'RETURN',
          name: `${tabPrefix('RETURN')} ${nextTabNumber(tabs, 'RETURN')}`,
          lines,
          customer: src.isWalkIn
            ? null
            : {
                id: src.partnerId,
                partnerId: src.partnerId,
                code: src.partnerCode,
                name: src.partnerName,
                phone: src.partnerPhone ?? '',
                creditLimit: 0,
                currentDebt: src.partnerDebt,
                isOverCreditLimit: false,
              },
          priceBookId: null,
          discountMode: 'VND',
          discountValue: 0,
          paid: null,
          payMethod: 'CASH',
          notes: '',
          warehouseId: src.warehouseId,
          returnInvoiceId: src.invoiceId,
          returnInvoiceCode: src.invoiceCode,
          returnSellerName: src.sellerName,
          returnFee: 0,
          returnWalkIn: src.isWalkIn,
          returnInvoiceSubTotal: src.invoiceSubTotal ?? 0,
          returnInvoiceDiscount: src.invoiceDiscount ?? 0,
          returnMaxRefund: src.maxRefund ?? 0,
          returnDiscountEdited: false,
        };
        setTabs((prev) => [...prev.filter((x) => x.lines.length > 0 || x.bookingId || x.returnInvoiceId || x.returnQuick), t]);
        setActiveTabId(t.id);
        setReloadTick((n) => n + 1);
      })
      .catch((err: unknown) => message.error(err instanceof Error ? err.message : 'Không tải được hóa đơn để trả hàng.'));
  };

  /** Mở đơn đặt hàng: sửa đơn, tạo hóa đơn giao hàng (link ?bookingInvoice= / popup Xử lý đặt hàng), sao chép */
  /** keep: giữ "Khách thanh toán" + hình thức khi nạp lại tab sau Lưu đơn đặt (không mất số người dùng đã nhập) */
  const openBookingTab = (id: number, mode: 'edit' | 'invoice' | 'copy', keep?: { paid: number | null; payMethod: PosTab['payMethod'] }) => {
    const kind: PosTabKind = mode === 'invoice' ? 'INVOICE' : 'BOOKING';
    const copyId = mode === 'copy' ? id : 0;
    Promise.all([salesBookingService.getBooking(id), posService.getPriceBooks()])
      .then(([b, books]) => {
        // Đơn thuộc chi nhánh khác → chuyển chi nhánh làm việc sang chi nhánh xử lý của đơn
        if (b.warehouseId !== getActiveWarehouse().warehouseId) {
          const wh = getAuthorizedWarehouses().find((w) => w.warehouseId === b.warehouseId);
          if (wh) {
            setActiveWarehouse(wh);
            message.info(`Đã chuyển chi nhánh làm việc sang ${wh.name} (chi nhánh xử lý của đơn ${b.orderCode}).`);
          }
        }
        if (kind === 'INVOICE' && b.status !== 'DRAFT') {
          message.warning(`Đơn ${b.orderCode} đã hoàn thành hoặc đã hủy — không tạo hóa đơn được nữa.`);
          return;
        }
        const firstDelivery = b.invoices.every((i) => i.status !== 'COMPLETED');
        // Mỗi đơn ra đúng 1 hóa đơn: mở đủ SL đặt, người bán sửa theo SL khách lấy thực tế
        const lines: PosLine[] = b.items
          .map((it) => ({ it, qty: it.quantity }))
          .filter((x) => x.qty > 0)
          .map(({ it, qty }): PosLine => {
            // Dòng đặt theo đơn vị quy đổi: giữ đơn vị + hệ số, mã theo đơn vị
            const rate = it.conversionRate ?? 1;
            const unitCode =
              rate !== 1
                ? products.find((x) => x.productId === it.productId)?.units.find((u) => u.name === it.unit)?.code
                : undefined;
            return {
              key: newId(),
              productId: it.productId,
              code: unitCode || it.productCode,
              name: it.productName,
              imageUrl: null,
              uom: it.unit,
              unitId: it.unitId,
              unitName: rate !== 1 ? it.unit : undefined,
              rate,
              stock: 0,
              unitPrice: it.originalPrice,
              discountMode: it.discountType === 'PERCENT' ? 'PERCENT' : 'VND',
              discountValue: it.discountType === 'PERCENT' ? it.discountValue : it.originalPrice - it.unitPrice,
              quantity: qty,
              note: '',
            };
          });
        if (lines.length === 0) {
          message.warning(`Đơn ${b.orderCode} đã giao đủ hàng.`);
          return;
        }
        // Giảm giá đơn: áp vào đơn khi sửa, và vào hóa đơn giao đầu tiên
        const keepDiscount = kind === 'BOOKING' || firstDelivery;
        const tabData: PosTab = {
          id: newId(),
          kind,
          name: copyId
            ? `${tabPrefix('BOOKING')} ${nextTabNumber(tabs, 'BOOKING')}`
            : kind === 'BOOKING'
              ? b.orderCode
              : `Hóa đơn · ${b.orderCode}`,
          lines,
          customer: {
            id: b.partnerId,
            partnerId: b.partnerId,
            code: b.partnerCode,
            name: b.partnerName,
            phone: b.partnerPhone ?? '',
            creditLimit: b.partnerCreditLimit,
            currentDebt: b.partnerDebt,
            isOverCreditLimit: false,
          },
          // Bảng giá của đơn lưu trong ghi chú "[Bảng giá: ...]"
          priceBookId: books.find((p) => p.priceBookName === b.notes?.match(/\[Bảng giá:\s*([^\]]+)\]/)?.[1]?.trim())?.priceBookId ?? null,
          discountMode: keepDiscount && b.discountType === 'PERCENT' ? 'PERCENT' : 'VND',
          discountValue: !keepDiscount ? 0 : b.discountType === 'PERCENT' ? b.discountValue : b.discountAmount,
          paid: keep?.paid ?? null,
          payMethod: keep?.payMethod ?? 'CASH',
          // Bảng giá được ghi lại khi lưu → bỏ thẻ cũ để không lặp
          notes: (b.notes ?? '').replace(/\[Bảng giá:[^\]]*\]\s*/g, '').trim(),
          bookingId: copyId ? null : b.orderId,
          bookingCode: copyId ? null : b.orderCode,
          bookingPaid: copyId ? 0 : kind === 'BOOKING' ? b.paidAmount : b.remainingDeposit,
          // Sửa đơn đặt: nhớ phần của chính đơn này để không tính trùng vào "Khách đặt" khi cảnh báo thiếu hàng
          bookingOwnStock:
            kind === 'BOOKING' && !copyId
              ? b.items.reduce<{ reserved: Record<number, number>; delivered: Record<number, number> }>(
                  (acc, it) => {
                    const rate = it.conversionRate ?? 1;
                    const done = (it.deliveredQuantity ?? 0) * rate;
                    acc.delivered[it.productId] = (acc.delivered[it.productId] ?? 0) + done;
                    acc.reserved[it.productId] = (acc.reserved[it.productId] ?? 0) + Math.max(0, it.quantity * rate - done);
                    return acc;
                  },
                  { reserved: {}, delivered: {} }
                )
              : undefined,
          // Hóa đơn từ đơn: nhớ SL đặt để hỏi tạo đơn chờ khi khách lấy thiếu
          bookingItems:
            kind === 'INVOICE' && !copyId
              ? b.items.map((it) => ({
                  productId: it.productId,
                  code: it.productCode,
                  name: it.productName,
                  unit: it.unit,
                  quantity: it.quantity,
                  rate: it.conversionRate ?? 1,
                  // Giá theo đơn đặt (giống cách dựng dòng ở trên)
                  unitPrice: it.originalPrice,
                  discountMode: it.discountType === 'PERCENT' ? ('PERCENT' as const) : ('VND' as const),
                  discountValue: it.discountType === 'PERCENT' ? it.discountValue : it.originalPrice - it.unitPrice,
                }))
              : undefined,
          warehouseId: b.warehouseId,
          deliveryDate: copyId && b.deliveryDate && vnMinute(b.deliveryDate) < vnMinute() ? null : toLocalInput(b.deliveryDate),
          originalDeliveryDate: copyId ? null : toLocalInput(b.deliveryDate),
          orderDate: copyId ? null : toLocalInput(b.orderDate),
        };
        if (copyId && b.deliveryDate && !tabData.deliveryDate)
          message.warning('Lịch giao cũ đã quá hạn. Bạn có thể chọn lại thời gian giao hàng.');
        setTabs((prev) => {
          // Đã mở đơn này ở 1 tab cùng loại → thay bằng dữ liệu mới nhất
          const rest = copyId ? prev : prev.filter((t) => !(t.bookingId === b.orderId && (t.kind ?? 'INVOICE') === kind));
          // Bỏ tab hóa đơn trống mặc định cho gọn
          const cleaned = rest.filter((t) => t.lines.length > 0 || t.bookingId || t.returnQuick);
          return [...cleaned, tabData];
        });
        setActiveTabId(tabData.id);
        setReloadTick((t) => t + 1); // nạp tồn kho cho các dòng
      })
      .catch((err: unknown) => message.error(err instanceof Error ? err.message : 'Không tải được đơn đặt hàng.'));
  };

  // Mở từ màn khác: ?returnInvoice=<id> (trả hàng), ?booking=<id> (sửa đơn), ?bookingInvoice=<id> (giao đơn đặt),
  // ?copyBooking=<id> (sao chép đơn), ?newBooking=1 (đặt hàng mới)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnInvoiceId = Number(params.get('returnInvoice')) || 0;
    const editId = Number(params.get('booking')) || 0;
    const invoiceId = Number(params.get('bookingInvoice')) || 0;
    const copyId = Number(params.get('copyBooking')) || 0;
    const isNew = params.has('newBooking') || params.has('quickReturn');
    if (!returnInvoiceId && !editId && !invoiceId && !copyId && !isNew) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (returnInvoiceId) openReturnTab(returnInvoiceId);
    else if (editId) openBookingTab(editId, 'edit');
    else if (invoiceId) openBookingTab(invoiceId, 'invoice');
    else if (copyId) openBookingTab(copyId, 'copy');
    // isNew: tab đặt hàng trống đã thêm lúc khởi tạo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lưu các tab hóa đơn để tải lại trang không mất giỏ hàng
  useEffect(() => {
    try {
      localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
    } catch {
      // trình duyệt chặn localStorage: bỏ qua
    }
  }, [tabs]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // bỏ qua
    }
  }, [prefs]);

  // Đồng hồ hiển thị thời gian bán
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(t);
  }, []);

  // Tìm khách hàng (debounce)
  useEffect(() => {
    const q = customerQuery.trim();
    if (!q) return;
    const timer = window.setTimeout(() => {
      posService.getCustomers(q).then((items) => setCustomerResults({ q, items }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [customerQuery]);

  // Đóng các dropdown khi bấm ra ngoài
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (productBoxRef.current && !productBoxRef.current.contains(t)) setProductDropdown(false);
      if (customerBoxRef.current && !customerBoxRef.current.contains(t)) setCustomerDropdown(false);
      if (menuRef.current && !menuRef.current.contains(t)) setMenuOpen(false);
      if (!(t instanceof Element) || !t.closest('[data-pos-menu]')) setTabMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  // ── Tính tiền ──
  // Giá theo bảng giá đang chọn; hàng chưa có trong bảng giá đó → giá Bảng giá chung → giá bán chuẩn
  const priceOf = (productId: number, standard: number) =>
    (priceBookId != null ? priceMatrix[productId]?.[priceBookId] : undefined) ??
    (defaultPriceBookId != null ? priceMatrix[productId]?.[defaultPriceBookId] : undefined) ??
    standard;

  // ── Bán theo đơn vị quy đổi (VD 1 túi = 10 bịch) ──
  /** Đơn vị bán của hàng (đơn vị cơ bản đứng đầu) */
  const unitsOf = (productId: number): PosSaleUnit[] => products.find((x) => x.productId === productId)?.units ?? [];
  /** Đơn giá theo đơn vị bán: giá đã thiết lập cho đơn vị, chưa có thì giá bảng giá × hệ số */
  const unitPriceFor = (
    p: PosProduct,
    unit: PosSaleUnit | undefined,
    book: (productId: number, standard: number) => number = priceOf
  ) =>
    unit && !unit.isBase
      ? unit.salePrice > 0
        ? unit.salePrice
        : Math.round(book(p.productId, p.standardPrice) * unit.rate)
      : book(p.productId, p.standardPrice);

  const lineCalc = (l: PosLine) => {
    const disc = unitDiscount(l.unitPrice, l.discountMode, l.discountValue);
    return { disc, sale: l.unitPrice - disc, total: (l.unitPrice - disc) * l.quantity };
  };
  const subTotal = tab.lines.reduce((s, l) => s + lineCalc(l).total, 0);
  const totalQty = tab.lines.reduce((s, l) => s + l.quantity, 0);
  const orderDiscount = Math.min(subTotal, unitDiscount(subTotal, tab.discountMode, tab.discountValue));
  const due = Math.max(0, subTotal - orderDiscount);
  const isBooking = (tab.kind ?? 'INVOICE') === 'BOOKING';
  const isReturn = tab.kind === 'RETURN';
  // Hóa đơn tạo từ đơn đặt hàng: chỉ giao hàng có trong đơn, đúng đơn vị đã đặt, SL không vượt SL đặt.
  // Muốn thêm hàng / giao nhiều hơn → sửa đơn đặt hàng trước. Lấy ít hơn vẫn được (tách đơn chờ phần còn lại như cũ).
  const isBookingInvoice = !isBooking && !isReturn && !!tab.bookingId && !!tab.bookingItems;
  // Sửa đơn đặt ngay trong tab hóa đơn (đơn còn Phiếu tạm = chưa có hóa đơn): mở khóa khách / hàng / SL / đơn vị / giá;
  // phải "Lưu đơn đặt" (xác nhận) rồi mới Thanh toán — giống sửa phiếu đặt ở màn Nhập hàng
  const isEditingBooking = isBookingInvoice && editingBookingTabId === tab.id;
  const lockBookingInvoice = isBookingInvoice && !isEditingBooking;
  /** Hóa đơn từ đơn đặt: tiền khách đã trả trước được trừ vào hóa đơn */
  const depositApplied = !isBooking && tab.bookingId ? Math.min(due, tab.bookingPaid ?? 0) : 0;
  const dueNow = due - depositApplied;
  // Đơn đặt hàng: khách trả trước mặc định 0; hóa đơn: mặc định trả đủ.
  // Đang sửa đơn đặt trong tab hóa đơn: ô này là tiền khách trả trước ghi vào đơn đặt khi lưu → mặc định 0.
  // Hóa đơn mặc định "trả đủ". Nếu số cần trả vượt mốc tiền thanh toán (10^12) thì KHÔNG tự điền —
  // tự điền sẽ ra một giá trị không hợp lệ và báo lỗi đỏ dù người dùng chưa nhập gì.
  const autoPaid = isBooking || isEditingBooking || dueNow > MAX_PAYMENT_AMOUNT ? 0 : dueNow;
  const paid = tab.paid ?? autoPaid;
  const change = paid - dueNow;
  // Khách (đã chọn khách, không phải khách lẻ) trả thừa: chọn "Tính vào công nợ" → phần thừa trừ nợ cũ trước
  // (tối đa bằng nợ cũ), phần còn lại ghi có cho khách (dư nợ âm, trừ vào lần mua sau) — như KiotViet.
  // Nợ cũ tính cả tiền trả trước của đơn đặt sắp trừ vào hóa đơn (khớp CreatePosOrderCommand).
  const oldDebt = Math.max(0, (tab.customer?.currentDebt ?? 0) + depositApplied);
  const canExcessToDebt = !isBooking && !isEditingBooking && !!tab.customer && change > 0;
  const excessToDebt = canExcessToDebt && !!tab.excessToDebt;
  const debtPayment = excessToDebt ? Math.min(change, oldDebt) : 0;
  const excessCredit = excessToDebt ? change - debtPayment : 0;
  /** Dư nợ của khách sau khi thanh toán hóa đơn này với "Tính vào công nợ" (âm = cửa hàng đang giữ tiền của khách) */
  const debtAfterExcess = (tab.customer?.currentDebt ?? 0) + depositApplied - change;
  /** Đặt hàng: tiền đã trả trước (khi sửa đơn) + trả thêm lần này không vượt giá trị đơn */
  const bookingPaidTotal = isBooking ? (tab.bookingPaid ?? 0) + paid : 0;
  /** Số tiền tạo QR payOS: hóa đơn = Khách thanh toán; đặt hàng = tiền trả trước đã nhập, chưa nhập thì phần còn lại của đơn */
  const payosAmount = isBooking && paid === 0 ? Math.max(0, due - (tab.bookingPaid ?? 0)) : paid;
  // Khi giao một phần, chỉ dùng phần giảm giá cố định tối đa bằng giá trị hàng giao.
  const invoiceDiscountValue = lockBookingInvoice && tab.discountMode === 'VND' ? orderDiscount : tab.discountValue;

  const qtyByProduct = useMemo(() => {
    const m = new Map<number, number>();
    // Theo đơn vị cơ bản (dòng bán theo đơn vị quy đổi: SL × hệ số) để so với tồn
    tab.lines.forEach((l) => m.set(l.productId, (m.get(l.productId) ?? 0) + l.quantity * (l.rate ?? 1)));
    return m;
  }, [tab.lines]);

  /**
   * Đặt hàng: SL thiếu theo đơn vị cơ bản (productId → SL). Chỉ cảnh báo, không chặn lưu đơn.
   * Thiếu = SL cần giao − (Tồn − Khách đặt ở các đơn khác). Khi sửa đơn, "Khách đặt" đang gồm cả
   * phần của chính đơn này nên trừ ra; phần đã giao của đơn cũng không cần tồn nữa.
   */
  const bookingShortage = useMemo(() => {
    const m = new Map<number, number>();
    if (!isBooking) return m;
    const own = tab.bookingOwnStock;
    qtyByProduct.forEach((qtyBase, productId) => {
      const stock = tab.lines.find((l) => l.productId === productId)?.stock ?? 0;
      const otherReserved = Math.max(0, (reserved[productId] ?? 0) - (own?.reserved[productId] ?? 0));
      const need = Math.max(0, qtyBase - (own?.delivered[productId] ?? 0));
      const missing = need - Math.max(0, stock - otherReserved);
      if (missing > 0) m.set(productId, missing);
    });
    return m;
  }, [isBooking, tab.bookingOwnStock, tab.lines, qtyByProduct, reserved]);

  /** SL đặt của hàng theo đơn vị (hệ số quy đổi) */
  const bookedQty = (productId: number, rate: number) =>
    (tab.bookingItems ?? [])
      .filter((it) => it.productId === productId && (it.rate ?? 1) === rate)
      .reduce((s, it) => s + it.quantity, 0);
  /** SL đang có trên hóa đơn của hàng theo đơn vị (bỏ qua 1 dòng khi tính chỗ còn lại cho chính dòng đó) */
  const takenQty = (lines: PosLine[], productId: number, rate: number, excludeKey?: string) =>
    lines
      .filter((l) => l.key !== excludeKey && l.productId === productId && (l.rate ?? 1) === rate)
      .reduce((s, l) => s + l.quantity, 0);
  const bookingLimitMessage = (code: string, booked: number, uom: string) =>
    `${code}: đơn ${tab.bookingCode ?? ''} chỉ đặt ${fmtQty(booked)} ${uom}. Muốn giao thêm, vui lòng sửa đơn đặt hàng trước.`;

  // ── Cập nhật tab đang mở ──
  const updateTab = (patch: Partial<PosTab> | ((t: PosTab) => Partial<PosTab>)) =>
    setTabs((prev) =>
      prev.map((t) => (t.id === tab.id ? { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } : t))
    );
  const updateLine = (key: string, patch: Partial<PosLine>) =>
    updateTab((t) => ({ lines: t.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)), paid: resetPaid(t) }));

  /** Đổi SL dòng; hóa đơn từ đơn đặt: không vượt SL đặt (trừ phần các dòng khác cùng hàng, cùng đơn vị) */
  const setLineQty = (l: PosLine, qty: number) => {
    let next = Math.max(0, qty);
    if (lockBookingInvoice) {
      const rate = l.rate ?? 1;
      const booked = bookedQty(l.productId, rate);
      const max = Math.max(0, booked - takenQty(tab.lines, l.productId, rate, l.key));
      if (next > max) {
        next = max;
        message.warning(bookingLimitMessage(l.code, booked, l.uom));
      }
    }
    updateLine(l.key, { quantity: next });
  };

  const addProduct = (p: PosProduct, asNewLine = false, unit?: PosSaleUnit) => {
    if (tab.kind === 'RETURN') {
      updateTab((t) => {
        // Trả nhanh: hàng chưa có trong phiếu thì thêm dòng mới, giá theo bảng giá
        if (t.returnQuick && !t.lines.some((l) => l.productId === p.productId)) {
          const line: PosLine = {
            key: newId(),
            productId: p.productId,
            code: p.code,
            name: p.name,
            imageUrl: p.imageUrl,
            uom: p.uom,
            unitId: p.baseUnitId,
            stock: p.stockQuantity,
            unitPrice: priceOf(p.productId, p.standardPrice),
            discountMode: 'VND',
            discountValue: 0,
            quantity: 1,
            note: '',
          };
          return { lines: [...t.lines, line], paid: null };
        }
        return {
          lines: t.lines.map((l) =>
            l.productId === p.productId ? { ...l, quantity: Math.min(l.maxQty ?? Infinity, l.quantity + 1) } : l
          ),
          paid: null,
        };
      });
      setProductQuery('');
      setProductDropdown(false);
      return;
    }
    // Đơn vị quy đổi được chọn (từ kết quả tìm theo mã đơn vị, VD SP004346 = túi); không có = đơn vị cơ bản
    let u = unit && !unit.isBase ? unit : undefined;
    // Hóa đơn từ đơn đặt: dòng thêm lại lấy giá theo đơn đặt (giá bị khóa)
    let bookingPrice: { unitPrice: number; discountMode: PosLine['discountMode']; discountValue: number } | undefined;
    if (lockBookingInvoice) {
      // Hóa đơn từ đơn đặt: chỉ thêm lại hàng có trong đơn (VD lỡ xóa dòng), theo đơn vị đã đặt, không vượt SL đặt
      const booked = (tab.bookingItems ?? []).filter((it) => it.productId === p.productId);
      if (booked.length === 0) {
        message.warning(`Hàng ${p.code} không có trong đơn đặt ${tab.bookingCode ?? ''}. Muốn thêm hàng, vui lòng sửa đơn đặt hàng trước.`);
        setProductQuery('');
        setProductDropdown(false);
        return;
      }
      const pick = booked.find((it) => (it.rate ?? 1) === (u?.rate ?? 1)) ?? booked[0];
      const pickRate = pick.rate ?? 1;
      const pickUnit = p.units.find((x) => x.rate === pickRate);
      u = pickUnit && !pickUnit.isBase ? pickUnit : undefined;
      if (pick.unitPrice !== undefined) {
        bookingPrice = {
          unitPrice: pick.unitPrice,
          discountMode: pick.discountMode ?? 'VND',
          discountValue: pick.discountValue ?? 0,
        };
      }
      const bookedTotal = bookedQty(p.productId, pickRate);
      if (takenQty(tab.lines, p.productId, pickRate) + 1 > bookedTotal) {
        message.warning(bookingLimitMessage(u?.code || p.code, bookedTotal, u?.name ?? p.uom));
        setProductQuery('');
        setProductDropdown(false);
        return;
      }
    }
    updateTab((t) => {
      const existing = !asNewLine
        ? t.lines.find((l) => l.productId === p.productId && (l.unitName ?? '') === (u?.name ?? ''))
        : undefined;
      if (existing) {
        return { lines: t.lines.map((l) => (l.key === existing.key ? { ...l, quantity: l.quantity + 1 } : l)), paid: resetPaid(t) };
      }
      const line: PosLine = {
        key: newId(),
        productId: p.productId,
        code: u?.code || p.code,
        name: p.name,
        imageUrl: p.imageUrl,
        uom: u?.name ?? p.uom,
        unitId: p.baseUnitId,
        unitName: u?.name,
        rate: u?.rate ?? 1,
        stock: p.stockQuantity,
        unitPrice: bookingPrice?.unitPrice ?? unitPriceFor(p, u),
        discountMode: bookingPrice?.discountMode ?? 'VND',
        discountValue: bookingPrice?.discountValue ?? 0,
        quantity: 1,
        note: '',
      };
      return { lines: [...t.lines, line], paid: resetPaid(t) };
    });
    setProductQuery('');
    setProductDropdown(false);
    productSearchRef.current?.focus();
  };

  // Đổi đơn vị bán của dòng (bịch ↔ túi): mã, đơn giá theo đơn vị mới; giảm giá theo VNĐ đặt lại 0
  const changeLineUnit = (l: PosLine, unitName: string) => {
    const p = products.find((x) => x.productId === l.productId);
    const u = p?.units.find((x) => x.name === unitName);
    if (!p || !u) return;
    updateLine(l.key, {
      unitName: u.isBase ? undefined : u.name,
      rate: u.rate,
      uom: u.name,
      code: (u.isBase ? p.code : u.code) || p.code,
      unitPrice: unitPriceFor(p, u),
      discountValue: l.discountMode === 'PERCENT' ? l.discountValue : 0,
    });
  };

  // Đổi bảng giá → đơn giá các dòng lấy lại theo bảng giá mới
  const changePriceBook = (id: number) => {
    const book = (pid: number, std: number) =>
      priceMatrix[pid]?.[id] ?? (defaultPriceBookId != null ? priceMatrix[pid]?.[defaultPriceBookId] : undefined) ?? std;
    updateTab((t) => ({
      priceBookId: id,
      paid: resetPaid(t),
      lines: t.lines.map((l) => {
        const p = products.find((x) => x.productId === l.productId);
        if (!p) return { ...l, unitPrice: book(l.productId, l.unitPrice) };
        // Dòng bán theo đơn vị quy đổi: giá đơn vị đã thiết lập, chưa có thì giá bảng giá mới × hệ số
        const u = l.unitName ? p.units.find((x) => x.name === l.unitName) : undefined;
        return { ...l, unitPrice: unitPriceFor(p, u, book) };
      }),
    }));
  };

  // Chọn khách có bảng giá riêng → tự đề xuất bảng giá đó (1 lần cho mỗi tab + khách).
  // Bảng giá đang chọn không còn áp dụng (đổi khách / chi nhánh, hết hiệu lực) → về bảng giá chung.
  useEffect(() => {
    syncPriceBookRef.current = (books, customerId) => {
      const selectedId = tab.priceBookId ?? defaultPriceBookId;
      const own = customerId
        ? books.find((b) => !b.isDefault && b.scopeCustomerType === 'SPECIFIC' && b.scopeCustomerIds.includes(customerId))
        : undefined;
      const key = `${tab.id}:${customerId ?? 0}`;
      if (own && suggestedBookRef.current !== key) {
        suggestedBookRef.current = key;
        if (selectedId !== own.priceBookId) {
          changePriceBook(own.priceBookId);
          message.info(`Đã chọn bảng giá "${own.priceBookName}" dành riêng cho khách hàng này.`);
        }
        return;
      }
      if (selectedId != null && !books.some((b) => b.priceBookId === selectedId)) {
        const fallback = books.find((b) => b.isDefault) ?? books[0];
        if (fallback && fallback.priceBookId !== selectedId) {
          changePriceBook(fallback.priceBookId);
          message.info(`Bảng giá đang chọn không áp dụng cho khách / chi nhánh này, đã chuyển về "${fallback.priceBookName}".`);
        }
      }
    };
  });

  const productMatches = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return [];
    const returnIds = tab.kind === 'RETURN' && !tab.returnQuick ? new Set(tab.lines.map((l) => l.productId)) : null;
    // Mỗi đơn vị bán là 1 kết quả (như KiotViet): tìm tên → cả đơn vị cơ bản và đơn vị quy đổi;
    // tìm mã đơn vị (VD SP004346) → đúng đơn vị đó. Trả hàng chỉ theo đơn vị cơ bản.
    const out: { key: string; p: PosProduct; unit?: PosSaleUnit }[] = [];
    for (const p of products) {
      if (out.length >= 30) break;
      if (returnIds && !returnIds.has(p.productId)) continue;
      const nameHit = p.name.toLowerCase().includes(q);
      if (p.code.toLowerCase().includes(q) || nameHit || (p.barcode || '').toLowerCase() === q) out.push({ key: String(p.productId), p });
      if (tab.kind === 'RETURN') continue;
      p.units
        .filter((u) => !u.isBase && (nameHit || (u.code || '').toLowerCase().includes(q)))
        .forEach((u) => out.push({ key: `${p.productId}-${u.name}`, p, unit: u }));
    }
    return out.slice(0, 30);
  }, [products, productQuery, tab.kind, tab.lines, tab.returnQuick]);

  // ── In ngay sau khi hoàn thành (tùy chọn Hiển thị → "In sau khi hoàn thành") ──
  /** In hóa đơn vừa thanh toán (lấy chi tiết từ server để in đúng số đã lưu) */
  const printAfterSale = (orderId: number) => {
    orderService
      .getOrderDetail(orderId)
      .then((order) => printInvoice(order))
      .catch(() => message.warning('Đã thanh toán nhưng không mở được bản in hóa đơn. Có thể in lại ở màn Hóa đơn.'));
  };
  /** In đơn đặt hàng vừa lưu */
  const printAfterBooking = (orderId: number) => {
    salesBookingService
      .getBooking(orderId)
      .then((b) => printSalesBooking(b, b.notes ?? ''))
      .catch(() => message.warning('Đã lưu đơn nhưng không mở được bản in. Có thể in lại ở màn Đặt hàng.'));
  };

  /** Chọn 1 kết quả tìm hàng (bấm chuột / Enter): thêm đúng đơn vị của kết quả đó */
  const pickMatch = (index: number) => {
    const m = productMatches[index];
    if (m) addProduct(m.p, false, m.unit);
  };

  // ── Tab hóa đơn / đặt hàng ──
  const defaultKind: PosTabKind = canInvoice || !canBooking ? 'INVOICE' : 'BOOKING';
  const addTab = (kind: PosTabKind = defaultKind) => {
    const t = emptyTab(nextTabNumber(tabs, kind), defaultPriceBookId, kind);
    setTabs((prev) => [...prev, t]);
    setActiveTabId(t.id);
    setTabMenu(null);
  };
  const closeTab = (id: string) => {
    const remaining = tabs.filter((t) => t.id !== id);
    if (remaining.length === 0) {
      const t = emptyTab(1, defaultPriceBookId, defaultKind);
      setTabs([t]);
      setActiveTabId(t.id);
      return;
    }
    setTabs(remaining);
    if (id === activeTabId) setActiveTabId(remaining[remaining.length - 1].id);
  };
  /** Chuyển tab Hóa đơn ↔ Đặt hàng (giữ nguyên hàng hóa, khách hàng) */
  const switchTabKind = (t: PosTab) => {
    if (t.payosPaid) {
      message.warning('Đơn đã thanh toán qua payOS — không đổi Hóa đơn / Đặt hàng được.');
      return;
    }
    const next: PosTabKind = (t.kind ?? 'INVOICE') === 'BOOKING' ? 'INVOICE' : 'BOOKING';
    const others = tabs.filter((x) => x.id !== t.id);
    setTabs((prev) =>
      prev.map((x) =>
        x.id === t.id ? { ...x, kind: next, name: `${tabPrefix(next)} ${nextTabNumber(others, next)}`, paid: null } : x
      )
    );
  };

  // ── Khách hàng ──
  const customerItems = customerResults.q === customerQuery.trim() ? customerResults.items : [];
  const selectCustomer = (c: PosCustomer | null) => {
    // Chọn / bỏ khách không làm mất số tiền khách trả đã nhập
    updateTab({ customer: c });
    setCustomerQuery('');
    setCustomerDropdown(false);
  };
  const handleCreateCustomer = async (payload: CreateCustomerPayload) => {
    const created = await customerService.createCustomer(payload);
    selectCustomer({
      id: created.id,
      partnerId: created.id,
      code: created.code,
      name: created.name,
      phone: created.phone,
      creditLimit: created.creditLimit,
      currentDebt: created.currentDebt,
      isOverCreditLimit: false,
    });
    setCustomerFormOpen(false);
    message.success(`Đã thêm khách hàng ${created.name}`);
  };

  /** Ghi chú gửi server: bảng giá + ghi chú đơn + ghi chú từng dòng */
  const buildNotes = () => {
    const lineNotes = tab.lines.filter((l) => l.note.trim()).map((l) => `${l.code}: ${l.note.trim()}`);
    const bookName = priceBooks.find((p) => p.priceBookId === priceBookId)?.priceBookName;
    return [bookName ? `[Bảng giá: ${bookName}]` : '', tab.notes.trim(), ...lineNotes].filter(Boolean).join(' ');
  };

  const validateAmounts = (amount: number) => {
    if (!Number.isFinite(amount) || amount < 0 || amount > MAX_PAYMENT_AMOUNT)
      return `Tiền khách trả phải từ 0 đến ${fmt(MAX_PAYMENT_AMOUNT)} đ.`;
    for (const line of tab.lines) {
      if (!Number.isInteger(line.quantity) || line.quantity < 0 || line.quantity > MAX_QUANTITY)
        return `${line.code}: số lượng phải là số nguyên từ 0 đến ${fmt(MAX_QUANTITY)}.`;
      if (lockBookingInvoice && line.quantity === 0) continue;
      if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0 || line.unitPrice > MAX_UNIT_PRICE || lineCalc(line).sale > MAX_UNIT_PRICE)
        return `${line.code}: đơn giá và giá bán phải từ 0 đến ${fmt(MAX_UNIT_PRICE)} đ.`;
      const error = discountError(line.unitPrice, line.discountMode, line.discountValue, true);
      if (error) return `${line.code}: ${error}`;
    }
    if (tab.lines.length) return discountError(subTotal, tab.discountMode, invoiceDiscountValue);
    return null;
  };

  // Chỉ gọi sau khi đã kiểm tra đơn như lúc lưu. API vẫn kiểm tra lại khi chốt.
  const openPaymentQr = () => {
    if (tab.payosPaid || payosQr || submitting) return;
    if (!Number.isInteger(payosAmount) || payosAmount <= 0 || payosAmount > 10_000_000_000)
      return message.error('Số tiền tạo QR phải là số nguyên từ 1 đến 10.000.000.000 đ.');
    if (isBooking && (tab.bookingPaid ?? 0) + payosAmount > due)
      return message.error('Tiền trả trước không được vượt giá trị đơn đặt hàng.');
    if (!isBooking && tab.customer && payosAmount < dueNow) {
      const remaining = tab.customer.creditLimit - tab.customer.currentDebt - depositApplied;
      if (tab.customer.creditLimit <= 0 || dueNow - payosAmount > remaining)
        return message.error('Phần còn nợ vượt hạn mức. Hãy tăng số tiền thanh toán hoặc duyệt hạn mức trước khi tạo QR.');
    }
    setPayosQr({
      tabId: tab.id,
      amount: payosAmount,
      kind: isBooking ? 'POS_BOOKING' : 'POS_INVOICE',
      referenceCode: tab.bookingCode || tab.lines[0]?.code || null,
    });
  };

  // ── Đặt hàng: lưu đơn đặt (không trừ kho), khách có thể trả trước ──
  /** confirmed = đã bấm Đồng ý ở hộp xác nhận */
  const handleSaveBooking = async (confirmed = false, requestQr = false) => {
    const error = validateAmounts(requestQr ? payosAmount : paid);
    if (error) return message.error(error);
    const scheduleError = deliveryError(tab.deliveryDate, tab.bookingId ? tab.orderDate : saleTime, tab.originalDeliveryDate);
    if (scheduleError) return message.error(scheduleError);
    const notes = buildNotes();
    if (notes.length > 500) return message.warning('Tổng ghi chú đơn, bảng giá và các dòng hàng không được vượt quá 500 ký tự.');
    if (submitting) return;
    if (!canBooking) return message.error('Vai trò của bạn chưa được phân quyền chức năng Đặt hàng.');
    if (!tab.customer) {
      customerSearchRef.current?.focus();
      return message.warning('Vui lòng chọn khách hàng đặt hàng.');
    }
    if (!warehouseId) return message.error('Chưa xác định chi nhánh làm việc. Vui lòng chọn chi nhánh ở góc trên.');
    if (tab.lines.length === 0) return message.warning('Đơn đặt hàng phải có ít nhất 1 hàng hóa.');
    if (tab.lines.some((l) => l.quantity <= 0)) return message.warning('Số lượng đặt phải lớn hơn 0.');
    const bookingAmountError = documentAmountError(subTotal, 'đơn đặt hàng');
    if (bookingAmountError) return message.error(bookingAmountError);
    if (tab.warehouseId && tab.warehouseId !== warehouseId)
      return message.error('Đơn thuộc chi nhánh khác — hãy đổi chi nhánh làm việc về chi nhánh xử lý của đơn.');
    if (bookingPaidTotal > due) return message.error(`Tiền khách trả trước (${fmt(bookingPaidTotal)}) vượt quá giá trị đơn (${fmt(due)}).`);
    const saleError = !tab.bookingId && saleTime && actualError(saleTime, 'Thời gian đặt hàng');
    if (saleError) return message.error(saleError);
    if (requestQr) return openPaymentQr();
    if (!confirmed) {
      setConfirmSubmit('BOOKING');
      return;
    }

    const payload: SaveSalesBookingPayload = {
      partnerId: tab.customer.id,
      warehouseId,
      orderDate: !tab.bookingId && saleTime ? vnIso(saleTime) : undefined,
      deliveryDate: tab.deliveryDate ? vnIso(tab.deliveryDate) : null,
      discountType: tab.discountMode === 'PERCENT' ? 'PERCENT' : 'AMOUNT',
      discountValue: tab.discountMode === 'PERCENT' ? tab.discountValue : orderDiscount,
      paidAmount: paid,
      paymentMethod: tab.payMethod,
      notes: notes || null,
      items: tab.lines.map((l) => {
        const c = lineCalc(l);
        const markup = c.disc < 0; // bán cao hơn đơn giá: gửi giá bán làm đơn giá
        return {
          productId: l.productId,
          unitId: l.unitId,
          unitName: l.unitName || undefined,
          quantity: l.quantity,
          originalPrice: markup ? c.sale : l.unitPrice,
          discountType: l.discountMode === 'PERCENT' && !markup ? 'PERCENT' : 'AMOUNT',
          discountValue: markup ? 0 : l.discountMode === 'PERCENT' ? l.discountValue : c.disc,
        };
      }),
    };

    setSubmitting(true);
    try {
      const res = tab.bookingId
        ? await salesBookingService.updateBooking(tab.bookingId, payload)
        : await salesBookingService.createBooking(payload);
      message.success(tab.bookingId ? `Đã lưu đơn đặt hàng ${res.orderCode}` : `Đã tạo đơn đặt hàng ${res.orderCode}`);
      if (prefs.autoPrint) printAfterBooking(res.orderId);
      closeTab(tab.id);
      setReloadTick((t) => t + 1); // cập nhật SL khách đặt
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không lưu được đơn đặt hàng.');
    } finally {
      setSubmitting(false);
    }
  };

  /** Lưu thay đổi vào đơn đặt (hỏi xác nhận) → nạp lại tab hóa đơn theo đơn mới rồi mới thanh toán */
  const handleSaveBookingEdits = async (confirmed = false) => {
    const error = validateAmounts(paid);
    if (error) return message.error(error);
    if (!canBooking) return message.error('Bạn chưa được phân quyền sửa đơn đặt hàng.');
    if (tab.warehouseId && tab.warehouseId !== warehouseId)
      return message.error('Vui lòng chuyển về chi nhánh xử lý đơn đặt hàng.');
    const scheduleError = deliveryError(tab.deliveryDate, tab.bookingId ? tab.orderDate : saleTime, tab.originalDeliveryDate);
    if (scheduleError) return message.error(scheduleError);
    const notes = buildNotes();
    if (notes.length > 500) return message.warning('Tổng ghi chú đơn, bảng giá và các dòng hàng không được vượt quá 500 ký tự.');
    if (!tab.bookingId || submitting) return;
    if (!tab.customer) {
      customerSearchRef.current?.focus();
      return message.warning('Vui lòng chọn khách hàng cho đơn đặt.');
    }
    if (!warehouseId) return message.error('Chưa xác định chi nhánh làm việc. Vui lòng chọn chi nhánh ở góc trên.');
    if (tab.lines.length === 0) return message.warning('Đơn đặt hàng phải có ít nhất 1 hàng hóa.');
    if (tab.lines.some((l) => l.quantity <= 0)) return message.warning('Số lượng đặt phải lớn hơn 0.');
    const amountError = documentAmountError(subTotal, 'đơn đặt hàng');
    if (amountError) return message.error(amountError);
    // Tiền khách trả trước nhập lúc sửa: cộng số đã trả trước không vượt giá trị đơn (backend cũng kiểm)
    const alreadyPaid = tab.bookingPaid ?? 0;
    if (paid < 0) return message.error('Tiền khách trả trước không được âm.');
    if (alreadyPaid + paid > due)
      return message.error(`Tiền khách trả trước (${fmt(alreadyPaid + paid)}) vượt quá giá trị đơn (${fmt(due)}).`);
    if (!confirmed) {
      setConfirmSubmit('BOOKING_EDIT');
      return;
    }
    const bookingId = tab.bookingId;
    const payload: SaveSalesBookingPayload = {
      partnerId: tab.customer.id,
      warehouseId,
      deliveryDate: tab.deliveryDate ? vnIso(tab.deliveryDate) : null,
      discountType: tab.discountMode === 'PERCENT' ? 'PERCENT' : 'AMOUNT',
      discountValue: tab.discountMode === 'PERCENT' ? tab.discountValue : orderDiscount,
      // paidAmount của đơn đặt = tiền khách trả THÊM: ghi nhận số đã nhập ở ô "Khách trả trước" khi đang sửa
      paidAmount: Math.max(0, Math.round(paid)),
      paymentMethod: tab.payMethod,
      notes: notes || null,
      items: tab.lines.map((l) => {
        const c = lineCalc(l);
        const markup = c.disc < 0;
        return {
          productId: l.productId,
          unitId: l.unitId,
          unitName: l.unitName || undefined,
          quantity: l.quantity,
          originalPrice: markup ? c.sale : l.unitPrice,
          discountType: l.discountMode === 'PERCENT' && !markup ? 'PERCENT' : 'AMOUNT',
          discountValue: markup ? 0 : l.discountMode === 'PERCENT' ? l.discountValue : c.disc,
        };
      }),
    };
    setSubmitting(true);
    try {
      const res = await salesBookingService.updateBooking(bookingId, payload);
      message.success(`Đã lưu đơn đặt hàng ${res.orderCode}. Kiểm tra lại rồi bấm Thanh toán.`);
      setEditingBookingTabId(null);
      // Nạp lại tab theo đơn đặt mới (khóa lại theo đơn), giữ tiền khách thanh toán đã nhập
      // tiền vừa ghi nhận hiện ở "Khách đã trả trước"; ô Khách thanh toán quay về mặc định (phần còn lại)
      openBookingTab(bookingId, 'invoice', { paid: null, payMethod: tab.payMethod });
      setReloadTick((t) => t + 1);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không lưu được đơn đặt hàng.');
    } finally {
      setSubmitting(false);
    }
  };

  /** Bỏ thay đổi đang sửa → nạp lại tab hóa đơn theo đơn đặt như cũ */
  const handleCancelBookingEdits = () => {
    if (!tab.bookingId) return;
    setEditingBookingTabId(null);
    openBookingTab(tab.bookingId, 'invoice');
  };

  // ── Thanh toán ──
  /** remainderChoice: undefined = chưa hỏi; true/false = đã chọn ở hộp "Khách lấy thiếu" (tạo đơn chờ / chỉ thanh toán) */
  const handleCheckout = async (remainderChoice?: boolean, confirmed = false, requestQr = false) => {
    if (tab.kind === 'RETURN') return; // tab Trả hàng có nút TRẢ HÀNG riêng
    if (isBooking) return handleSaveBooking(confirmed, requestQr);
    if (isEditingBooking) return message.warning('Đang sửa đơn đặt: bấm "Lưu đơn đặt" (hoặc "Hủy sửa") trước khi thanh toán.');
    if (submitting) return;
    const error = validateAmounts(paid);
    if (error) return message.error(error);
    if (!canInvoice) return message.error('Vai trò của bạn chưa được phân quyền chức năng Bán hàng.');
    if (!warehouseId) return message.error('Chưa xác định chi nhánh làm việc. Vui lòng chọn chi nhánh ở góc trên.');
    if (tab.lines.length === 0) return message.warning('Hóa đơn chưa có hàng hóa.');
    if (lockBookingInvoice) {
      // Xử lý đơn đặt: dòng SL 0 = khách lần này chưa lấy (phần còn lại tách sang đơn chờ)
      if (!tab.lines.some((l) => l.quantity > 0)) return message.warning('Khách cần lấy ít nhất 1 mặt hàng.');
    } else if (tab.lines.some((l) => l.quantity <= 0)) return message.warning('Số lượng hàng hóa phải lớn hơn 0.');
    const notes = buildNotes();
    const clientRequestId = `${tab.id}-${tab.lines.length}-${subTotal}`;
    const notesLimit = 500 - ` [REQ:${clientRequestId}]`.length;
    if (notes.length > notesLimit)
      return message.warning(`Tổng ghi chú đơn, bảng giá và các dòng hàng không được vượt quá ${notesLimit} ký tự.`);
    // Tổng tiền lớn: báo ngay thay vì để máy chủ lỗi (nhận xét Hội đồng: đơn giá trị lớn không tạo được, không rõ lý do)
    const invoiceAmountError = documentAmountError(subTotal, 'hóa đơn');
    if (invoiceAmountError) return message.error(invoiceAmountError);
    if (isBookingInvoice) {
      // Hóa đơn từ đơn đặt: hàng ngoài đơn / đổi đơn vị / vượt SL đặt → sửa đơn đặt trước (máy chủ cũng chặn)
      const outside = tab.lines.find((l) => bookedQty(l.productId, l.rate ?? 1) <= 0);
      if (outside)
        return message.error(`Hàng ${outside.code} (${outside.uom}) không có trong đơn đặt ${tab.bookingCode ?? ''}. Vui lòng sửa đơn đặt hàng trước.`);
      const over = tab.lines.find((l) => takenQty(tab.lines, l.productId, l.rate ?? 1) > bookedQty(l.productId, l.rate ?? 1));
      if (over) return message.error(bookingLimitMessage(over.code, bookedQty(over.productId, over.rate ?? 1), over.uom));
    }
    if (!allowNegativeStock) {
      const over = tab.lines.find((l) => (qtyByProduct.get(l.productId) ?? 0) > l.stock);
      if (over) return message.error(`"${over.name}" không đủ tồn kho (tồn ${fmt(over.stock)}). Thiết lập hiện không cho bán âm kho.`);
    }
    const saleError = actualError(saleTime || vnMinute(), 'Thời gian bán hàng', tab.orderDate);
    if (saleError) return message.error(saleError);
    if (tab.warehouseId && tab.warehouseId !== warehouseId)
      return message.error('Hóa đơn của đơn đặt hàng phải xuất từ chi nhánh xử lý của đơn — hãy đổi chi nhánh làm việc.');
    if (!tab.customer && paid < dueNow) return message.error('Khách lẻ phải thanh toán đủ. Chọn khách hàng để ghi nợ phần còn thiếu.');
    if (requestQr) return openPaymentQr();

    // Hóa đơn từ đơn đặt: khách lấy ít hơn số đặt → hỏi tạo đơn chờ cho phần còn lại hay chỉ thanh toán
    if (tab.bookingId && tab.bookingItems && remainderChoice === undefined) {
      // So theo đơn vị cơ bản (đặt 2 túi, lấy 20 bịch = đủ); nếu cả hàng chỉ đặt 1 đơn vị thì hiện theo đơn vị đó
      const taken = new Map<number, number>();
      tab.lines.forEach((l) => taken.set(l.productId, (taken.get(l.productId) ?? 0) + l.quantity * (l.rate ?? 1)));
      const ordered = new Map<number, BookingShortageLine & { rate: number }>();
      tab.bookingItems.forEach((it) => {
        const rate = it.rate ?? 1;
        const cur = ordered.get(it.productId);
        if (cur && cur.rate === rate) cur.ordered += it.quantity;
        else if (cur) {
          // Đặt nhiều đơn vị khác nhau: quy hết về đơn vị cơ bản
          cur.ordered = cur.ordered * cur.rate + it.quantity * rate;
          cur.rate = 1;
          cur.unit = unitsOf(it.productId)[0]?.name ?? cur.unit;
        } else ordered.set(it.productId, { productId: it.productId, code: it.code, name: it.name, unit: it.unit, ordered: it.quantity, taken: 0, rate });
      });
      const short = [...ordered.values()]
        .map((x) => ({ ...x, taken: Math.min(x.ordered, (taken.get(x.productId) ?? 0) / x.rate) }))
        .filter((x) => x.taken < x.ordered);
      if (short.length > 0) {
        setShortage(short);
        return;
      }
    }
    // Hỏi xác nhận trước khi tạo hóa đơn; đi từ hộp "Khách lấy thiếu" thì đã chọn ở đó rồi, không hỏi lại
    if (!confirmed && remainderChoice === undefined) {
      setConfirmSubmit('INVOICE');
      return;
    }
    const createRemainderBooking = remainderChoice === true;

    const req: PosSaleRequest = {
      partnerId: tab.customer?.id ?? 0,
      warehouseId,
      paymentMethod: tab.payMethod,
      subTotal,
      discountType: tab.discountMode === 'PERCENT' ? 'PERCENT' : 'AMOUNT',
      discountValue: invoiceDiscountValue,
      discountAmount: orderDiscount,
      totalAmount: due,
      paidAmount: paid,
      notes,
      clientRequestId,
      orderDate: saleTime ? vnIso(saleTime) : undefined,
      bookingOrderId: tab.bookingId ?? undefined,
      createRemainderBooking,
      excessAction: excessToDebt ? 'RECORD_DEBT' : 'RETURN_CASH',
      items: tab.lines.filter((l) => !lockBookingInvoice || l.quantity > 0).map((l) => {
        const c = lineCalc(l);
        // Bán cao hơn đơn giá: gửi giá bán làm đơn giá gốc, không giảm giá (server không nhận giảm giá âm)
        const markup = c.disc < 0;
        return {
          productId: l.productId,
          quantity: l.quantity,
          unitId: l.unitId,
          unitName: l.unitName || undefined,
          originalPrice: markup ? c.sale : l.unitPrice,
          unitPrice: c.sale,
          discountType: l.discountMode === 'PERCENT' ? 'PERCENT' : 'AMOUNT',
          discountValue: markup ? 0 : l.discountValue,
          discountAmount: markup ? 0 : c.disc * l.quantity,
        };
      }),
    };

    setSubmitting(true);
    try {
      const res = await posService.submitSale(req);
      message.success(
        [
          `Đã thanh toán hóa đơn ${res.orderCode}`,
          tab.bookingCode ? ` (giao theo đơn ${tab.bookingCode})` : '',
          res.depositAmount ? `. Đã trừ ${fmt(res.depositAmount)} tiền khách trả trước` : '',
          res.debtPaymentAmount ? `. Đã trừ ${fmt(res.debtPaymentAmount)} vào nợ cũ` : '',
          res.creditAmount ? `. Đã tính ${fmt(res.creditAmount)} tiền thừa vào công nợ` : '',
          res.debtPaymentAmount || res.creditAmount ? `, dư nợ còn ${fmt(res.customerCurrentDebt ?? 0)}` : '',
          res.changeAmount > 0 ? `. Tiền thừa trả khách: ${fmt(res.changeAmount)}` : '',
          res.remainderBookingCode ? `. Đã tạo đơn chờ ${res.remainderBookingCode} cho phần khách chưa lấy` : '',
        ].join(''),
        res.remainderBookingCode ? 6 : undefined
      );
      setShortage(null);
      closeTab(tab.id);
      setReloadTick((t) => t + 1); // tồn kho thay đổi
      if (prefs.autoPrint) printAfterSale(res.orderId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Thanh toán không thành công.';
      if (tab.customer && isOverCreditLimitError(msg)) {
        // BR-12: vượt hạn mức → cho gửi yêu cầu duyệt.
        // `minLimit` là hạn mức tối thiểu do SERVER tính chính xác lúc chặn; chuyển tiếp nguyên
        // dạng chuỗi, không ép sang number (số rất lớn sẽ sai). Số dưới đây chỉ để hiển thị.
        setShortage(null);
        setCreditBlock({
          message: msg,
          expectedNewDebt: Math.max(0, dueNow - paid) + depositApplied,
          minLimitFromBlock: (err as ApiClientError)?.meta?.minLimit,
        });
      } else {
        message.error(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ── Phím tắt: F3 tìm hàng, F4 tìm khách, F9 thanh toán ──
  const checkoutRef = useRef(handleCheckout);
  useEffect(() => {
    checkoutRef.current = handleCheckout;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3') {
        e.preventDefault();
        productSearchRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        customerSearchRef.current?.focus();
      } else if (e.key === 'F9') {
        e.preventDefault();
        void checkoutRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const nowLocal = vnMinute(now);

  return (
    // Trang toàn màn hình kiểu form tạo phiếu (cùng bố cục màn Tạo chuyển hàng / Nhập hàng)
    <div className="h-screen w-full flex flex-col stockflow-brand-bg text-[13px] text-[#15171a] select-none overflow-hidden font-sans">
      {/* ═══ 1. THANH TRÊN — quay lại + tiêu đề + tìm hàng + tab hóa đơn + kho làm việc / người dùng ═══ */}
      <header className="min-h-12 shrink-0 bg-white border-b border-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-1.5 relative z-30">
        <div className="flex items-center gap-3 shrink-0">
          <Link
            href="/orders"
            className="p-1 rounded-[8px] text-[#677484] hover:text-[#15171a] hover:bg-[#f7f8f9] transition cursor-pointer"
            title="Quay lại danh sách hóa đơn"
          >
            <ArrowLeft size={18} className="stroke-[2.5]" />
          </Link>
          {/* Tiêu đề đổi theo loại tab đang mở, không cố định "Bán hàng" */}
          <span className="text-[20px] font-semibold text-[#15171a] tracking-tight whitespace-nowrap leading-[36px]">
            {isReturn ? 'Trả hàng' : isBooking ? 'Đặt hàng' : 'Bán hàng'}
          </span>
        </div>

        {/* Tìm hàng hóa */}
        <div ref={productBoxRef} className="relative w-[380px] max-w-full basis-[260px] grow sm:grow-0">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#677484] pointer-events-none" />
          <input
            ref={productSearchRef}
            value={productQuery}
            onChange={(e) => {
              setProductQuery(e.target.value);
              setProductDropdown(true);
              setProductActive(0);
            }}
            onFocus={() => productQuery && setProductDropdown(true)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setProductActive((i) => Math.min(i + 1, productMatches.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setProductActive((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter' && productMatches[productActive]) {
                e.preventDefault();
                pickMatch(productActive);
              } else if (e.key === 'Escape') setProductDropdown(false);
            }}
            placeholder={
              isReturn ? 'Tìm hàng trả (F3)' : lockBookingInvoice ? 'Chỉ thêm lại hàng có trong đơn đặt (F3)' : 'Tìm hàng hóa (F3)'
            }
            className="w-full h-8 pl-9 pr-3 rounded-full bg-[#f7f8f9] border border-slate-200 text-[13px] placeholder-[#677484] outline-none focus:border-[#0070f4] focus:bg-white transition"
          />
          {productDropdown && productQuery.trim() && (
            <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white rounded-xl shadow-[0_10px_30px_rgba(15,23,42,0.2)] border border-slate-200 max-h-[440px] overflow-y-auto divide-y divide-slate-100">
              {productMatches.length === 0 ? (
                <div className="p-4 text-center text-[13px] text-[#677484]">Không tìm thấy hàng hóa phù hợp</div>
              ) : (
                productMatches.map(({ key, p, unit }, idx) => (
                  <button
                    key={key}
                    type="button"
                    onMouseEnter={() => setProductActive(idx)}
                    onClick={() => pickMatch(idx)}
                    className={`w-full text-left px-3 py-2.5 flex items-center gap-3 cursor-pointer ${idx === productActive ? 'bg-[#eff6ff]' : 'bg-white'}`}
                  >
                    <ProductThumb src={p.imageUrl} alt={p.name} size={44} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-semibold truncate">
                        {p.name} <span className="font-normal text-[#0070f4]">{unit?.name ?? p.uom}</span>
                      </div>
                      <div className="text-[12px] text-[#677484]">
                        {unit?.code || p.code} • Giá bán: {fmt(unitPriceFor(p, unit))}
                      </div>
                      <div className="text-[12px] text-[#677484]">
                        Tồn:{' '}
                        <span className={p.stockQuantity > 0 ? 'text-[#16a34a] font-semibold' : ''}>
                          {fmtQty(p.stockQuantity / (unit?.rate ?? 1))}
                        </span>{' '}
                        • Khách
                        đặt: {fmt(reserved[p.productId] ?? 0)}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Tab hóa đơn */}
        <div className="flex-1 min-w-0 basis-[240px] flex items-center gap-1.5 overflow-x-auto">
          {tabs.map((t) => {
            const active = t.id === tab.id;
            const tabIsBooking = (t.kind ?? 'INVOICE') === 'BOOKING';
            // Tab gắn với đơn đặt (sửa đơn / hóa đơn giao hàng) không chuyển loại được
            const canSwitch = t.kind !== 'RETURN' && !t.bookingId && (tabIsBooking ? canInvoice : canBooking);
            return (
              <div
                key={t.id}
                onClick={() => setActiveTabId(t.id)}
                className={`relative h-8 shrink-0 pl-1.5 pr-2 flex items-center gap-1.5 rounded-[8px] border text-[13px] cursor-pointer transition ${
                  active
                    ? tabIsBooking
                      ? 'bg-[#fff7ed] border-[#f97316]/50 font-semibold'
                      : 'bg-[#e6f1fe] border-[#0070f4]/40 text-[#0070f4] font-semibold'
                    : 'bg-white border-slate-200 text-[#15171a] hover:border-[#0070f4]/50'
                }`}
              >
                <button
                  type="button"
                  disabled={!canSwitch}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTabId(t.id);
                    switchTabKind(t);
                  }}
                  title={canSwitch ? (tabIsBooking ? 'Chuyển sang hóa đơn' : 'Chuyển sang đặt hàng') : undefined}
                  className={`p-1 rounded-full ${canSwitch ? 'cursor-pointer hover:bg-black/5' : 'cursor-default'} ${
                    tabIsBooking ? 'text-[#f97316]' : t.kind === 'RETURN' ? 'text-[#677484]' : 'text-[#0070f4]'
                  }`}
                >
                  {t.kind === 'RETURN' ? <Undo2 size={14} /> : <ArrowLeftRight size={14} />}
                </button>
                <span className={tabIsBooking && active ? 'text-[#f97316]' : ''}>{t.name}</span>
                {t.lines.length > 0 && !active && <span className="text-[11px] text-[#677484]">({t.lines.length})</span>}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (
                      t.payosPaid &&
                      !window.confirm(
                        `${t.name} đã nhận ${fmt(t.payosPaid.amount)} qua payOS nhưng chưa lưu. Đóng sẽ mất đơn (tiền vẫn đã vào tài khoản). Vẫn đóng?`
                      )
                    )
                      return;
                    closeTab(t.id);
                  }}
                  className="p-0.5 rounded text-[#677484] hover:bg-black/5 hover:text-[#fb2c36] cursor-pointer"
                  title="Đóng hóa đơn"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          <div className="h-8 shrink-0 flex items-center rounded-[8px] border border-dashed border-slate-300 text-[#0070f4]">
            <button
              type="button"
              onClick={() => addTab()}
              className="h-full px-2 hover:bg-[#e6f1fe] rounded-[8px] cursor-pointer"
              title={defaultKind === 'BOOKING' ? 'Thêm đặt hàng mới' : 'Thêm hóa đơn mới'}
            >
              <PlusCircle size={18} />
            </button>
            {canInvoice && canBooking && (
              <button
                type="button"
                data-pos-menu
                onClick={openAddMenu}
                className="h-full px-1 hover:bg-[#e6f1fe] rounded-[8px] cursor-pointer"
                title="Thêm hóa đơn / đặt hàng"
              >
                <ChevronDown size={15} />
              </button>
            )}
          </div>
        </div>

        {/* Menu nổi của thanh tab */}
        {tabMenu && (
          <div
            data-pos-menu
            style={{ left: tabMenu.left, top: tabMenu.top }}
            className="fixed z-[60] min-w-44 bg-white rounded-lg shadow-[0_8px_24px_rgba(15,23,42,0.18)] border border-slate-200 py-1 text-[14px] text-[#15171a] whitespace-nowrap"
          >
            <button type="button" onClick={() => addTab('INVOICE')} className="w-full text-left px-4 py-2 hover:bg-[#eff6ff] cursor-pointer">
              Thêm hóa đơn
            </button>
            <button type="button" onClick={() => addTab('BOOKING')} className="w-full text-left px-4 py-2 hover:bg-[#eff6ff] cursor-pointer">
              Thêm đặt hàng
            </button>
          </div>
        )}

        {/* Bên phải: xử lý đặt hàng, trả hàng, menu hiển thị, kho làm việc + người dùng */}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canInvoice && (
            <button
              type="button"
              onClick={() => setPicker('booking')}
              className="inline-flex items-center gap-1.5 px-3 h-8 rounded-[8px] border border-slate-300 bg-white hover:bg-[#f7f8f9] hover:border-[#0070f4] text-[13px] font-medium cursor-pointer transition"
            >
              <ShoppingBag size={15} className="text-[#677484]" />
              <span>Xử lý đặt hàng</span>
            </button>
          )}
          {canReturn && (
            <button
              type="button"
              onClick={() => setPicker('return')}
              className="inline-flex items-center gap-1.5 px-3 h-8 rounded-[8px] border border-slate-300 bg-white hover:bg-[#f7f8f9] hover:border-[#0070f4] text-[13px] font-medium cursor-pointer transition"
            >
              <Undo2 size={15} className="text-[#677484]" />
              <span>Trả hàng</span>
            </button>
          )}
          <FormHeaderUserBar />
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="w-8 h-8 rounded-[8px] border border-slate-300 bg-white hover:bg-[#f7f8f9] hover:border-[#0070f4] text-[#677484] flex items-center justify-center cursor-pointer transition"
              title="Tùy chọn hiển thị"
            >
              <Menu size={16} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full mt-2 z-50 w-[320px] bg-white text-[#15171a] rounded-xl shadow-[0_10px_30px_rgba(15,23,42,0.2)] border border-slate-200 p-4 space-y-4">
                <div>
                  <div className="font-bold mb-3">Hiển thị</div>
                  <div className="grid grid-cols-2 gap-y-3 gap-x-4">
                    {(
                      [
                        ['image', 'Ảnh hàng hóa'],
                        ['code', 'Mã hàng'],
                        ['stock', 'Tồn kho'],
                        ['note', 'Ghi chú hàng hóa'],
                        ['autoPrint', 'In sau khi hoàn thành'],
                      ] as [keyof DisplayPrefs, string][]
                    ).map(([k, label]) => (
                      <label key={k} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefs[k]}
                          onChange={(e) => setPrefs((p) => ({ ...p, [k]: e.target.checked }))}
                          className="h-4 w-4 accent-[#0070f4] cursor-pointer"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-200 text-[13px] space-y-1">
                  <div className="text-[#677484]">
                    Chi nhánh: <strong className="text-[#15171a]">{activeWarehouse?.name}</strong>
                  </div>
                  <Link href="/orders" className="block py-1.5 text-[#0070f4] hover:underline">
                    Danh sách hóa đơn
                  </Link>
                  {canBooking && (
                    <Link href="/sales-booking" className="block py-1.5 text-[#0070f4] hover:underline">
                      Danh sách đặt hàng
                    </Link>
                  )}
                  <Link href="/products" className="block py-1.5 text-[#0070f4] hover:underline">
                    Về trang quản lý
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ═══ 2. NỘI DUNG ═══ */}
      {isReturn ? (
        <ReturnTabView
          tab={tab}
          userName={userName}
          canReturn={canReturn}
          warehouseId={warehouseId}
          onChange={updateTab}
          onDone={() => {
            closeTab(tab.id);
            setReloadTick((n) => n + 1);
          }}
        />
      ) : (
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* ── Bên trái: bảng hàng hóa sát mép (tiêu đề cột xanh nhạt như màn Chuyển hàng / Nhập hàng) ── */}
        <div className="flex-1 min-w-0 flex flex-col bg-white overflow-hidden">
          <div className="shrink-0 h-10 px-4 flex items-center gap-3 bg-[#e8f2ff] border-b border-slate-200 text-[13px] font-semibold text-[#15171a]">
            <span className="w-5 text-center">STT</span>
            <span className="w-[18px] shrink-0" />
            {prefs.image && <span className="w-12 shrink-0" />}
            {prefs.code && <span className="w-24 shrink-0">Mã hàng</span>}
            <span className="flex-1 min-w-[110px]">Tên hàng</span>
            <span className="w-[84px] shrink-0 text-center">ĐVT</span>
            <span className="w-[200px] shrink-0 text-center">Số lượng</span>
            <span className="w-28 shrink-0 text-right">Đơn giá</span>
            <span className="w-44 shrink-0 text-right">Thành tiền</span>
            <span className="w-[26px] shrink-0" />
          </div>
          {lockBookingInvoice && (
            // Hóa đơn từ đơn đặt: nói rõ phần nào bị khoá và muốn đổi thì làm ở đâu
            <div className="shrink-0 mx-4 mt-2 px-3 py-1.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] text-[12px] text-[#1e3a8a] flex items-start gap-2">
              <Info size={14} className="shrink-0 mt-0.5 text-[#0071BA]" />
              <span className="flex-1">
                Hóa đơn giao đơn đặt <b>{tab.bookingCode}</b>: chỉ giao hàng có trong đơn, đúng đơn vị và giá đã đặt, số lượng không vượt số đặt.
                Mặt hàng khách chưa lấy thì để <b>số lượng 0</b>, phần còn lại tách sang đơn chờ. Cần đổi khách, thêm hàng, đổi giá hoặc giao nhiều hơn: bấm <b>Sửa đơn đặt</b>, lưu lại rồi thanh toán.
              </span>
              {canBooking && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingBookingTabId(tab.id);
                    updateTab({ paid: null });
                  }}
                  className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[#0071BA] bg-white text-[#0071BA] font-semibold hover:bg-[#e8f2ff] cursor-pointer"
                >
                  <Pencil size={13} /> Sửa đơn đặt
                </button>
              )}
            </div>
          )}
          {isEditingBooking && (
            // Đang sửa đơn đặt ngay trong tab hóa đơn: phải lưu (xác nhận) rồi mới thanh toán
            <div className="shrink-0 mx-4 mt-2 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-[12px] text-amber-900 flex items-start gap-2">
              <TriangleAlert size={14} className="shrink-0 mt-0.5 text-amber-600" />
              <span className="flex-1">
                Đang sửa đơn đặt <b>{tab.bookingCode}</b>: đổi khách hàng, thêm / xóa hàng, sửa số lượng, đơn vị, đơn giá, giảm giá. Bấm{' '}
                <b>Lưu đơn đặt</b> để lưu và xác nhận (tiền nhập ở ô <b>Khách trả trước</b> được ghi nhận vào đơn); sau đó mới Thanh toán được.
              </span>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCancelBookingEdits}
                className="shrink-0 h-7 px-2.5 rounded-md border border-slate-300 bg-white text-[#15171a] font-semibold hover:bg-[#f7f8f9] cursor-pointer disabled:opacity-50"
              >
                Hủy sửa
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSaveBookingEdits()}
                className="shrink-0 h-7 px-2.5 rounded-md bg-[#0071BA] text-white font-semibold hover:bg-[#005a94] cursor-pointer disabled:opacity-50"
              >
                Lưu đơn đặt
              </button>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
            {tab.lines.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center px-6 text-center">
                <div className="w-16 h-16 rounded-full bg-[#e6f1fe] text-[#0070f4] flex items-center justify-center">
                  <Search size={30} strokeWidth={1.8} />
                </div>
                <p className="mt-4 text-[16px] font-semibold">
                  Chưa có hàng trong {isBooking ? 'đơn đặt hàng' : 'hóa đơn'}
                </p>
                <p className="mt-1 text-[13px] text-[#677484]">Tìm hàng hóa ở ô phía trên để thêm vào giỏ</p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[12px] text-[#677484]">
                  {[
                    ['F3', 'Tìm hàng'],
                    ['F4', 'Tìm khách'],
                    ['F9', isBooking ? 'Đặt hàng' : 'Thanh toán'],
                  ].map(([key, label]) => (
                    <span key={key} className="inline-flex items-center gap-1.5">
                      <kbd className="min-w-7 h-6 px-1.5 rounded-md border border-slate-300 border-b-2 bg-white text-[11px] font-semibold text-[#15171a] inline-flex items-center justify-center">
                        {key}
                      </kbd>
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              tab.lines.map((l, idx) => {
                const c = lineCalc(l);
                // Đặt hàng không trừ kho → không chặn theo tồn
                const overStock = !isBooking && !allowNegativeStock && (qtyByProduct.get(l.productId) ?? 0) > l.stock;
                const overMaxQty = l.quantity > MAX_QUANTITY;
                const firstOfProduct = tab.lines.findIndex((x) => x.productId === l.productId) === idx;
                const missingBase = firstOfProduct ? bookingShortage.get(l.productId) ?? 0 : 0;
                const active = pricePopoverKey === l.key;
                return (
                  <div
                    key={l.key}
                    className={`px-4 py-2.5 border-b border-slate-100 border-l-2 transition-colors ${
                      active ? 'bg-[#eff6ff] border-l-[#0070f4]' : 'border-l-transparent hover:bg-[#f7faff]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-5 text-center text-[#677484]">{idx + 1}</span>
                      {lockBookingInvoice ? (
                        // Xử lý đơn đặt: không xóa mặt hàng (giống nhập hàng theo phiếu đặt) — khách chưa lấy thì để SL 0
                        <span className="w-[18px] shrink-0" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => updateTab((t) => ({ lines: t.lines.filter((x) => x.key !== l.key), paid: resetPaid(t) }))}
                          className="text-[#94a3b8] hover:text-[#fb2c36] cursor-pointer shrink-0"
                          title="Xóa hàng"
                        >
                          <Trash2 size={18} />
                        </button>
                      )}
                      {prefs.image && <ProductThumb src={l.imageUrl} alt={l.name} size={48} />}
                      {prefs.code && (
                        <span className="w-24 shrink-0 truncate text-[13px]">
                          <ProductCodeLink code={l.code} productId={l.productId} />
                        </span>
                      )}
                      <div className="flex-1 min-w-[110px] flex items-center gap-2">
                        <span className="line-clamp-2 font-medium" title={l.name}>{l.name}</span>
                        <span title={`${l.code} • ${l.name}`}>
                          <Info size={15} className="text-[#94a3b8] shrink-0" />
                        </span>
                        {missingBase > 0 && (
                          // Cảnh báo thiếu hàng (đặt hàng vẫn lưu được) — hiện ở dòng đầu của mặt hàng
                          <Tag
                            color="orange"
                            className="!m-0 shrink-0"
                            title={`Tồn khả dụng không đủ cho đơn này (đã trừ hàng khách đặt ở các đơn khác). Thiếu ${fmtQty(missingBase)} theo đơn vị cơ bản.`}
                          >
                            Thiếu {fmtQty(missingBase / (l.rate ?? 1))} {l.uom}
                          </Tag>
                        )}
                      </div>
                      <span className="w-[84px] shrink-0 flex justify-center">
                        {(() => {
                          // Hàng có đơn vị quy đổi: chọn đơn vị bán (bịch / túi); trả hàng giữ đơn vị đã bán;
                          // hóa đơn từ đơn đặt giữ đơn vị đã đặt (đổi đơn vị thì sửa đơn đặt)
                          const units = unitsOf(l.productId);
                          return units.length > 1 && tab.kind !== 'RETURN' && !lockBookingInvoice ? (
                            <select
                              value={l.unitName ?? units[0].name}
                              onChange={(e) => changeLineUnit(l, e.target.value)}
                              className="max-w-full truncate px-1.5 py-0.5 rounded bg-[#e6f1fe] text-[#0070f4] text-[13px] border-0 outline-none cursor-pointer"
                              title="Đổi đơn vị bán"
                            >
                              {units.map((u) => (
                                <option key={u.name} value={u.name}>
                                  {u.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="max-w-full truncate px-2 py-0.5 rounded bg-[#e6f1fe] text-[#0070f4] text-[13px]" title={l.uom}>
                              {l.uom}
                            </span>
                          );
                        })()}
                      </span>

                      {/* Số lượng ± (rê chuột xem tồn / đặt) */}
                      <div className="relative group w-[200px] shrink-0 flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLineQty(l, Math.max(lockBookingInvoice ? 0 : 1, l.quantity - 1))}
                          className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center cursor-pointer"
                        >
                          <Minus size={15} />
                        </button>
                        <CartQtyInput
                          value={l.quantity}
                          onChange={(v) => setLineQty(l, v)}
                          overStock={overStock}
                          overMaxQty={overMaxQty}
                          title={overMaxQty ? `Số lượng không được vượt quá ${MAX_QUANTITY.toLocaleString('vi-VN')}` : undefined}
                        />
                        <button
                          type="button"
                          onClick={() => setLineQty(l, l.quantity + 1)}
                          className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center cursor-pointer"
                        >
                          <Plus size={15} />
                        </button>
                        {prefs.stock && (
                          <div className="hidden group-hover:block absolute left-1/2 -translate-x-1/2 top-full mt-2 z-30 bg-white rounded-lg shadow-lg border border-slate-200 px-4 py-2 text-[13px] whitespace-nowrap">
                            {/* Tồn theo đơn vị đang chọn (100 bịch = 10 túi) */}
                            <div>
                              Tồn: {fmtQty(l.stock / (l.rate ?? 1))} {l.uom}
                            </div>
                            <div>Khách đặt: {fmt(reserved[l.productId] ?? 0)}</div>
                            {isBookingInvoice && (
                              <div>
                                Đơn {tab.bookingCode} đặt: {fmtQty(bookedQty(l.productId, l.rate ?? 1))} {l.uom}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Đơn giá / giá bán (bấm để giảm giá) */}
                      <div className="relative w-28 shrink-0 text-right">
                        {lockBookingInvoice ? (
                          // Hóa đơn từ đơn đặt: giá theo đơn đặt, không sửa ở đây (muốn đổi giá thì sửa đơn đặt)
                          <span
                            className="block w-full text-right py-0.5 text-[#15171a]"
                            title={`Giá theo đơn đặt ${tab.bookingCode ?? ''}. Muốn đổi giá, vui lòng sửa đơn đặt hàng trước.`}
                          >
                            {fmt(c.sale)}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPricePopoverKey((k) => (k === l.key ? null : l.key))}
                            className="w-full text-right border-b border-slate-300 hover:border-[#0070f4] py-0.5 cursor-pointer"
                          >
                            {fmt(c.sale)}
                          </button>
                        )}
                        {c.disc > 0 && <div className="text-[13px] text-[#fb2c36] mt-0.5">- {fmt(c.disc)}</div>}
                        {pricePopoverKey === l.key && (
                          <DiscountPopover
                            base={l.unitPrice}
                            baseLabel="Đơn giá"
                            editableBase={(v) => updateLine(l.key, { unitPrice: v })}
                            mode={l.discountMode}
                            value={l.discountValue}
                            resultLabel="Giá bán"
                            costPrice={products.find((x) => x.productId === l.productId)?.costPrice ?? 0}
                            onChange={(mode, value) => updateLine(l.key, { discountMode: mode, discountValue: value })}
                            onClose={() => setPricePopoverKey(null)}
                          />
                        )}
                      </div>

                      <span className="w-44 shrink-0 text-right font-bold tabular-nums" title={formatMoneyFull(c.total)}>{fmt(c.total)}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const p = products.find((x) => x.productId === l.productId);
                          if (p) addProduct(p, true, p.units.find((u) => u.name === l.unitName));
                        }}
                        className="w-[26px] shrink-0 p-1 rounded text-[#677484] hover:bg-slate-100 hover:text-[#0070f4] cursor-pointer"
                        title="Thêm dòng cho hàng này"
                      >
                        <Plus size={18} />
                      </button>
                    </div>
                    {prefs.note && (
                      <div className={`mt-1 ${prefs.image ? 'pl-[160px]' : 'pl-[60px]'}`}>
                        <LimitedText as="input"
                          value={l.note}
                          onChange={(e) => updateLine(l.key, { note: e.target.value })}
                          placeholder="Ghi chú..."
                          className="w-80 max-w-full text-[13px] text-[#677484] placeholder-[#94a3b8] bg-transparent outline-none border-b border-transparent focus:border-slate-300"
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Chân giỏ hàng: ghi chú đơn + tổng số lượng */}
          <div className="shrink-0 border-t border-slate-200 bg-[#fafbfc] px-4 min-h-12 py-1 flex items-center gap-2">
            <Pencil size={16} className="text-[#677484] shrink-0" />
            <LimitedText as="input" wrapperClassName="flex-1"
              value={tab.notes}
              onChange={(e) => updateTab({ notes: e.target.value })}
              placeholder="Ghi chú đơn hàng"
              className="w-full min-w-0 bg-transparent outline-none placeholder-[#94a3b8]"
            />
            {tab.lines.length > 0 && (
              <span className="shrink-0 text-[13px] text-[#677484]">
                {tab.lines.length} dòng • SL <b className="text-[#15171a]">{fmt(totalQty)}</b>
              </span>
            )}
          </div>
        </div>

        {/* ── Bên phải: khách hàng & thanh toán ── */}
        <aside className="w-[400px] max-w-[34vw] shrink-0 bg-white border-l border-slate-200 flex flex-col p-4 text-[14px]">
          {/* Người bán + thời gian */}
          <div className="flex items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#f1f3f6] text-[14px] min-w-0 max-w-[45%] whitespace-nowrap"
              title={userName}
            >
              <CircleUserRound size={16} className="text-[#677484] shrink-0" />
              <span className="truncate">{userName}</span>
              <ChevronDown size={14} className="text-[#677484] shrink-0" />
            </span>
            {/* Sửa đơn đặt hàng: hiện thời gian đặt của đơn (không đổi được); còn lại: thời gian bán / đặt */}
            <BusinessTimeInput label={isBooking ? 'Thời gian đặt hàng' : 'Thời gian bán hàng'} earliest={isBookingInvoice ? tab.orderDate : undefined}
              value={isBooking && tab.bookingId && tab.orderDate ? tab.orderDate : saleTime ?? nowLocal}
              disabled={isBooking && !!tab.bookingId}
              onChange={(e) => updateTab({ saleTime: e.target.value || null })}
              title={isBooking ? "Thời gian đặt hàng" : "Thời gian bán hàng"}
              className="h-8 px-2 rounded-lg border border-slate-300 text-[14px] text-[#15171a] outline-none focus:border-[#0070f4] disabled:bg-[#f7f8f9] disabled:text-[#677484] disabled:cursor-not-allowed cursor-pointer"
            />
          </div>

          {/* Khách hàng + bảng giá */}
          <div className="mt-3 flex items-start gap-2">
            <div ref={customerBoxRef} className="relative flex-1 min-w-0">
              {tab.customer ? (
                <>
                <div className="h-9 px-3 rounded-lg bg-[#e6f1fe] flex items-center gap-2 min-w-0">
                  <span className="min-w-0 text-[#0070f4] font-semibold truncate">{tab.customer.name}</span>
                  <span className="text-[12px] text-[#677484] shrink-0">{tab.customer.phone}</span>
                  {/* Hóa đơn: xem hạn mức còn lại và các yêu cầu vượt hạn mức đã gửi (UC-27) */}
                  {!isBooking && (
                    <Tooltip
                      placement="bottom"
                      title={
                        <div className="text-[12px] leading-5">
                          {tab.customer.creditLimit > 0 ? (
                            <>
                              <div>Hạn mức: {fmt(tab.customer.creditLimit)}</div>
                              <div>Dư nợ: {fmt(tab.customer.currentDebt)}</div>
                              <div className="font-semibold">
                                Còn lại: {fmt(Math.max(0, tab.customer.creditLimit - tab.customer.currentDebt))}
                              </div>
                            </>
                          ) : (
                            <div>Khách chưa được thiết lập hạn mức</div>
                          )}
                          {tab.customer.debtWarning && (
                            <div className="text-[#fbbf24] font-semibold">Cảnh báo: {tab.customer.debtWarning}</div>
                          )}
                          <div className="opacity-70">Bấm để xem yêu cầu hạn mức của tôi</div>
                        </div>
                      }
                    >
                      <button
                        type="button"
                        onClick={() => setMyCreditOpen(true)}
                        aria-label="Hạn mức còn lại"
                        className={`ml-auto shrink-0 inline-flex items-center justify-center h-6 w-6 rounded-full cursor-pointer ${
                          tab.customer.debtWarning ? 'text-[#f59e0b] hover:bg-black/5' : 'text-[#0071BA] hover:bg-black/5'
                        }`}
                      >
                        <CircleAlert size={15} />
                      </button>
                    </Tooltip>
                  )}
                  {/* Tab gắn với đơn đặt: khách hàng cố định theo đơn */}
                  {(!tab.bookingId || isEditingBooking) && (
                    <button
                      type="button"
                      onClick={() => selectCustomer(null)}
                      className={`${isBooking ? 'ml-auto' : ''} shrink-0 p-0.5 rounded hover:bg-black/5 cursor-pointer`}
                      title="Bỏ chọn khách hàng"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
                {/* Dư nợ hiện tại của khách: hiện bên dưới ô khách hàng */}
                {tab.customer.currentDebt > 0 && (
                  <span className="mt-1 inline-block px-1.5 py-0.5 rounded bg-[#fef2f2] text-[12px] text-[#fb2c36]">
                    Nợ: {fmt(tab.customer.currentDebt)}
                  </span>
                )}
                </>
              ) : (
                <>
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#677484]" />
                  <input
                    ref={customerSearchRef}
                    value={customerQuery}
                    onChange={(e) => {
                      setCustomerQuery(e.target.value);
                      setCustomerDropdown(true);
                    }}
                    onFocus={() => setCustomerDropdown(true)}
                    placeholder="Tìm khách hàng (F4)"
                    className="w-full h-9 pl-9 pr-9 rounded-lg bg-[#f1f3f6] outline-none focus:bg-white focus:ring-1 focus:ring-[#0070f4]"
                  />
                  <button
                    type="button"
                    onClick={() => setCustomerFormOpen(true)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-black/5 cursor-pointer"
                    title="Thêm khách hàng mới"
                  >
                    <UserPlus size={17} />
                  </button>
                  {customerDropdown && customerQuery.trim() && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white rounded-xl shadow-[0_10px_30px_rgba(15,23,42,0.2)] border border-slate-200 max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {customerItems.length === 0 ? (
                        <div className="p-3 text-center text-[13px] text-[#677484]">Không tìm thấy khách hàng</div>
                      ) : (
                        customerItems.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => selectCustomer(c)}
                            className="w-full text-left px-3 py-2 hover:bg-[#eff6ff] cursor-pointer"
                          >
                            <div className="font-semibold">{c.name}</div>
                            <div className="text-[12px] text-[#677484]">
                              {c.code} • {c.phone || '—'} {c.currentDebt > 0 && <span className="text-[#fb2c36]">• Nợ: {fmt(c.currentDebt)}</span>}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="relative shrink-0">
              <select
                value={priceBookId ?? ''}
                onChange={(e) => changePriceBook(Number(e.target.value))}
                className="h-9 pl-3 pr-8 rounded-lg bg-[#f1f3f6] outline-none appearance-none cursor-pointer max-w-[170px] truncate"
              >
                {/* Chỉ bảng giá áp dụng cho chi nhánh + khách đang chọn; bảng giá riêng của khách có đánh dấu ★ */}
                {selectableBooks.map((p) => (
                  <option key={p.priceBookId} value={p.priceBookId}>
                    {p.scopeCustomerType === 'SPECIFIC' ? `★ ${p.priceBookName}` : p.priceBookName}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#677484] pointer-events-none" />
            </div>
          </div>

          {/* Tổng tiền */}
          <div className="mt-4 pt-4 border-t border-dashed border-slate-200 space-y-3.5 text-[15px]">
            <div className="flex items-center justify-between">
              <span>
                Tổng tiền hàng <span className="ml-8 text-[#677484]">{fmt(totalQty)}</span>
              </span>
              <span title={formatMoneyFull(subTotal)}>{fmt(subTotal)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Giảm giá</span>
              <div className="relative w-36">
                <button
                  type="button"
                  // Hóa đơn từ đơn đặt: giảm giá hóa đơn theo đơn đặt, không sửa ở đây
                  disabled={lockBookingInvoice}
                  title={lockBookingInvoice ? `Giảm giá theo đơn đặt ${tab.bookingCode ?? ''}` : undefined}
                  onClick={() => setOrderDiscountOpen((v) => !v)}
                  className="w-full text-right border-b border-slate-300 hover:border-[#0070f4] py-0.5 cursor-pointer disabled:cursor-default disabled:border-transparent disabled:hover:border-transparent"
                >
                  {fmt(orderDiscount)}
                  {tab.discountMode === 'PERCENT' && tab.discountValue > 0 && (
                    <span className="ml-1 text-[12px] text-[#677484]">({tab.discountValue}%)</span>
                  )}
                </button>
                {orderDiscountOpen && (
                  <DiscountPopover
                    base={subTotal}
                    baseLabel="Tổng tiền hàng"
                    mode={tab.discountMode}
                    value={tab.discountValue}
                    onChange={(mode, value) => updateTab((t) => ({ discountMode: mode, discountValue: value, paid: resetPaid(t) }))}
                    onClose={() => setOrderDiscountOpen(false)}
                  />
                )}
              </div>
            </div>
            {!isBooking && tab.bookingId && (
              <div className="flex items-center justify-between">
                <span>
                  Khách đã trả trước <span className="text-[13px] text-[#677484]">({tab.bookingCode})</span>
                </span>
                <span>{fmt(depositApplied)}</span>
              </div>
            )}
            <div className="-mx-1 px-3 py-2.5 rounded-lg bg-[#eff6ff] flex items-center justify-between font-bold">
              <span>Khách cần trả</span>
              <span className="text-[22px] text-[#0070f4]">{fmt(isBooking ? due : dueNow)}</span>
            </div>
            {isBooking && (tab.bookingPaid ?? 0) > 0 && (
              <div className="flex items-center justify-between">
                <span>Khách đã trả</span>
                <span>{fmt(tab.bookingPaid ?? 0)}</span>
              </div>
            )}
            <div className="flex items-center justify-between font-bold">
              <span>
                {isBooking
                  ? tab.bookingId ? 'Khách trả thêm' : 'Khách trả trước'
                  : isEditingBooking
                    ? 'Khách trả trước (ghi vào đơn đặt)'
                    : 'Khách thanh toán'}
              </span>
              <div className="w-36">
                {tab.payosPaid ? (
                  // Đã thu qua payOS: số tiền do payOS xác nhận, không sửa tay
                  <div className="text-right text-[18px] font-semibold text-[#16a34a]" title="Số tiền payOS đã xác nhận">
                    {fmt(paid)}
                  </div>
                ) : (
                  <MoneyInput
                    value={paid}
                    onChange={(v) => updateTab({ paid: v })}
                    max={MAX_PAYMENT_AMOUNT}
                    blockOnExceed
                    errorMessage={`Tiền khách trả không được vượt quá ${MAX_PAYMENT_AMOUNT.toLocaleString('vi-VN')} VNĐ.`}
                    className="text-[18px] font-semibold"
                  />
                )}
              </div>
            </div>

            {/* Phương thức thanh toán — nút chọn (vẫn là radio để dùng được bằng bàn phím) */}
            <div className="grid grid-cols-2 gap-2 pt-1 text-[14px]">
              {PAY_METHODS.map((m) => {
                const selected = tab.payMethod === m.value;
                return (
                  <label
                    key={m.value}
                    className={`h-10 rounded-lg border flex items-center justify-center gap-2 cursor-pointer transition ${
                      selected
                        ? 'border-[#0070f4] bg-[#eff6ff] text-[#0070f4] font-semibold'
                        : 'border-slate-300 text-[#15171a] hover:border-[#0070f4]/60'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`pay-${tab.id}`}
                      checked={selected}
                      disabled={!!tab.payosPaid}
                      onChange={() => updateTab({ payMethod: m.value })}
                      className="h-4 w-4 accent-[#0070f4] cursor-pointer"
                    />
                    {m.label}
                  </label>
                );
              })}
            </div>

            {tab.payMethod === 'VIETQR' && (
              <div className="rounded-xl bg-[#f7f8fa] px-4 py-4 text-center text-[14px] text-[#677484] space-y-2.5">
                {tab.payosPaid ? (
                  <div className="text-[#16a34a] font-semibold">
                    ✓ payOS đã xác nhận nhận {fmt(tab.payosPaid.amount)}
                    <div className="text-[12px] font-normal text-[#677484]">Mã đơn payOS {tab.payosPaid.orderCode}</div>
                  </div>
                ) : (
                  <div className="text-[13px]">Tạo mã QR payOS cho khách quét — tiền được điền tự động khi payOS xác nhận.</div>
                )}
                {tab.payosPaid ? (
                  // Đơn đã thu tiền qua payOS: không cho tạo thêm QR (backend cũng chặn theo mã đơn)
                  <div className="text-[12px]">
                    Đơn đã thanh toán — không tạo thêm QR. Bấm <b>{isBooking ? 'ĐẶT HÀNG' : 'THANH TOÁN'}</b> để hoàn tất.
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={submitting || payosAmount <= 0 || tab.lines.length === 0}
                      onClick={() => void handleCheckout(undefined, false, true)}
                      className="w-full h-10 rounded-lg bg-[#0070f4] hover:bg-[#005ac3] text-white text-[14px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <QrCode size={16} /> Tạo QR thanh toán · {fmt(payosAmount)}
                    </button>
                    <div className="text-[12px]">
                      Hoặc ghi nhận thủ công số tiền khách đã chuyển ở ô {isBooking ? (tab.bookingId ? 'Khách trả thêm' : 'Khách trả trước') : 'Khách thanh toán'}.
                    </div>
                  </>
                )}
              </div>
            )}

            {isBooking ? (
              <>
                <div className="flex items-center justify-between">
                  <span>{bookingPaidTotal > due ? 'Tiền trả trước vượt giá trị đơn' : 'Còn phải thanh toán'}</span>
                  <span className={`font-semibold ${bookingPaidTotal > due ? 'text-[#fb2c36]' : ''}`}>
                    {fmt(Math.abs(due - bookingPaidTotal))}
                  </span>
                </div>
                {/* Thời gian giao hàng dự kiến */}
                <div className="flex items-center justify-between gap-3">
                  <span>Thời gian giao hàng</span>
                  <BusinessTimeInput label="Thời gian giao hàng" mode="delivery" original={tab.originalDeliveryDate} earliest={tab.bookingId ? tab.orderDate : saleTime}
                    value={tab.deliveryDate ?? ''}
                    onChange={(e) => updateTab({ deliveryDate: e.target.value || null })}
                    className="h-8 px-2 rounded-lg border border-slate-300 text-[14px] text-[#15171a] outline-none focus:border-[#0070f4] cursor-pointer"
                  />
                </div>
              </>
            ) : (
              <>
                {/* Đang sửa đơn đặt: ô tiền là tiền trả trước ghi vào đơn → không hiện tiền thừa / công nợ của hóa đơn */}
                {change > 0 && !canExcessToDebt && !isEditingBooking && (
                  <div className="flex items-center justify-between">
                    <span>Tiền thừa trả khách</span>
                    <span className="font-semibold">{fmt(change)}</span>
                  </div>
                )}
                {/* Khách (đã chọn khách) trả thừa → chọn trả lại tiền thừa hoặc tính vào công nợ */}
                {canExcessToDebt && (
                  <div className="space-y-2.5">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`excess-${tab.id}`}
                          checked={!excessToDebt}
                          onChange={() => updateTab({ excessToDebt: false })}
                          className="h-[18px] w-[18px] accent-[#0070f4] cursor-pointer"
                        />
                        Tiền thừa trả khách
                      </span>
                      <span className={excessToDebt ? 'text-[#677484]' : 'font-semibold'}>{fmt(change)}</span>
                    </label>
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`excess-${tab.id}`}
                          checked={excessToDebt}
                          onChange={() => updateTab({ excessToDebt: true })}
                          className="h-[18px] w-[18px] accent-[#0070f4] cursor-pointer"
                        />
                        Tính vào công nợ
                      </span>
                      {oldDebt > 0 && <span className="text-[13px] text-[#677484]">Nợ cũ {fmt(oldDebt)}</span>}
                    </label>
                    {excessToDebt && (
                      <div className="rounded-lg bg-[#f7f8fa] px-3 py-2 text-[13px] space-y-1">
                        {debtPayment > 0 && (
                          <div className="flex justify-between">
                            <span className="text-[#677484]">Trừ vào nợ cũ</span>
                            <span className="font-semibold text-[#16a34a]">{fmt(debtPayment)}</span>
                          </div>
                        )}
                        {excessCredit > 0 && (
                          <div className="flex justify-between">
                            <span className="text-[#677484]">Khách trả trước cho lần sau</span>
                            <span className="font-semibold text-[#16a34a]">{fmt(excessCredit)}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-[#677484]">Dư nợ sau thanh toán</span>
                          <span className="font-semibold">{debtAfterExcess < 0 ? `- ${fmt(-debtAfterExcess)}` : fmt(debtAfterExcess)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {change < 0 && !isEditingBooking && (
                  <div className="flex items-center justify-between">
                    <span>{tab.customer ? 'Tính vào công nợ' : 'Còn thiếu'}</span>
                    {/* Khoản khách còn nợ: hiện dấu trừ cho cùng kiểu với tab Đặt hàng */}
                    <span className="font-semibold text-[#fb2c36]">- {fmt(-change)}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Thanh toán */}
          <button
            type="button"
            onClick={() => void handleCheckout()}
            disabled={submitting || isEditingBooking || (isBooking ? !canBooking : !canInvoice)}
            title={isBooking ? (canBooking ? undefined : 'Chưa được phân quyền Đặt hàng') : canInvoice ? 'F9' : 'Chưa được phân quyền Bán hàng'}
            className="mt-auto pt-0 h-14 rounded-xl bg-[#0070f4] hover:bg-[#005ac3] active:bg-[#004fa8] text-white text-[17px] font-bold tracking-wide flex items-center justify-center gap-2 shadow-[0_6px_16px_-6px_rgba(0,112,244,0.6)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed disabled:shadow-none"
          >
            {submitting ? <RefreshCw size={18} className="animate-spin" /> : <Check size={18} className="hidden" />}
            {isBooking ? (tab.bookingId ? 'LƯU ĐƠN ĐẶT HÀNG' : 'ĐẶT HÀNG') : 'THANH TOÁN'}
            <span className="ml-1 px-1.5 rounded bg-white/20 text-[11px] font-semibold tracking-normal">F9</span>
          </button>
        </aside>
      </div>
      )}

      {picker === 'return' && (
        <PickInvoiceDialog
          warehouseId={warehouseId}
          onClose={() => setPicker(null)}
          onSelect={(id) => {
            setPicker(null);
            openReturnTab(id);
          }}
          onQuickReturn={() => {
            const t = quickReturnTab(nextTabNumber(tabs, 'RETURN'));
            setTabs((prev) => [...prev, t]);
            setActiveTabId(t.id);
            setPicker(null);
          }}
        />
      )}
      {confirmSubmit && (
        <ConfirmActionDialog
          title={
            confirmSubmit === 'BOOKING_EDIT'
              ? `Lưu thay đổi đơn đặt ${tab.bookingCode ?? ''}`
              : confirmSubmit === 'BOOKING'
              ? tab.bookingId ? `Lưu đơn đặt hàng ${tab.bookingCode ?? ''}` : 'Xác nhận đặt hàng'
              : 'Xác nhận thanh toán'
          }
          confirmText={
            confirmSubmit === 'BOOKING_EDIT'
              ? 'Lưu đơn đặt'
              : confirmSubmit === 'BOOKING'
              ? bookingShortage.size > 0 ? 'Vẫn lưu đơn đặt' : tab.bookingId ? 'Lưu đơn' : 'Đặt hàng'
              : 'Thanh toán'
          }
          cancelText={confirmSubmit === 'BOOKING' && bookingShortage.size > 0 ? 'Quay lại sửa' : undefined}
          onCancel={() => setConfirmSubmit(null)}
          onConfirm={() => {
            const kind = confirmSubmit;
            setConfirmSubmit(null);
            if (kind === 'BOOKING_EDIT') void handleSaveBookingEdits(true);
            else if (kind === 'BOOKING') void handleSaveBooking(true);
            else void handleCheckout(undefined, true);
          }}
        >
          {confirmSubmit === 'BOOKING_EDIT'
            ? `Thay đổi (khách hàng, hàng hóa, số lượng, đơn vị, đơn giá, giảm giá) sẽ được lưu vào đơn đặt.${paid > 0 ? ` Ghi nhận khách trả trước ${fmt(paid)}.` : ''} Sau khi lưu, hóa đơn nạp lại theo đơn đặt mới để thanh toán.`
            : confirmSubmit === 'BOOKING' && bookingShortage.size > 0
            ? (
                // Cảnh báo, không chặn: đơn vẫn lưu ở trạng thái Phiếu tạm; Quản lý tự xem xét phần thiếu
                <>
                  <p className="mb-2">Tồn khả dụng tại chi nhánh không đủ cho các hàng sau (đã trừ hàng khách đặt ở các đơn khác):</p>
                  <ul className="mb-2 max-h-48 overflow-y-auto border border-slate-100 rounded">
                    {Array.from(bookingShortage).map(([productId, missingBase]) => {
                      const line = tab.lines.find((x) => x.productId === productId);
                      if (!line) return null;
                      return (
                        <li key={productId} className="px-3 py-1.5 flex justify-between gap-3 border-b border-slate-100 last:border-b-0">
                          <span className="truncate" title={line.name}>
                            {line.code} – {line.name}
                          </span>
                          <span className="shrink-0 font-semibold text-[#d46b08]">
                            Thiếu {fmtQty(missingBase / (line.rate ?? 1))} {line.uom}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <p>Đơn đặt vẫn được lưu ở trạng thái Phiếu tạm. Bạn có muốn tiếp tục?</p>
                </>
              )
            : confirmSubmit === 'BOOKING'
            ? tab.bookingId
              ? 'Bạn có chắc chắn muốn lưu đơn đặt hàng này?'
              : 'Bạn có chắc chắn muốn đặt hàng?'
            : 'Bạn có chắc chắn muốn thanh toán hóa đơn này?'}
        </ConfirmActionDialog>
      )}
      {shortage && tab.bookingCode && (
        <BookingShortageDialog
          bookingCode={tab.bookingCode}
          lines={shortage}
          leftoverDeposit={Math.max(0, (tab.bookingPaid ?? 0) - depositApplied)}
          busy={submitting}
          onClose={() => setShortage(null)}
          onSubmit={(createRemainder) => void handleCheckout(createRemainder)}
        />
      )}
      {picker === 'booking' && (
        <PickBookingDialog
          warehouseId={warehouseId}
          onClose={() => setPicker(null)}
          onSelect={(id) => {
            setPicker(null);
            openBookingTab(id, 'invoice');
          }}
        />
      )}

      {payosQr && (
        <PayosQrDialog
          amount={payosQr.amount}
          referenceType={payosQr.kind}
          warehouseId={warehouseId}
          draftKey={payosQr.tabId}
          referenceCode={payosQr.referenceCode}
          onClose={() => setPayosQr(null)}
          onPaid={(p: PayosPayment) => {
            const received = Math.round(p.paidAmount ?? p.amount);
            // payOS đã xác nhận (backend kiểm): điền tiền khách trả bằng chuyển khoản vào đúng tab đã mở QR
            setTabs((prev) =>
              prev.map((t) =>
                t.id === payosQr.tabId
                  ? { ...t, paid: received, payMethod: 'VIETQR', payosPaid: { orderCode: p.orderCode, amount: received } }
                  : t
              )
            );
            message.success(`payOS đã xác nhận nhận ${fmt(received)} — đã điền vào ô tiền khách trả.`);
          }}
        />
      )}

      {creditBlock && tab.customer && (
        <CreditRequestDialog
          // Cùng mã khách với hóa đơn (partnerId: tab.customer.id khi thanh toán)
          customer={{ ...tab.customer, partnerId: tab.customer.id }}
          expectedNewDebt={creditBlock.expectedNewDebt}
          minLimitFromBlock={creditBlock.minLimitFromBlock}
          blockMessage={creditBlock.message}
          onClose={() => setCreditBlock(null)}
          onSubmitted={(_, msg) => {
            setCreditBlock(null);
            // MSG23: giữ nguyên tab để thanh toán lại sau khi được duyệt
            message.success(msg, 6);
          }}
        />
      )}
      {myCreditOpen && tab.customer && (
        <MyCreditRequestsDialog
          partnerId={tab.customer.id}
          customerName={tab.customer.name}
          onClose={() => setMyCreditOpen(false)}
        />
      )}

      <CustomerFormModal open={customerFormOpen} onCancel={() => setCustomerFormOpen(false)} onSuccess={handleCreateCustomer} />
    </div>
  );
}
