import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from './api';
import { meOrNull } from './session';
import { RELEASES_ENABLED } from './util';
import type { Component, Customer, CustomerStatus, Department, GeoProvince, GeoWard, Me, Product, ProductType, Project, ProjectSummary, Role, Sprint, StaffMember, UserBasic, Version } from './types';

export const useMe = () => useQuery<Me | null>({
  queryKey: ['me'],
  queryFn: () => meOrNull(() => api.get<Me>('/auth/me')),
  staleTime: 60_000,
  // Server tạm không trả lời (VD đang cập nhật phiên bản): giữ nguyên phiên, thử lại đến khi được
  retry: true,
  retryDelay: (n) => Math.min(1000 * 2 ** n, 5000),
});

/** Tài khoản có quyền (theo nhóm người dùng + quyền riêng) — dùng ngoài phạm vi dự án (menu, quản trị). */
export const hasPerm = (me: Me | null | undefined, p: string) => !!me && (!!me.is_admin || !!me.permissions?.includes(p));
/** Đủ quyền trên toàn bộ chức năng Người dùng và Nhóm người dùng & phân quyền. */
const ACCOUNT_MANAGEMENT_PERMISSIONS = [
  'user.view', 'user.create', 'user.edit', 'user.delete',
  'role.view', 'role.create', 'role.edit', 'role.delete',
];
export const canManageAccountPermissions = (me: Me | null | undefined) =>
  !!me && (!!me.is_admin || ACCOUNT_MANAGEMENT_PERMISSIONS.every((permission) => hasPerm(me, permission)));
/** Phân hệ: dashboard, customer, task, project, docs, admin */
export type SubsystemKey = 'dashboard' | 'customer' | 'task' | 'project' | 'docs' | 'admin';
/** Thấy phân hệ (menu, đường dẫn): có ít nhất một ô Xem / Xem tất cả của module nào trong phân hệ (máy chủ tính, trả về ở /auth/me) */
export const hasSubsystem = (me: Me | null | undefined, key: SubsystemKey) =>
  !!me && (!!me.is_admin || (me.subsystems ? me.subsystems.includes(key) : key === 'project' && !!me.project_module));
/** Thấy phân hệ Dự án: có ít nhất một ô Xem của phân hệ Dự án */
export const hasProjectModule = (me: Me | null | undefined) => hasSubsystem(me, 'project');

export const useProjects = () => useQuery<ProjectSummary[]>({ queryKey: ['projects'], queryFn: () => api.get('/projects') });

export const useProject = (key?: string) => useQuery<Project>({
  queryKey: ['project', key],
  queryFn: () => api.get(`/projects/${key}`),
  enabled: !!key,
});

export const useSprints = (key?: string, state?: string) => useQuery<Sprint[]>({
  queryKey: ['sprints', key, state],
  queryFn: () => api.get(`/projects/${key}/sprints${state ? `?state=${state}` : ''}`),
  enabled: !!key,
});

export const useCustomerStatuses = () => useQuery<CustomerStatus[]>({ queryKey: ['customer-statuses'], queryFn: () => api.get('/customer-statuses') });
export const useStaff = () => useQuery<StaffMember[]>({ queryKey: ['staff'], queryFn: () => api.get('/staff') });
/** Tên khách hàng (gợi ý cho ô Tên khách hàng của dự án) — ai đăng nhập cũng xem được */
/** Danh mục Loại sản phẩm & Sản phẩm (chọn cho khách hàng) */
export const useProductTypes = () => useQuery<ProductType[]>({ queryKey: ['product-types'], queryFn: () => api.get('/products/types') });
export const useProducts = () => useQuery<Product[]>({ queryKey: ['products'], queryFn: () => api.get('/products') });
/** Danh mục địa chính: tỉnh/thành phố; phường/xã của một tỉnh */
export const useProvinces = () => useQuery<GeoProvince[]>({ queryKey: ['geo-provinces'], queryFn: () => api.get('/geo/provinces'), staleTime: 300_000 });
export const useWards = (province?: string | null) => useQuery<GeoWard[]>({
  queryKey: ['geo-wards', province], queryFn: () => api.get(`/geo/wards?province=${province}`), enabled: !!province, staleTime: 300_000,
});
export const useDepartments = () => useQuery<Department[]>({ queryKey: ['departments'], queryFn: () => api.get('/departments') });
export const useCustomerNames = () => useQuery<Pick<Customer, 'id' | 'name'>[]>({ queryKey: ['customer-names'], queryFn: () => api.get('/customers/names') });
export const useUsersBasic = () => useQuery<UserBasic[]>({ queryKey: ['users-basic'], queryFn: () => api.get('/users/basic') });
/** Tài khoản đã khóa do nghỉ việc (họ tên, vị trí) — chỉ để ghi "(đã khóa)" và cho ô lọc, không để chọn mới */
export const useLockedUsers = () => useQuery<Pick<UserBasic, 'id' | 'full_name' | 'positions'>[]>({ queryKey: ['users-locked'], queryFn: () => api.get('/users/locked') });
export const useComponents = (key?: string) => useQuery<Component[]>({
  queryKey: ['components', key],
  queryFn: () => api.get(`/projects/${key}/components`),
  enabled: !!key,
});

export const useVersions = (key?: string) => useQuery<Version[]>({
  queryKey: ['versions', key],
  queryFn: () => api.get(`/projects/${key}/versions`),
  enabled: RELEASES_ENABLED && !!key,
});

export const useRoles = () => useQuery<Role[]>({ queryKey: ['roles'], queryFn: () => api.get('/roles') });

/** Mở issue dạng cửa sổ nổi trên trang hiện tại thông qua tham số ?issue=KEY */
export function useIssueModal() {
  const [params, setParams] = useSearchParams();
  const open = useCallback((key: string) => {
    setParams((p) => { const n = new URLSearchParams(p); n.set('issue', key); return n; });
  }, [setParams]);
  const close = useCallback(() => {
    setParams((p) => { const n = new URLSearchParams(p); n.delete('issue'); return n; });
  }, [setParams]);
  return { current: params.get('issue'), open, close };
}

export const can = (perms: string[] | undefined, p: string) => !!perms?.includes(p);
