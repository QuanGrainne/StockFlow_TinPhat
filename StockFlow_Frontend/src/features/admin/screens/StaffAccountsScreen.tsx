// src/features/admin/screens/StaffAccountsScreen.tsx
// Màn hình 3.2.1.3: Danh sách tài khoản nhân viên (User Accounts) theo giao diện AI Studio Ảnh 2

import { getStoredRole } from '@/lib/navigation/currentRole';
import { useAdminDialog } from '../AdminDialog';
import { logApiError } from '@/lib/api/client';
import MasterCodeInput from '@/components/MasterCodeInput';
import { masterCodeError } from '@/utils/masterCode';
import { accessChanged, focusInvalid, useFormGuard } from '../useFormGuard';
import LimitedText from '@/components/LimitedText';
import React, { useState, useEffect } from 'react';
import {
  Search,
  Filter,
  Building2,
  UserPlus,
  Pencil,
  KeyRound,
  Lock,
  Unlock,
  ChevronLeft,
  ChevronRight,
  Shield,
  X,
  CheckCircle2,
  Check,
  Camera,
  Upload,
  Trash2,
} from 'lucide-react';
import { StaffAccount, UserRole, RoleDefinition, WarehouseFacility } from '../types';
import { adminService } from '../services/adminService';
import { isValidVnPhone, PHONE_INVALID_MESSAGE } from '@/lib/utils/phone';
import { PASSWORD_RULES, firstPasswordViolation, passwordRuleMessage } from '@/lib/auth/passwordPolicy';

/** Số tài khoản mỗi trang (theo chuẩn màn Hàng hóa) */
const STAFF_PAGE_SIZE = 15;


export const isTargetAdmin = (staff: StaffAccount | null | undefined): boolean => {
  if (!staff) return false;
  const username = (staff.username || '').toLowerCase();
  const code = (staff.code || '').toUpperCase();
  const role = (staff.role || '').toUpperCase();
  return (
    username === 'admin' ||
    code === 'NV-ADMIN' ||
    code === 'NV-NV001' ||
    role === 'ROLE_ADMIN' ||
    role === 'ADMIN'
  );
};

interface StaffAccountsScreenProps {
  initialFilter?: 'ALL' | 'ACTIVE';
}

