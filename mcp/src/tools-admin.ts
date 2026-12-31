/** Tool danh mục, tài khoản, phân quyền, nhật ký, hướng dẫn sử dụng */
import { z } from 'zod';
import type { QldaClient } from './client.ts';
import { compact, id, nullableId, type ToolFn } from './common.ts';

/** Đường dẫn API của từng danh mục */
const CATALOGS = {
  departments: '/departments', staff: '/staff', products: '/products', 'product-types': '/products/types',
  'customer-statuses': '/customer-statuses', provinces: '/geo/provinces', wards: '/geo/wards',
} as const;
type Catalog = keyof typeof CATALOGS;
const names = Object.keys(CATALOGS) as [Catalog, ...Catalog[]];
const itemPath = (catalog: Catalog, item: string | number) => `${CATALOGS[catalog]}/${encodeURIComponent(String(item))}`;
/** Mật khẩu tạm không đưa vào hội thoại với trợ lý AI */
const withoutPassword = (r: any) => { const { password: _p, ...rest } = r ?? {}; return { ...rest, note: 'Mật khẩu tạm là mật khẩu mặc định của hệ thống; người dùng phải đổi khi đăng nhập.' }; };

export function registerAdminTools(tool: ToolFn, api: QldaClient) {
  // -------------------------------------------------------------------------
  // Danh mục
  // -------------------------------------------------------------------------
  tool('qlda_list_catalog', 'read',
    'Danh mục: departments (phòng ban), staff (nhân sự), products, product-types, customer-statuses, provinces, wards (cần province_code).', {
      catalog: z.enum(names), province_code: z.string().optional().describe('Mã tỉnh, chỉ dùng cho wards'),
    }, ({ catalog, province_code }) => api.get(CATALOGS[catalog], { province: catalog === 'wards' ? province_code : undefined }));
  tool('qlda_save_catalog_item', 'write',
    'Thêm (bỏ trống item) hoặc sửa một mục danh mục. data theo danh mục: departments {code, name, parent_id, manager_ids}; '
    + 'staff {user_id (khi thêm), department_id, positions: [bgd|kd|am|ba_pm|dev|tester|hc], note}; products {name, type_id, description}; product-types {name}; '
    + 'customer-statuses {name, is_active (chỉ khi sửa)}; provinces {code, name}; wards {code, name, province_code}.', {
      catalog: z.enum(names), item: z.union([id, z.string()]).optional().describe('ID mục cần sửa (provinces, wards: mã)'), data: z.record(z.unknown()),
    }, ({ catalog, item, data }) => (item !== undefined ? api.patch(itemPath(catalog, item), data) : api.post(CATALOGS[catalog], data)));
  tool('qlda_delete_catalog_item', 'delete', 'Xóa một mục danh mục (staff: bỏ khỏi phòng ban, tài khoản vẫn còn). customer-statuses không xóa: ngừng dùng bằng qlda_save_catalog_item {is_active: false}.', {
    catalog: z.enum(['departments', 'staff', 'products', 'product-types', 'provinces', 'wards']), item: z.union([id, z.string()]).describe('ID mục (provinces, wards: mã)'),
  }, ({ catalog, item }) => api.del(itemPath(catalog, item)));
  tool('qlda_order_customer_statuses', 'write', 'Sắp xếp thứ tự tình trạng khách hàng.', { ids: z.array(id).min(1).describe('Đủ mọi ID theo thứ tự mới') },
    ({ ids }) => api.put('/customer-statuses/order', { ids }));

  // -------------------------------------------------------------------------
  // Tài khoản
  // -------------------------------------------------------------------------
  tool('qlda_list_accounts', 'read', 'Danh sách tài khoản đầy đủ (nhóm, trạng thái, dự án tham gia) — cần quyền Người dùng – Xem. locked_only = chỉ họ tên người đã khóa do nghỉ việc.',
    { locked_only: z.boolean().optional() }, ({ locked_only }) => api.get(locked_only ? '/users/locked' : '/users'));
  tool('qlda_save_account', 'delete', 'Tạo (bỏ trống user_id) hoặc sửa tài khoản; is_active = false để khóa, true để mở khóa.', {
    user_id: id.optional(), username: z.string().optional().describe('Chỉ khi tạo'), full_name: z.string().optional(), email: z.string().nullable().optional(),
    default_role_id: id.optional().describe('ID nhóm quyền (qlda_list_roles); bắt buộc khi tạo'),
    department_id: nullableId.optional().describe('Bắt buộc khi tạo'),
    positions: z.array(z.enum(['bgd', 'kd', 'am', 'ba_pm', 'dev', 'tester', 'hc'])).optional().describe('Vị trí, phải thuộc phòng ban'),
    is_active: z.boolean().optional().describe('Chỉ khi sửa'),
  }, async ({ user_id, username, is_active, ...a }) => (user_id
    ? api.patch(`/users/${user_id}`, compact({ ...a, is_active }))
    : withoutPassword(await api.post('/users', compact({ ...a, username })))));
  tool('qlda_reset_account_password', 'delete', 'Đặt lại mật khẩu về mật khẩu tạm; thu hồi phiên đăng nhập và API key của người đó.', { user_id: id },
    async ({ user_id }) => withoutPassword(await api.post(`/users/${user_id}/reset-password`)));
  tool('qlda_delete_account', 'delete', 'Xóa hẳn tài khoản (chỉ tài khoản đã khóa, chưa từng đăng nhập, chưa có dữ liệu).', { user_id: id },
    ({ user_id }) => api.del(`/users/${user_id}`));
  tool('qlda_update_my_profile', 'write', 'Sửa hồ sơ của tôi và loại thông báo muốn nhận.', {
    full_name: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), job_title: z.string().optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    notify: z.object({
      mention: z.boolean().optional(), assigned: z.boolean().optional(), comment: z.boolean().optional(), status: z.boolean().optional(), flag: z.boolean().optional(),
    }).optional(),
  }, async ({ theme, notify, ...info }) => {
    // API hồ sơ ghi đè cả 4 trường: lấy giá trị hiện tại bù vào trường không đổi
    if (Object.values(info).some((v) => v !== undefined)) {
      const me = await api.get('/auth/me');
      await api.patch('/auth/profile', { full_name: me.full_name, email: me.email, phone: me.phone, job_title: me.job_title, ...compact(info) });
    }
    if (theme || notify) await api.put('/auth/preferences', compact({ theme, notify }));
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Phân quyền, nhật ký
  // -------------------------------------------------------------------------
  tool('qlda_list_roles', 'read', 'Các nhóm quyền và quyền của từng nhóm. include_catalog = kèm danh mục mọi mã quyền theo phân hệ.', { include_catalog: z.boolean().optional() },
    async ({ include_catalog }) => ({ roles: await api.get('/roles'), ...(include_catalog ? { catalog: await api.get('/permissions') } : {}) }));
  tool('qlda_save_role', 'delete', 'Tạo (bỏ trống role_id) hoặc sửa nhóm quyền. permissions thay TOÀN BỘ quyền của nhóm.', {
    role_id: id.optional(), name: z.string().optional(), description: z.string().nullable().optional(), permissions: z.array(z.string()).optional().describe('Mã quyền, VD "issue.view"'),
  }, ({ role_id, ...a }) => (role_id ? api.patch(`/roles/${role_id}`, compact(a)) : api.post('/roles', compact(a))));
  tool('qlda_delete_role', 'delete', 'Xóa nhóm quyền không còn ai dùng.', { role_id: id }, ({ role_id }) => api.del(`/roles/${role_id}`));
  tool('qlda_get_user_permissions', 'read', 'Quyền của một người: theo nhóm, cấp thêm riêng, quyền thực tế.', { user_id: id },
    ({ user_id }) => api.get(`/users/${user_id}/permissions`));
  tool('qlda_set_user_permissions', 'delete', 'Đặt quyền cấp thêm riêng cho một người (ngoài quyền của nhóm); thay TOÀN BỘ danh sách cấp thêm cũ.', {
    user_id: id, permissions: z.array(z.string()).describe('Mã quyền cấp thêm; danh sách rỗng = bỏ hết quyền cấp thêm'),
  }, ({ user_id, permissions }) => api.put(`/users/${user_id}/permissions`, { overrides: Object.fromEntries(permissions.map((p) => [p, 'allow'])) }));
  tool('qlda_audit_log', 'read', 'Nhật ký hệ thống (cần quyền Người dùng – Xem).', {
    action: z.string().optional(), user: z.string().optional(), q: z.string().optional(), limit: z.number().int().min(1).max(2000).default(100),
  }, (a) => api.get('/audit', a));

  // -------------------------------------------------------------------------
  // Hướng dẫn sử dụng
  // -------------------------------------------------------------------------
  tool('qlda_list_help_articles', 'read', 'Bài hướng dẫn đã được sửa hoặc thêm trên tool (bài gốc nằm trong giao diện web, không có ở đây).', {}, () => api.get('/help'));
  tool('qlda_save_help_article', 'write', 'Sửa hoặc thêm bài hướng dẫn (chỉ Quản trị hệ thống); ghi đè cả bài.', {
    article_id: z.string().describe('Mã bài: chữ thường không dấu, số, gạch ngang'), title: z.string(), body: z.string().describe('Nội dung Markdown'),
    section: z.enum(['start', 'general', 'dashboard', 'customer', 'project', 'docs', 'admin']), module: z.string().optional(),
    is_custom: z.boolean().describe('true = bài thêm mới, false = sửa bài có sẵn'),
  }, ({ article_id, ...a }) => api.put(`/help/${encodeURIComponent(article_id)}`, compact(a)));
  tool('qlda_delete_help_article', 'delete', 'Bài có sẵn: khôi phục bản gốc; bài thêm mới: xóa hẳn.', { article_id: z.string() },
    ({ article_id }) => api.del(`/help/${encodeURIComponent(article_id)}`));
}
