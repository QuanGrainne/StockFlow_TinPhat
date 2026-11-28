// src/components/layout/LazyAppLayout.tsx
// Khung quản lý (header + navbar) chỉ render ở client: AppLayout đọc vai trò từ localStorage (tránh lỗi hydration).
'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

const DynamicAppLayout = dynamic(() => import('./AppLayout').then((mod) => mod.AppLayout), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen items-center justify-center stockflow-brand-bg text-sm text-slate-400">Đang tải...</div>
  ),
});

/**
 * Next 16 (cacheComponents) giữ nguyên trang cũ khi rời đi (React Activity) nên quay lại một màn sẽ thấy dữ liệu cũ
 * cho tới khi tải lại trình duyệt. key = bfcacheId: mỗi lần mở màn bằng menu / Link / router.push thì dựng lại màn
 * và tải dữ liệu mới; Back / Forward của trình duyệt vẫn khôi phục màn như cũ (effect của màn tự chạy lại).
 */
export function LazyAppLayout(props: React.ComponentProps<typeof DynamicAppLayout>) {
  const { bfcacheId } = useRouter();
  return <DynamicAppLayout key={bfcacheId} {...props} />;
}