export const StaffAccountsScreen: React.FC<StaffAccountsScreenProps> = ({
  initialFilter = 'ALL',
}) => {
  const { ask, notify } = useAdminDialog();
  const canManage = getStoredRole() === 'ADMIN';
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [phoneWarning, setPhoneWarning] = useState('');
  const listRequest = React.useRef(0);
  const checks = React.useRef({ username: 0, email: 0, phone: 0 });
  const [staffList, setStaffList] = useState<StaffAccount[]>([]);
  const [availableRoles, setAvailableRoles] = useState<RoleDefinition[]>([]);
  const [availableWarehouses, setAvailableWarehouses] = useState<WarehouseFacility[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(
    initialFilter === 'ACTIVE' ? 'ACTIVE' : 'ALL'
  );
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  // Trang đang xem gắn với bộ lọc lúc chọn trang: đổi bộ lọc thì tự về trang 1
  const [pageState, setPageState] = useState({ filterKey: '', page: 1 });
  // Modal State: Create / Edit
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffAccount | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formAvatar, setFormAvatar] = useState<string>('');
  const [formEmail, setFormEmail] = useState('');
  // Lỗi theo ô (SYS-ACC-06): tô đỏ ô và hiện câu giống backend CreateStaffCommand
  type StaffErrors = Partial<Record<'name' | 'code' | 'email' | 'username' | 'phone' | 'role' | 'password' | 'confirmation' | 'avatar' | 'title' | 'form', string>>;
  const [formErrors, setFormErrors] = useState<StaffErrors>({});
  const [saving, setSaving] = useState(false);
  const [initialRole, setInitialRole] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('ROLE_WAREHOUSE');
  const [formPassword, setFormPassword] = useState('');
  const [formWarehouses, setFormWarehouses] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Danh sách kho thật từ DB (không còn danh sách kho dự phòng gán cứng)
  const warehouseList = availableWarehouses.map((w) => ({
    code: w.code,
    name: w.name,
    address: w.address,
  }));

  const normalizeWarehouseCode = (code: string): string => {
    if (!code) return '';
    const upper = code.trim().toUpperCase();
    // Khớp theo mã kho, rồi theo tên kho (chính xác) trong danh sách kho thật; không dò tên địa danh cố định
    const exact = warehouseList.find((w) => w.code.toUpperCase() === upper)
      ?? warehouseList.find((w) => w.name.trim().toUpperCase() === upper);
    if (exact) return exact.code;

    return code;
  };

  // Lọc bỏ vai trò ROLE_ADMIN khi tạo hoặc sửa nhân viên khác
  const selectableRoles = availableRoles.filter(
    (r) =>
      r.code.toUpperCase() !== 'ROLE_ADMIN' &&
      r.code.toUpperCase() !== 'ADMIN'
  );

  const isCodeDuplicate = Boolean(
    formCode.trim() &&
    staffList.some(
      (s) =>
        s.code.trim().toLowerCase() === formCode.trim().toLowerCase() &&
        (!editingStaff || s.id !== editingStaff.id)
    )
  );

  const loadData = async () => {
    const request = ++listRequest.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const [data, rolesData, warehousesData] = await Promise.all([
        adminService.getStaffList(search, statusFilter),
        adminService.getRoleDefinitions(),
        adminService.getWarehouseFacilities(true),
      ]);
      if (request !== listRequest.current) return;
      setStaffList(data);
      if (!rolesData.length) throw new Error('Không tải được danh sách vai trò.');
      setAvailableRoles(rolesData);
      setAvailableWarehouses(warehousesData);
    } catch (err) {
      if (request !== listRequest.current) return;
      setLoadFailed(true);
      logApiError('Failed to load staff accounts, roles or warehouses:', err);
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(), search ? 300 : 0);
    return () => { clearTimeout(timer); listRequest.current++; };
  }, [search, statusFilter]);

  const filteredStaffList = staffList.filter((staff) => {
    if (roleFilter !== 'ALL') {
      const staffRole = (staff.role || '').toUpperCase();
      const targetFilter = roleFilter.toUpperCase();
      const matchesCode =
        staffRole === targetFilter ||
        staffRole === targetFilter.replace('ROLE_', '') ||
        `ROLE_${staffRole}` === targetFilter;
      const matchesTitle =
        (staff.roleTitle || '').toLowerCase() === roleFilter.toLowerCase();
      const matchedRoleObj = availableRoles.find(
        (r) => r.code.toUpperCase() === targetFilter
      );
      const matchesRoleName = matchedRoleObj
        ? (staff.roleTitle || '').toLowerCase() === matchedRoleObj.name.toLowerCase()
        : false;

      if (!matchesCode && !matchesTitle && !matchesRoleName) return false;
    }
    return true;
  });

  // Phân trang phía client, 15 dòng / trang như màn Hàng hóa (DEF-E2E-02)
  const filterKey = `${search}|${statusFilter}|${roleFilter}`;
  const page = pageState.filterKey === filterKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ filterKey, page: next });
  const totalPages = Math.max(1, Math.ceil(filteredStaffList.length / STAFF_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedStaffList = filteredStaffList.slice(
    (currentPage - 1) * STAFF_PAGE_SIZE,
    currentPage * STAFF_PAGE_SIZE
  );

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const checkDuplicate = async (field: 'username' | 'email' | 'phone', value: string) => {
    const sequence = ++checks.current[field];
    if (!value.trim() || !canManage) return;
    try {
      const result = await adminService.checkStaff({
        exceptId: editingStaff ? Number(editingStaff.id) : undefined,
        [field]: value.trim(),
      });
      if (sequence !== checks.current[field] || !result[field]) return;
      if (field === 'phone') setPhoneWarning('Số điện thoại đã dùng cho nhân viên khác. Vui lòng kiểm tra lại.');
      else setFormErrors(prev => ({ ...prev, [field]: field === 'email'
        ? 'Email đã được sử dụng cho tài khoản khác.' : 'Tên đăng nhập đã tồn tại.' }));
    } catch (error) {
      // Kiểm tra sớm chỉ để gợi ý. Backend kiểm tra lại trong giao dịch lưu.
      logApiError('Không thể kiểm tra thông tin nhân viên', error);
    }
  };

  const handleAvatarFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const report = (avatar?: string) => setFormErrors(prev => ({ ...prev, avatar }));
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return report('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.');
    if (file.size > 5 * 1024 * 1024) return report('Kích thước ảnh tối đa là 5 MB.');
    setProcessingPhoto(true);
    report();
    try {
      const image = await createImageBitmap(file);
      try {
        const scale = Math.min(1, 256 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error();
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        setFormAvatar(canvas.toDataURL('image/jpeg', 0.85));
      } finally {
        image.close();
      }
    } catch {
      report('Không đọc được ảnh. Vui lòng chọn lại tệp ảnh hợp lệ.');
    } finally {
      setProcessingPhoto(false);
    }
  };

  const resetDraft = () => {
    checks.current.username++;
    checks.current.email++;
    checks.current.phone++;
    setConfirmPassword('');
    setFormPassword('');
    setShowPassword(false);
    setPhoneWarning('');
  };

  const dirty = editModalOpen && !!(formPassword || confirmPassword || formRole !== initialRole ||
    formName !== (editingStaff?.name || '') || formCode !== (editingStaff?.code || '') ||
    formUsername !== (editingStaff?.username || editingStaff?.email?.split('@')[0] || '') ||
    formAvatar !== (editingStaff?.avatar || '') || formEmail !== (editingStaff?.email || '') ||
    formPhone !== (editingStaff?.phone || '') || formTitle !== (editingStaff?.jobTitle || '') ||
    formWarehouses.length !== (editingStaff?.assignedWarehouses?.length || 0) ||
    editingStaff?.assignedWarehouses?.some(code => !formWarehouses.includes(normalizeWarehouseCode(code))));
  const canClose = useFormGuard(dirty, saving || processingPhoto);

  const handleOpenCreate = () => {
    setEditingStaff(null);
    setFormCode('');
    setFormName('');
    setFormUsername('');
    setFormAvatar('');
    setFormEmail('');
    setFormPhone('');
    setFormTitle('');
    const defaultRole = selectableRoles.find((r) => !r.isSystem)?.code || selectableRoles[0]?.code || 'ROLE_WAREHOUSE';
    setInitialRole(defaultRole);
    setFormRole(defaultRole);
    resetDraft();
    setFormWarehouses([]);
    setFormErrors({});
    setEditModalOpen(true);
  };

  const handleOpenEdit = (staff: StaffAccount) => {
    setEditingStaff(staff);
    setFormCode(staff.code);
    setFormName(staff.name);
    setFormUsername(staff.username || (staff.email ? staff.email.split('@')[0] : ''));
    setFormAvatar(staff.avatar || '');
    setFormEmail(staff.email || '');
    setFormPhone(staff.phone || '');
    setFormTitle(staff.jobTitle || '');

    if (isTargetAdmin(staff)) {
      setInitialRole('ROLE_ADMIN');
      setFormRole('ROLE_ADMIN');
    } else {
      const matched = selectableRoles.find(
        (r) =>
          r.code.toUpperCase() === (staff.role || '').toUpperCase() ||
          r.code.toUpperCase() === `ROLE_${(staff.role || '').toUpperCase()}` ||
          r.name.toLowerCase() === (staff.roleTitle || staff.role || '').toLowerCase()
      );
      setInitialRole(matched ? matched.code : staff.role || 'ROLE_WAREHOUSE');
      setFormRole(matched ? matched.code : staff.role || 'ROLE_WAREHOUSE');
    }

    resetDraft();
    const normalizedWarehouses = (staff.assignedWarehouses || []).map((code) => normalizeWarehouseCode(code));
    setFormWarehouses(normalizedWarehouses);
    setFormErrors({});
    setEditModalOpen(true);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!canManage || processingPhoto || loading || loadFailed || saving || !dirty) return;
    const trimmedName = formName.trim().replace(/\s+/g, " ");
    const trimmedEmail = formEmail.trim();
    const trimmedUsername = formUsername.trim().toLowerCase();
    const trimmedPhone = formPhone.trim();
    const trimmedPassword = formPassword.trim();
    const errors: StaffErrors = {};
    const codeError = !editingStaff && masterCodeError(formCode, 'staff');
    if (codeError) errors.code = codeError;
    if (isCodeDuplicate) errors.code = 'Mã nhân viên đã tồn tại. Vui lòng chọn mã khác.';
    if (!trimmedName) errors.name = 'Vui lòng nhập họ và tên.';
    else if (!/^\p{L}[\p{L}\p{M}]*(?:[ '’\-]\p{L}[\p{L}\p{M}]*)*$/u.test(trimmedName) || trimmedName.length > 100)
      errors.name = 'Họ tên tối đa 100 ký tự, chỉ gồm chữ cái, khoảng trắng, dấu nháy hoặc gạch nối giữa các từ.';
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) errors.email = 'Email không đúng định dạng.';
    if (/^nv-(nv[0-9]+|admin)$/.test(trimmedUsername) || (trimmedUsername === 'admin' && !isTargetAdmin(editingStaff)))
      errors.username = 'Tên đăng nhập này dành riêng cho hệ thống.';
    else if (!/^[a-z0-9._-]{4,50}$/.test(trimmedUsername) || !/[a-z0-9]/.test(trimmedUsername))
      errors.username = 'Tên đăng nhập cần 4–50 ký tự, có chữ không dấu hoặc số, chỉ thêm dấu chấm, gạch ngang hoặc gạch dưới.';
    if (!trimmedPhone) errors.phone = 'Vui lòng nhập số điện thoại.';
    else if (!isValidVnPhone(trimmedPhone)) errors.phone = PHONE_INVALID_MESSAGE;
    if (!editingStaff && !trimmedPassword) errors.password = 'Vui lòng nhập mật khẩu ban đầu.';
    if (trimmedPassword) {
      const violation = firstPasswordViolation(trimmedPassword);
      if (violation) errors.password = passwordRuleMessage('Mật khẩu', violation);
    }
    if (formPassword !== trimmedPassword) errors.password = 'Mật khẩu không được có khoảng trắng đầu hoặc cuối.';
    if (formPassword !== confirmPassword) errors.confirmation = 'Xác nhận mật khẩu không khớp.';
    if (formTitle.trim().length > 100) errors.title = 'Chức danh tối đa 100 ký tự.';
    setFormErrors(errors);
    if (Object.keys(errors).length) return focusInvalid();

    const isEditingAdmin = isTargetAdmin(editingStaff);
    const finalRoleToSave = isEditingAdmin ? 'ROLE_ADMIN' : formRole;

    // Cho phép tài khoản chưa có kho (quyết định nhóm 10/11/2026, giống màn Phân quyền kho) – DEF-E2E-03
    const finalWarehousesToSave = Array.from(
      new Set(formWarehouses.map((w) => normalizeWarehouseCode(w)).filter(Boolean))
    );

    const matchedRole = availableRoles.find(
      (r) =>
        r.code.toUpperCase() === finalRoleToSave.toUpperCase() ||
        r.code.toUpperCase() === `ROLE_${finalRoleToSave.toUpperCase()}` ||
        r.name.toLowerCase() === finalRoleToSave.toLowerCase()
    );

    if (!matchedRole) {
      setFormErrors({ role: 'Vai trò không còn tồn tại. Vui lòng tải lại.' });
      return focusInvalid();
    }
    if (!editingStaff && !finalWarehousesToSave.length &&
        !await ask('Nhân viên chưa được gán kho và sẽ chưa thể làm việc với dữ liệu kho. Vẫn tạo tài khoản?')) return;
    if (editingStaff?.status === 'LOCKED' && finalWarehousesToSave.some(code => !editingStaff.assignedWarehouses?.includes(code)) &&
        !await ask('Tài khoản đang bị khóa. Quyền kho mới sẽ có hiệu lực khi mở khóa. Tiếp tục?')) return;
    if (editingStaff && formRole !== initialRole &&
        !await ask('Đổi vai trò của ' + editingStaff.name + ' sang ' + matchedRole.name + '? Quyền truy cập sẽ thay đổi.')) return;
    if (editingStaff?.assignedWarehouses?.length && !finalWarehousesToSave.length &&
        !await ask('Thu hồi toàn bộ quyền kho của ' + editingStaff.name + '?')) return;

    const legacyMap: Record<string, string> = {
      ADMIN: 'Quản trị viên',
      ROLE_ADMIN: 'Quản trị viên',
      MANAGER: 'Quản lý',
      ROLE_MANAGER: 'Quản lý',
      SALES: 'Nhân viên bán hàng',
      ROLE_SALES: 'Nhân viên bán hàng',
      WAREHOUSE: 'Nhân viên kho',
      ROLE_WAREHOUSE: 'Nhân viên kho',
      PRODUCTION: 'Nhân viên sản xuất',
      ROLE_PRODUCTION: 'Nhân viên sản xuất',
    };

    const resolvedRoleTitle = isEditingAdmin
      ? 'Quản trị viên'
      : matchedRole?.name || legacyMap[finalRoleToSave] || formTitle || 'Nhân viên';

    setSaving(true);
    try {
      if (editingStaff) {
        await adminService.updateStaff(editingStaff.id, {
          version: editingStaff.version,
          previousRole: editingStaff.role,
          previousWarehouses: editingStaff.assignedWarehouses || [],
          name: trimmedName,
          username: trimmedUsername,
          email: formEmail.trim(),
          phone: trimmedPhone,
          title: formTitle.trim(),
          department: '',
          role: matchedRole.id,
          roleTitle: resolvedRoleTitle,
          assignedWarehouses: finalWarehousesToSave,
          avatar: formAvatar === (editingStaff.avatar || '') ? undefined : formAvatar,
          password: formPassword.trim() ? formPassword.trim() : undefined,
        });
        showToast(`Đã cập nhật thông tin nhân viên ${trimmedName}`);

        accessChanged();
      } else {
        await adminService.createStaff({
          code: formCode,
          name: trimmedName,
          username: trimmedUsername,
          email: formEmail.trim(),
          phone: trimmedPhone,
          title: formTitle.trim(),
          department: '',
          role: matchedRole.id,
          roleTitle: resolvedRoleTitle,
          assignedWarehouses: finalWarehousesToSave,
          avatar: formAvatar.trim() || undefined,
          status: 'ACTIVE',
          password: trimmedPassword,
        });
        showToast(`Đã thêm nhân viên mới ${trimmedName}`);
        // Danh sách xếp theo thứ tự tạo: chuyển tới trang cuối để thấy ngay tài khoản vừa thêm (trang bị kẹp về trang cuối)
        setPage(Number.MAX_SAFE_INTEGER);
      }

      resetDraft();
      setEditModalOpen(false);
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Có lỗi xảy ra khi lưu nhân viên';
      const key = /ảnh đại diện/i.test(msg) ? 'avatar' : /chức danh/i.test(msg) ? 'title' : /họ tên/i.test(msg) ? 'name' : /tên đăng nhập/i.test(msg) ? 'username' : /email/i.test(msg) ? 'email'
        : /điện thoại/i.test(msg) ? 'phone' : /mật khẩu/i.test(msg) ? 'password'
        : /mã nhân viên/i.test(msg) && !editingStaff ? 'code' : 'form';
      setFormErrors({ [key]: msg });
      focusInvalid();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (staff: StaffAccount) => {
    if (saving || !canManage) return;
    if (isTargetAdmin(staff)) {
      await notify('Không thể khóa tài khoản Quản trị viên hệ thống (Admin).');
      return;
    }

    const isLocking = staff.status === 'ACTIVE';
    const message = isLocking
      ? `Bạn có chắc chắn muốn khóa tài khoản của ${staff.name} (${staff.code}) không?`
      : `Bạn có chắc chắn muốn mở khóa tài khoản của ${staff.name} (${staff.code}) không?`;

    if (!await ask(message)) {
      return;
    }

    setSaving(true);
    try {
      const updated = await adminService.toggleStaffStatus(staff.id, !isLocking);
      showToast(
        updated.status === 'LOCKED'
          ? `Đã khóa tài khoản ${staff.name}`
          : `Đã kích hoạt tài khoản ${staff.name}`
      );
      loadData();
    } catch (err) {
      logApiError('Không thể thay đổi trạng thái tài khoản:', err);
      await notify(err instanceof Error ? err.message : 'Không thể thay đổi trạng thái tài khoản.');
      void loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (staff: StaffAccount) => {
    if (saving || !canManage || isTargetAdmin(staff)) return;
    if (await ask(`Bạn có chắc chắn muốn đặt lại mật khẩu cho ${staff.name} (${staff.code})?`)) {
      setSaving(true);
      try {
        const defaultPass = await adminService.resetStaffPassword(staff.id);
        void loadData();
        await notify(`Mật khẩu tạm của ${staff.name}: ${defaultPass}\nChỉ hiển thị lần này, có hiệu lực 24 giờ. Nhân viên phải đổi khi đăng nhập.`);
      } catch (err) {
        logApiError('Không thể đặt lại mật khẩu:', err);
        await notify(err instanceof Error ? err.message : 'Không thể đặt lại mật khẩu.');
      } finally {
        setSaving(false);
      }
    }
  };

  const getAvatarGradient = (role: string) => {
    const normalized = (role || '').toUpperCase();
    if (normalized.includes('ADMIN')) return 'from-blue-600 to-indigo-700';
    if (normalized.includes('MANAGER')) return 'from-purple-600 to-indigo-500';
    if (normalized.includes('SALES')) return 'from-amber-600 to-amber-500';
    if (normalized.includes('WAREHOUSE')) return 'from-emerald-600 to-teal-500';
    if (normalized.includes('PRODUCTION')) return 'from-rose-600 to-pink-500';
    return 'from-blue-600 to-indigo-600';
  };

  if (loadFailed) return <p role="alert">Không tải được danh sách nhân viên. <button className="underline" onClick={() => void loadData()}>Tải lại</button></p>;

  return (
    <div className="space-y-5">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-8 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-lg shadow-xl text-xs font-semibold flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 size={16} className="text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Screen Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Danh sách tài khoản nhân viên
          </h1>
        </div>

        {canManage && <button
          type="button" disabled={saving || loading}
          onClick={handleOpenCreate}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1E56A0] hover:bg-[#184580] text-xs font-semibold text-white transition cursor-pointer shadow-xs"
        >
          <UserPlus size={14} />
          <span>+ Thêm nhân viên</span>
        </button>}
      </div>

      {saving && !editModalOpen && <p role="status" className="text-sm text-blue-700">Đang cập nhật tài khoản…</p>}
      {/* Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-3.5 flex flex-col md:flex-row items-center gap-3">
        {/* Search input */}
        <div className="relative flex-1 w-full">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            maxLength={255}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên, mã nv, email..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white transition"
          />
        </div>

        {/* Status & Role Filters */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full md:w-auto">
          {/* Status Filter */}
          <div className="relative w-full sm:w-44">
            <Filter size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 focus:outline-none focus:border-blue-500 focus:bg-white cursor-pointer"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang hoạt động</option>
              <option value="LOCKED">Đã khóa</option>
            </select>
          </div>

          {/* Role Filter */}
          <div className="relative w-full sm:w-48">
            <Shield size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 focus:outline-none focus:border-blue-500 focus:bg-white cursor-pointer font-medium"
            >
              <option value="ALL">Tất cả vai trò</option>
              {availableRoles.map((r) => (
                <option key={r.id || r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Staff DataTable */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/75 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4">MÃ NV</th>
                <th className="py-3 px-4">HỌ VÀ TÊN</th>
                <th className="py-3 px-4">LIÊN HỆ</th>
                <th className="py-3 px-4">VAI TRÒ</th>
                <th className="py-3 px-4">KHO PHÂN QUYỀN</th>
                <th className="py-3 px-4 text-center">TRẠNG THÁI</th>
                {canManage && <th className="py-3 px-4 text-center">THAO TÁC</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
              {filteredStaffList.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 7 : 6} className="py-8 text-center text-slate-400">
                    Không tìm thấy nhân viên nào phù hợp.
                  </td>
                </tr>
              ) : (
                pagedStaffList.map((staff) => {
                  const isLocked = staff.status === 'LOCKED';
                  const initials = staff.name
                    .split(' ')
                    .map((n) => n[0])
                    .slice(-2)
                    .join('');

                  return (
                    <tr
                      key={staff.id}
                      className={`hover:bg-blue-50/30 transition ${
                        isLocked ? 'bg-slate-50/40 opacity-75' : ''
                      }`}
                    >
                      {/* Mã NV */}
                      <td className="py-3.5 px-4 font-mono font-bold text-blue-700 whitespace-nowrap">
                        {staff.code}
                      </td>

                      {/* Họ và tên */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          {staff.avatar ? (
                            <img
                              src={staff.avatar}
                              alt={staff.name}
                              className="w-8 h-8 rounded-full object-cover shrink-0 shadow-2xs border border-slate-200"
                            />
                          ) : (
                            <div
                              className={`w-8 h-8 rounded-full bg-gradient-to-tr ${getAvatarGradient(
                                staff.role
                              )} text-white flex items-center justify-center font-bold text-[11px] shrink-0 shadow-2xs`}
                            >
                              <span>{initials}</span>
                            </div>
                          )}
                          <div>
                            <div className="font-bold text-slate-800 flex items-center gap-1.5">
                              <span>{staff.name}</span>
                              {staff.username && (
                                <span className="font-mono text-[10px] font-semibold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                                  @{staff.username}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400">{staff.title || 'Nhân viên'}</div>
                          </div>
                        </div>
                      </td>

                      {/* Liên hệ */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-800 text-xs">{staff.phone || '—'}</div>
                        {staff.email ? (
                          <div className="text-[11px] text-slate-500">{staff.email}</div>
                        ) : (
                          <div className="text-[10px] text-slate-400 italic">Chưa có email</div>
                        )}
                      </td>



                      {/* Vai trò RBAC */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-blue-50/80 text-[#2B6CB0] border border-blue-200/60 font-semibold text-[11px]">
                          <Shield size={12} className="text-[#2B6CB0]" />
                          <span>
                            {staff.roleTitle ||
                              availableRoles.find((r) => r.code === staff.role)?.name ||
                              staff.role}
                          </span>
                        </span>
                      </td>

                      {/* Kho phân quyền */}
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {staff.assignedWarehouses && staff.assignedWarehouses.length > 0 ? (
                            staff.assignedWarehouses.map((wh) => {
                              const whObj = warehouseList.find(
                                (w) => w.code.toUpperCase() === wh.toUpperCase() || normalizeWarehouseCode(wh) === w.code
                              );
                              const displayName = whObj ? `${whObj.name} (${whObj.code})` : wh;
                              return (
                                <span
                                  key={wh}
                                  title={whObj ? whObj.address : wh}
                                  className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded-[4px] bg-slate-100 text-slate-700 border border-slate-200"
                                >
                                  {displayName}
                                </span>
                              );
                            })
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">Chưa gán kho</span>
                          )}
                        </div>
                      </td>

                      {/* Trạng thái */}
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        {isLocked ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200 font-semibold text-[11px]">
                            Đã khóa
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">
                            Hoạt động
                          </span>
                        )}
                      </td>

                      {/* Thao tác */}
                      {canManage && <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          {/* Sửa */}
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleOpenEdit(staff)}
                            title="Chỉnh sửa nhân viên"
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition cursor-pointer"
                          >
                            <Pencil size={14} />
                          </button>

                          {!isTargetAdmin(staff) && <button
                            type="button"
                            disabled={saving} onClick={() => handleResetPassword(staff)}
                            title="Đặt lại mật khẩu"
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-400 hover:text-amber-600 transition cursor-pointer"
                          >
                            <KeyRound size={14} />
                          </button>}

                          {/* Khóa / Mở khóa - Ẩn đối với tài khoản Admin */}
                          {!isTargetAdmin(staff) && (
                            <button
                              type="button"
                              disabled={saving} onClick={() => handleToggleStatus(staff)}
                              title={isLocked ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}
                              className={`p-1.5 rounded-md hover:bg-slate-100 transition cursor-pointer ${
                                isLocked
                                  ? 'text-rose-500 hover:text-emerald-600'
                                  : 'text-slate-400 hover:text-rose-600'
                              }`}
                            >
                              {isLocked ? <Unlock size={14} /> : <Lock size={14} />}
                            </button>
                          )}
                        </div>
                      </td>}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Pagination */}
        <div className="p-4 border-t border-slate-200/80 flex items-center justify-between text-xs text-slate-500">
          <div>
            Hiển thị <span className="font-bold text-slate-800">{pagedStaffList.length}</span> trên{' '}
            <span className="font-bold text-slate-800">{filteredStaffList.length}</span> tài khoản
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Trang trước"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer disabled:text-slate-300 disabled:hover:bg-transparent disabled:cursor-not-allowed"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="font-semibold text-slate-700">
              Trang {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              aria-label="Trang sau"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(currentPage + 1)}
              className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer disabled:text-slate-300 disabled:hover:bg-transparent disabled:cursor-not-allowed"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* MODAL: Tạo tài khoản mới (Khớp 100% Ảnh 2 bên trái - MÀN HÌNH 3.2.1.4) */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 animate-in fade-in">
          {/* Modal gọn hơn (max-w-xl), cao tối đa 85% màn hình: tiêu đề + nút cố định, phần thân cuộn lên xuống */}
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden relative">
            <button
              type="button"
              disabled={saving} onClick={async () => { if (await canClose()) { resetDraft(); setEditModalOpen(false); } }}
              className="absolute top-4 right-4 z-10 text-slate-400 hover:text-slate-600 transition cursor-pointer"
            >
              <X size={18} />
            </button>

            {/* Header Modal */}
            <div className="flex items-center gap-3 px-5 pt-4 pb-3 border-b border-slate-100 shrink-0">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center shrink-0">
                <UserPlus size={18} />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">
                  {editingStaff ? 'Cập nhật tài khoản nhân viên' : 'Tạo tài khoản mới'}
                </h3>
              </div>
            </div>

            <form noValidate onSubmit={handleSaveStaff} className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5">
              {/* Mục Avatar nhân viên */}
              <div className="flex items-center gap-4 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="relative shrink-0">
                  {formAvatar ? (
                    <img
                      src={formAvatar}
                      alt="Avatar Preview"
                      className="w-16 h-16 rounded-full object-cover border-2 border-blue-500 shadow-sm"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-blue-100/70 border-2 border-dashed border-blue-300 flex flex-col items-center justify-center text-blue-600">
                      <Camera size={20} />
                      <span className="text-[9px] font-semibold mt-0.5">Avatar</span>
                    </div>
                  )}
                  {formAvatar && (
                    <button
                      type="button"
                      disabled={processingPhoto} onClick={() => { setFormAvatar(''); setFormErrors(prev => ({ ...prev, avatar: undefined })); }}
                      title="Xóa avatar"
                      className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center hover:bg-rose-600 shadow-sm cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div className="flex-1">
                  <div className="text-xs font-semibold text-slate-800 mb-1">
                    Ảnh đại diện nhân viên (Avatar)
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-2xs transition">
                      <Upload size={13} className="text-blue-600" />
                      <span>Tải ảnh từ máy...</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp" disabled={processingPhoto}
                        onChange={handleAvatarFileChange}
                        className="hidden"
                      />
                    </label>

                    {formAvatar && (
                      <button
                        type="button"
                        disabled={processingPhoto} onClick={() => { setFormAvatar(''); setFormErrors(prev => ({ ...prev, avatar: undefined })); }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-medium text-rose-600 cursor-pointer transition"
                      >
                        <Trash2 size={12} />
                        <span>Xóa ảnh</span>
                      </button>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    {processingPhoto ? 'Đang xử lý ảnh…' : 'JPG, PNG hoặc WebP, tối đa 5 MB'}
                  </span>
                  {formErrors.avatar && <p role="alert" className="text-xs text-rose-600">{formErrors.avatar}</p>}
                </div>
              </div>

              {/* Row 1: Mã NV & Họ tên */}
              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mã nhân viên
                  </label>
                  <MasterCodeInput aria-invalid={!!formErrors.code} kind="staff" disabled={!!editingStaff}
                    type="text"
                    value={formCode}
                    onChange={value => { setFormCode(value); setFormErrors(prev => ({ ...prev, code: undefined })); }}
                    placeholder="Tự động"
                    className={`w-full h-10 px-3.5 rounded-xl border text-xs font-mono font-bold shadow-xs transition ${
                      isCodeDuplicate
                        ? 'border-rose-400 bg-rose-50/20 text-rose-700 focus:outline-none focus:border-rose-500'
                        : 'border-slate-200 bg-white text-blue-700 focus:outline-none focus:border-blue-500 placeholder:font-normal placeholder:text-slate-400'
                    }`}
                    title="Để trống hệ thống sẽ tự động tạo mã, hoặc tự nhập mã nhân viên"
                  />
                  {(formErrors.code && !isCodeDuplicate) && <p role="alert" className="mt-1 text-xs text-rose-600">{formErrors.code}</p>}
                  {isCodeDuplicate ? (
                    <span className="text-[10px] text-rose-500 font-semibold mt-1 block">
                      Mã nhân viên đã tồn tại, vui lòng chọn mã khác
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400 mt-1 block">
                      {editingStaff ? 'Mã nhân viên không thể thay đổi' : 'Để trống hệ thống sẽ tự động tạo mã'}
                    </span>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Họ và tên <span className="text-rose-500">*</span>
                  </label>
                  <LimitedText as="input"
                    type="text"
                    maxLength={100} value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      setFormErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    placeholder="Bắt buộc"
                    aria-invalid={!!formErrors.name}
                    className={`w-full h-10 px-3.5 rounded-xl border text-xs focus:outline-none focus:border-blue-500 shadow-xs placeholder:text-slate-400 ${
                      formErrors.name ? 'border-rose-400 bg-rose-50/40' : 'border-slate-200'
                    }`}
                  />
                  {formErrors.name && <p className="mt-1 text-[11px] text-rose-600">{formErrors.name}</p>}
                </div>
              </div>

              {/* Row 2: Tài khoản đăng nhập (Tên đăng nhập & Mật khẩu) */}
              <div className="grid grid-cols-2 gap-3.5 bg-blue-50/50 p-3 rounded-xl border border-blue-100">
                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1">
                    Tên đăng nhập (Tài khoản) <span className="text-rose-500">*</span>
                  </label>
                  <LimitedText as="input" aria-invalid={!!(formErrors.username)}
                    type="text"
                    required
                    maxLength={50} value={formUsername}
                    onBlurCapture={() => void checkDuplicate('username', formUsername)}
                    onChange={(e) => { checks.current.username++; setFormUsername(e.target.value); setFormErrors(prev => ({ ...prev, username: undefined })); }}
                    placeholder="VD: admin hoặc diendantp"
                    className="w-full h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-mono font-bold text-blue-700 focus:outline-none focus:border-blue-500 shadow-xs"
                  />
                  {(formErrors.username) && <p role="alert" className="mt-1 text-xs text-rose-600">{formErrors.username}</p>}
                  <span className="text-[10px] text-blue-600/80 mt-1 block">Dùng tài khoản này để đăng nhập</span>
                </div>
                <div>
                  {isTargetAdmin(editingStaff) ? <p className="text-xs text-slate-500">Dùng chức năng Đổi mật khẩu trong menu tài khoản để cập nhật mật khẩu quản trị viên.</p> : <>
                  <label className="block text-xs font-semibold text-slate-800 mb-1">
                    {editingStaff ? 'Cấp mật khẩu tạm' : 'Mật khẩu ban đầu'}{' '}
                    {!editingStaff && <span className="text-rose-500">*</span>}
                  </label>
                  <input aria-invalid={!!(formErrors.password)}
                    type={showPassword ? "text" : "password"} autoComplete="new-password"
                    required={!editingStaff}
                    value={formPassword}
                    onChange={(e) => { setFormPassword(e.target.value); setFormErrors(prev => ({ ...prev, password: undefined })); }}
                    placeholder={editingStaff ? 'Bỏ trống nếu không đổi...' : ''}
                    className="w-full h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:border-blue-500 shadow-xs"
                  />
                  <button type="button" className="text-[11px] text-blue-700" onClick={() => setShowPassword(prev => !prev)}>
                    {showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  </button>
                  {(formErrors.password) && <p role="alert" className="mt-1 text-xs text-rose-600">{formErrors.password}</p>}
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    {editingStaff
                      ? 'Để trống để giữ mật khẩu cũ. Khi cấp mới, các phiên cũ sẽ hết hiệu lực và nhân viên phải đổi mật khẩu trong 24 giờ.'
                      : 'Nhập mật khẩu riêng cho nhân viên.'}
                  </span>
                  {/* BR-35: gợi ý độ mạnh khi Admin nhập mật khẩu */}
                  {formPassword.trim() && (
                    <ul className="mt-1.5 grid grid-cols-1 gap-0.5">
                      {PASSWORD_RULES.map((r) => {
                        const ok = r.test(formPassword.trim());
                        return (
                          <li key={r.label} className={`flex items-center gap-1 text-[10px] ${ok ? 'text-emerald-600' : 'text-slate-400'}`}>
                            <Check size={11} className={ok ? 'opacity-100' : 'opacity-40'} />
                            {r.label}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {(!editingStaff || formPassword || confirmPassword) && (
                    <div className="mt-2">
                      <label className="block text-xs font-semibold mb-1" htmlFor="staff-confirm">Xác nhận mật khẩu</label>
                      <input id="staff-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                        value={confirmPassword} aria-invalid={!!formErrors.confirmation}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
                        onChange={e => { setConfirmPassword(e.target.value); setFormErrors(prev => ({ ...prev, confirmation: undefined })); }} />
                      {formErrors.confirmation ? <p role="alert" className="text-xs text-rose-600">{formErrors.confirmation}</p>
                        : confirmPassword && <p className={confirmPassword === formPassword ? 'text-xs text-green-700' : 'text-xs text-rose-600'}>
                          {confirmPassword === formPassword ? 'Mật khẩu khớp.' : 'Mật khẩu chưa khớp.'}
                        </p>}
                    </div>
                  )}
                  </>}
                </div>
              </div>

              {/* Row 3: Số điện thoại (Bắt buộc) & Email */}
              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Số điện thoại <span className="text-rose-500">*</span>
                  </label>
                  <LimitedText as="input" aria-invalid={!!(formErrors.phone)}
                    type="text"
                    required
                    maxLength={20} value={formPhone}
                    onBlurCapture={() => void checkDuplicate('phone', formPhone)}
                    onChange={(e) => { checks.current.phone++; setPhoneWarning(''); setFormPhone(e.target.value); setFormErrors(prev => ({ ...prev, phone: undefined })); }}
                    placeholder="Bắt buộc"
                    className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500 shadow-xs placeholder:text-slate-400"
                  />
                  {phoneWarning && !formErrors.phone && <p role="status" className="text-xs text-amber-700">{phoneWarning}</p>}
                  {(formErrors.phone) && <p role="alert" className="mt-1 text-xs text-rose-600">{formErrors.phone}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email
                  </label>
                  <LimitedText as="input"
                    type="email"
                    onBlurCapture={() => void checkDuplicate('email', formEmail)}
                    maxLength={100} value={formEmail}
                    onChange={(e) => {
                      checks.current.email++;
                      const newEmail = e.target.value;
                      setFormEmail(newEmail);
                      setFormErrors((prev) => ({ ...prev, email: undefined }));
                      if (!editingStaff && (!formUsername || formUsername === formEmail.split('@')[0])) {
                        checks.current.username++;
                        setFormUsername(newEmail.split('@')[0].toLowerCase().slice(0, 50));
                        setFormErrors(prev => ({ ...prev, username: undefined }));
                      }
                    }}
                    placeholder=""
                    aria-invalid={!!formErrors.email}
                    className={`w-full h-10 px-3.5 rounded-xl border text-xs focus:outline-none focus:border-blue-500 shadow-xs ${
                      formErrors.email ? 'border-rose-400 bg-rose-50/40' : 'border-slate-200'
                    }`}
                  />
                  {formErrors.email && <p className="mt-1 text-[11px] text-rose-600">{formErrors.email}</p>}
                </div>
              </div>

              {/* Row 4: Chức danh công việc */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Chức danh công việc
                </label>
                <LimitedText as="input" maxLength={100}
                  type="text"
                  aria-invalid={!!formErrors.title} value={formTitle}
                  onChange={(e) => { setFormTitle(e.target.value); setFormErrors(prev => ({ ...prev, title: undefined })); }}
                  placeholder=""
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500 shadow-xs"
                />
                {formErrors.title && <p role="alert" className="text-xs text-rose-600">{formErrors.title}</p>}
              </div>

              {/* Row 5: Vai trò */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vai trò <span className="text-rose-500">*</span>
                </label>
                {isTargetAdmin(editingStaff) ? (
                  <div className="w-full h-10 px-3.5 rounded-xl border border-blue-200 bg-blue-50/70 text-xs flex items-center font-semibold text-blue-800">
                    <Shield size={14} className="mr-1.5 text-blue-600" />
                    Quản trị viên (ROLE_ADMIN) - Vai trò mặc định của Admin hệ thống
                  </div>
                ) : (
                  <select
                    aria-invalid={!!formErrors.role} value={formRole}
                    onChange={(e) => { setFormRole(e.target.value); setFormErrors(prev => ({ ...prev, role: undefined })); }}
                    className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500 bg-white shadow-xs font-medium"
                  >
                    {selectableRoles.length > 0 ? (
                      selectableRoles.map((r) => (
                        <option key={r.id || r.code} value={r.code}>
                          {r.name} ({r.code})
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="ROLE_WAREHOUSE">Nhân viên kho (ROLE_WAREHOUSE)</option>
                        <option value="ROLE_SALES">Nhân viên bán hàng (ROLE_SALES)</option>
                        <option value="ROLE_MANAGER">Quản lý (ROLE_MANAGER)</option>
                        <option value="ROLE_PRODUCTION">Nhân viên sản xuất (ROLE_PRODUCTION)</option>
                      </>
                    )}
                  </select>
                )}
                {formErrors.role && <p role="alert" className="text-xs text-rose-600">{formErrors.role}</p>}
              </div>

              {/* Warehouse Selection Box */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <Building2 size={14} className="text-blue-600" />
                    <span>
                      Kho trực thuộc <span className="text-rose-500">*</span>
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Đã chọn:{' '}
                    <strong className="text-blue-600 font-bold">
                      {
                        warehouseList.filter((w) =>
                          formWarehouses.some(
                            (c) => c === w.code || normalizeWarehouseCode(c) === w.code
                          )
                        ).length
                      }
                    </strong>{' '}
                    / {warehouseList.length} kho
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  {warehouseList.map((w) => {
                    const isChecked = formWarehouses.some(
                      (c) => c === w.code || normalizeWarehouseCode(c) === w.code
                    );
                    return (
                      <label
                        key={w.code}
                        className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition select-none ${
                          isChecked
                            ? 'border-blue-400 bg-blue-50/60 shadow-xs ring-1 ring-blue-300/40'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            const normalized = normalizeWarehouseCode(w.code);
                            if (e.target.checked) {
                              setFormWarehouses(Array.from(new Set([...formWarehouses, normalized])));
                            } else {
                              setFormWarehouses(
                                formWarehouses.filter(
                                  (c) => normalizeWarehouseCode(c) !== normalized
                                )
                              );
                            }
                          }}
                          className="mt-0.5 rounded text-blue-600 focus:ring-blue-500 cursor-pointer h-4 w-4"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-800 text-xs">
                            {w.name}{' '}
                            <span className="font-mono text-[10px] text-slate-400 font-normal">
                              ({w.code})
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 truncate mt-0.5">
                            {w.address}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {formWarehouses.length === 0 && (
                  <p className="text-[11px] text-slate-500 flex items-center gap-1 pt-0.5">
                    Chưa gán kho: nhân viên chưa xem / thao tác được dữ liệu kho nào. Có thể gán sau ở màn Phân quyền kho.
                  </p>
                )}
              </div>
              </div>

              {formErrors.form && <p role="alert" className="px-5 py-2 text-xs text-rose-600">{formErrors.form}</p>}
              {/* Action buttons — cố định ở chân modal */}
              <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-white flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={saving} onClick={async () => { if (await canClose()) { resetDraft(); setEditModalOpen(false); } }}
                  className="px-5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit" disabled={saving || processingPhoto || !dirty || loading || loadFailed || !canManage}
                  className="disabled:opacity-50 px-5 py-2.5 rounded-xl bg-[#1E56A0] hover:bg-[#184580] text-xs font-bold text-white transition shadow-xs cursor-pointer"
                >
                  {saving ? 'Đang lưu…' : editingStaff ? 'Lưu thay đổi' : 'Thêm mới'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
