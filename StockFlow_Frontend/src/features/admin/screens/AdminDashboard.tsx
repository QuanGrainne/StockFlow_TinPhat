// src/features/admin/screens/AdminDashboard.tsx
// Màn hình Tổng quan Quản trị viên (Admin Dashboard)

import { ChangePasswordModal } from '@/components/layout/ChangePasswordModal';
import { logApiError } from '@/lib/api/client';
import { tabSession } from '@/lib/auth/tabSession';
import React, { useState, useEffect } from 'react';
import {
  Users,
  Shield,
  KeyRound,
  Warehouse,
  Lock,
} from 'lucide-react';
import { adminService } from '../services/adminService';

interface AdminDashboardProps {
  onNavigate: (screenId: string) => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onNavigate }) => {
  // Modal State: Đổi mật khẩu
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);

  // Thống kê dữ liệu thật từ hệ thống
  const [stats, setStats] = useState({
    totalStaff: 0,
    activeStaff: 0,
    lockedStaff: 0,
    totalRoles: 0,
    systemRoles: 0,
    customRoles: 0,
    totalWarehouses: 0,
    loading: true,
  });

  const [currentAdmin, setCurrentAdmin] = useState({
    name: 'Người dùng',
    code: '',
    title: '',
    email: '',
    initials: '',
  });

  useEffect(() => {
    let isMounted = true;
    const fetchDashboardStats = async () => {
      try {
        const [staffs, roles, warehouses] = await Promise.all([
          adminService.getStaffSummary(),
          adminService.getRoleDefinitions(),
          adminService.getWarehouseFacilities(),
        ]);

        if (!isMounted) return;

        const totalStaff = staffs.total;
        const lockedStaff = staffs.locked;
        const activeStaff = totalStaff - lockedStaff;

        const totalRoles = roles.length;
        const systemRoles = roles.filter((r) => r.isSystem).length;
        const customRoles = totalRoles - systemRoles;

        const totalWarehouses = warehouses.length;

        setStats({
          totalStaff,
          activeStaff,
          lockedStaff,
          totalRoles,
          systemRoles,
          customRoles,
          totalWarehouses,
          loading: false,
        });
      } catch (error) {
        logApiError('Error fetching dashboard stats:', error);
        if (isMounted) {
          setStats((prev) => ({ ...prev, loading: false }));
        }
      }
    };

    fetchDashboardStats();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    const rawUser = typeof window !== 'undefined' ? tabSession.get('stockflow_user') : null;
    if (rawUser) {
      try {
        const u = JSON.parse(rawUser);
        const name = u.fullName || u.username || 'Người dùng';
        const code = u.code || `NV-NV${String(u.userId || 1).padStart(3, '0')}`;
        const words = name.trim().split(/\s+/);
        const initials =
          words.length > 1
            ? (words[0][0] + words[words.length - 1][0]).toUpperCase()
            : name.slice(0, 2).toUpperCase();

        setCurrentAdmin({
          name,
          code,
          title: u.title || 'Nhân viên',
          email: u.email || '',
          initials,
        });
      } catch (e) {
        console.error(e);
      }
    }
  }, []);

  return (
    <div className="space-y-6">
      {/* 1. Top Admin Profile Card */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          {/* Avatar Profile */}
          <div className="w-16 h-16 rounded-full bg-gradient-to-tr from-blue-700 via-indigo-600 to-sky-500 text-white flex items-center justify-center font-bold text-xl ring-4 ring-blue-50 shadow-sm shrink-0">
            <span>{currentAdmin.initials}</span>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">{currentAdmin.name}</h2>
              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-[4px] bg-[#EBF4FF] text-[#2B6CB0]">
                {currentAdmin.code}
              </span>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                Đang hoạt động
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium">
              {currentAdmin.title} • {currentAdmin.email}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setPasswordModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer shadow-2xs"
          >
            <KeyRound size={14} className="text-slate-500" />
            <span>Đổi mật khẩu</span>
          </button>
        </div>
      </div>

      {/* 2. 3 Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Card 1: Tổng nhân sự */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-400 mb-3">
              <span className="text-[11px] font-bold tracking-wider uppercase text-slate-500">
                Tổng nhân sự
              </span>
              <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                <Users size={16} />
              </div>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-extrabold text-slate-900 tracking-tight">
                {stats.loading ? '...' : stats.totalStaff}
              </span>
              <span className="text-xs font-medium text-emerald-600">
                ({stats.loading ? '...' : stats.activeStaff} hoạt động)
              </span>
            </div>
          </div>
          <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-500">
              Đã khóa: {stats.loading ? '...' : stats.lockedStaff}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('admin-staff')}
              className="font-semibold text-blue-600 hover:text-blue-800 transition cursor-pointer"
            >
              Xem danh sách
            </button>
          </div>
        </div>

        {/* Card 2: Vai trò */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-400 mb-3">
              <span className="text-[11px] font-bold tracking-wider uppercase text-slate-500">
                Vai trò
              </span>
              <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Shield size={16} />
              </div>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-extrabold text-slate-900 tracking-tight">
                {stats.loading ? '...' : stats.totalRoles}
              </span>
              <span className="text-xs font-medium text-blue-600">
                ({stats.loading ? '...' : stats.systemRoles} hệ thống)
              </span>
            </div>
          </div>
          <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-500">
              Tùy chỉnh: {stats.loading ? '...' : stats.customRoles}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('admin-roles')}
              className="font-semibold text-blue-600 hover:text-blue-800 transition cursor-pointer"
            >
              Cấu hình vai trò
            </button>
          </div>
        </div>

        {/* Card 3: Cơ sở kho */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-400 mb-3">
              <span className="text-[11px] font-bold tracking-wider uppercase text-slate-500">
                Cơ sở kho
              </span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <Warehouse size={16} />
              </div>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-extrabold text-slate-900 tracking-tight">
                {stats.loading ? '...' : stats.totalWarehouses}
              </span>
              <span className="text-xs font-medium text-slate-600">Cơ sở kho</span>
            </div>
          </div>
          <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-500">Phân quyền chi tiết</span>
            <button
              type="button"
              onClick={() => onNavigate('admin-warehouse-perms')}
              className="font-semibold text-blue-600 hover:text-blue-800 transition cursor-pointer"
            >
              Phân quyền kho
            </button>
          </div>
        </div>
      </div>

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
    </div>
  );
};
