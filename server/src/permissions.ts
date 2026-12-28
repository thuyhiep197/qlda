import { ADMIN_ROLE_NAME, all, get, run } from './db.ts';
import { isLegacyPermissionList } from './perm-legacy.ts';
import { linkedProjectIds } from './customer-access.ts';
import { inIds, reportIds, teamIds } from './team.ts';

// ---------------------------------------------------------------------------
// Danh mục phân quyền: Phân hệ → Module → Chức năng → Hành động (Xem, Thêm, Sửa, Xóa, Tải, Import, Xem tất cả).
// Xem = chỉ khách hàng / dự án mình tham gia; Xem tất cả = mọi khách hàng / dự án (quyền Thêm, Sửa, Xóa đang có áp dụng trên tất cả).
// Mã quyền = "<chức năng>.<hành động>", VD: issue.create, plan.export.
// Ô nào mang nghĩa riêng (VD cột Xóa = Lưu trữ) thì ghi trong actionLabels và hiện ngay trong ô.
// Nhóm người dùng (vai trò) là một tập mã quyền; mỗi người dùng có thể được cho phép thêm / chặn riêng từng quyền.
// ---------------------------------------------------------------------------
export const ACTIONS = { view: 'Xem', create: 'Thêm', edit: 'Sửa', delete: 'Xóa', export: 'Tải', import: 'Import', view_all: 'Xem tất cả' } as const;
export type Action = keyof typeof ACTIONS;

export interface FeatureDef {
  key: string; label: string; hint?: string; actions: Action[];
  actionHints?: Partial<Record<Action, string>>;
  /** Tên riêng của hành động ở chức năng này (hiện trong ô), VD delete → Lưu trữ */
  actionLabels?: Partial<Record<Action, string>>;
}
/** Module (nhóm chức năng) thuộc một phân hệ */
export interface FeatureGroup { key: string; label: string; subsystem: string; features: FeatureDef[] }

export const SUBSYSTEMS = [
  { key: 'dashboard', label: 'Phân hệ Dashboard' },
  { key: 'customer', label: 'Phân hệ Khách hàng' },
  { key: 'task', label: 'Phân hệ Công việc' },
  { key: 'project', label: 'Phân hệ Dự án' },
  { key: 'docs', label: 'Phân hệ Tài liệu nội bộ' },
  { key: 'admin', label: 'Phân hệ Quản trị' },
] as const;

export const FEATURE_GROUPS: FeatureGroup[] = [
  // ---- Phân hệ Dashboard ----
  {
    key: 'dashboard', label: 'Module Dashboard', subsystem: 'dashboard', features: [
      { key: 'dashboard', label: 'Dashboard', hint: 'Trang tổng quan; các khối bên trong hiện theo quyền của phân hệ Khách hàng / Dự án', actions: ['view'] },
    ],
  },
  // ---- Phân hệ Khách hàng ----
  {
    key: 'crm', label: 'Module Khách hàng', subsystem: 'customer', features: [
      { key: 'customer', label: 'Thông tin khách hàng', hint: 'Cơ quan/đơn vị, đầu mối, Sale, AM', actions: ['view', 'create', 'edit', 'delete', 'view_all'],
        actionLabels: { delete: 'Lưu trữ' },
        actionHints: { view: 'Chỉ khách hàng, dự án mình hoặc nhân viên mình quản lý trực tiếp phụ trách, thực hiện, phối hợp', delete: 'Lưu trữ / mở lại khách hàng (ẩn khỏi danh sách)',
          view_all: 'Mọi khách hàng, dự án của khách hàng; các quyền Thêm, Sửa, Xóa đang có áp dụng trên tất cả' } },
    ],
  },
  {
    key: 'crm_project', label: 'Module Dự án của khách hàng', subsystem: 'customer', features: [
      { key: 'sales_project', label: 'Dự án của khách hàng', actions: ['view', 'create', 'edit', 'delete'],
        actionLabels: { delete: 'Lưu trữ' }, actionHints: { delete: 'Lưu trữ / mở lại dự án (ẩn khỏi danh sách)' } },
    ],
  },
  {
    key: 'crm_journey', label: 'Module Hành trình', subsystem: 'customer', features: [
      { key: 'journey', label: 'Hành trình (quy trình I–IV)', actions: ['view', 'create', 'edit', 'delete'],
        actionLabels: { create: 'Áp dụng mẫu, thêm bước', edit: 'Cập nhật bước', delete: 'Bỏ bước' },
        actionHints: { edit: 'Trạng thái, người thực hiện / phối hợp, hạn, nhắc nhở của bước' } },
    ],
  },
  {
    key: 'crm_task', label: 'Module Công việc', subsystem: 'customer', features: [
      { key: 'ctask', label: 'Công việc', hint: 'Việc chung của khách hàng và việc của từng dự án', actions: ['view', 'create', 'edit', 'delete'],
        actionHints: { delete: 'Xóa việc của người khác (việc mình tạo luôn xóa được)' } },
    ],
  },
  {
    key: 'crm_file', label: 'Module Tài liệu', subsystem: 'customer', features: [
      { key: 'cfile', label: 'Tài liệu', hint: 'Tài liệu của khách hàng, của dự án, kết quả của bước', actions: ['view', 'create', 'delete', 'export'],
        actionLabels: { create: 'Tải lên', export: 'Tải về' }, actionHints: { delete: 'Xóa tài liệu của người khác (của mình luôn xóa được)' } },
    ],
  },
  {
    key: 'crm_talk', label: 'Module Trao đổi', subsystem: 'customer', features: [
      { key: 'ctalk', label: 'Trao đổi', hint: 'Làm việc với khách hàng và thảo luận nội bộ', actions: ['view', 'create', 'delete'],
        actionHints: { view: 'Xem trao đổi, lịch gọi điện và cảnh báo lịch gọi', create: 'Thêm trao đổi; đặt, sửa, xác nhận lịch gọi',
          delete: 'Xóa trao đổi / lịch gọi của người khác (của mình luôn xóa được)' } },
    ],
  },
  // ---- Phân hệ Công việc: gom việc của phân hệ Khách hàng về một màn, quyền riêng ----
  {
    key: 'task', label: 'Module Công việc', subsystem: 'task', features: [
      { key: 'task_screen', label: 'Công việc', hint: 'Công việc ở mọi khách hàng, dự án của khách hàng; quyền riêng của phân hệ này, không phụ thuộc phân hệ Khách hàng', actions: ['view', 'create', 'edit', 'delete', 'view_all'],
        actionHints: { view: 'Vào phân hệ Công việc; chỉ thấy việc được giao, việc đã giao của mình và của nhân viên mình quản lý trực tiếp', create: 'Giao việc ở khách hàng, dự án mình liên quan',
          delete: 'Xóa việc của người khác (việc mình tạo luôn xóa được)', view_all: 'Công việc của mọi nhân viên; các quyền Thêm, Sửa, Xóa đang có áp dụng trên tất cả' } },
    ],
  },
  // ---- Phân hệ Dự án ----
  {
    key: 'project', label: 'Module Thông tin dự án', subsystem: 'project', features: [
      { key: 'project', label: 'Dự án', hint: 'Thông tin, thành viên, trạng thái & quy trình; không tích Xem tất cả thì chỉ vào dự án mình hoặc nhân viên mình quản lý trực tiếp là thành viên', actions: ['view', 'create', 'edit', 'delete', 'view_all'],
        actionLabels: { delete: 'Lưu trữ' }, actionHints: { view: 'Xem tab Thông tin dự án', delete: 'Lưu trữ / khôi phục dự án', view_all: 'Vào mọi dự án (không cần là thành viên); các quyền đang có áp dụng trên tất cả' } },
    ],
  },
  {
    key: 'monitor', label: 'Module Kế hoạch', subsystem: 'project', features: [
      { key: 'plan', label: 'Kế hoạch chi tiết & tổng quan', actions: ['view', 'export'], actionHints: { export: 'Xuất Excel kế hoạch' } },
    ],
  },
  {
    key: 'planning', label: 'Module Sprint & Backlog', subsystem: 'project', features: [
      { key: 'sprint', label: 'Sprint', hint: 'Bảng sprint đang chạy; tạo, sửa, bắt đầu, hoàn thành, xóa sprint', actions: ['view', 'create', 'edit', 'delete'] },
      { key: 'backlog', label: 'Backlog', hint: 'Sắp xếp, kéo issue vào sprint', actions: ['view', 'edit'] },
    ],
  },
  {
    key: 'work', label: 'Module Công việc', subsystem: 'project', features: [
      { key: 'search', label: 'Danh sách & tìm kiếm issue', actions: ['view', 'export'], actionHints: { export: 'Xuất Excel danh sách issue' } },
      { key: 'issue', label: 'Issue (Epic, Story, Task, Bug, Sub-task)', actions: ['view', 'create', 'edit', 'delete', 'import'],
        actionHints: { view: 'Mở xem chi tiết issue, xem kế hoạch', edit: 'Sửa mọi issue', import: 'Nhập issue hàng loạt từ Excel/CSV' } },
      { key: 'issue_own', label: 'Issue của mình', hint: 'Issue do mình tạo hoặc được giao', actions: ['edit'] },
      { key: 'assign', label: 'Giao việc', hint: 'Đổi người thực hiện', actions: ['edit'] },
      { key: 'transition', label: 'Chuyển trạng thái', actions: ['edit'] },
      { key: 'comment', label: 'Bình luận', actions: ['view', 'create', 'edit', 'delete'],
        actionHints: { edit: 'Sửa bình luận của người khác (của mình luôn sửa được)', delete: 'Xóa bình luận của người khác' } },
      { key: 'attachment', label: 'Tệp đính kèm', actions: ['view', 'create', 'delete', 'export'],
        actionHints: { delete: 'Xóa tệp của người khác (của mình luôn xóa được)', export: 'Tải tệp về máy' } },
      { key: 'worklog', label: 'Ghi thời gian làm việc', actions: ['view', 'create', 'delete'],
        actionHints: { delete: 'Xóa giờ của người khác (của mình luôn xóa được)' } },
    ],
  },
  // ---- Phân hệ Tài liệu nội bộ ----
  {
    key: 'docs', label: 'Module Tài liệu', subsystem: 'docs', features: [
      { key: 'document', label: 'Tài liệu nội bộ', hint: 'Thư mục nhiều cấp; không tích Xem tất cả thì chỉ thấy tệp mình tải lên. Sửa / xóa của mình theo ô Thêm, của người khác theo ô Sửa / Xóa',
        actions: ['view', 'view_all', 'create', 'edit', 'delete', 'export'], actionLabels: { export: 'Tải về' },
        actionHints: { view: 'Xem: thấy mọi thư mục, chỉ thấy tệp mình tải lên', view_all: 'Xem tệp của mọi người',
          create: 'Tạo thư mục, tải lên; sửa / xóa tài liệu của mình', edit: 'Đổi tên, chuyển thư mục / tài liệu của người khác',
          delete: 'Xóa thư mục / tài liệu của người khác', export: 'Tải về' } },
    ],
  },
  // ---- Phân hệ Quản trị ----
  {
    key: 'system', label: 'Module Người dùng & phân quyền', subsystem: 'admin', features: [
      { key: 'user', label: 'Người dùng', hint: 'Tài khoản, đặt lại mật khẩu', actions: ['view', 'create', 'edit', 'delete'], actionLabels: { delete: 'Khóa' }, actionHints: { delete: 'Khóa tài khoản' } },
      { key: 'role', label: 'Nhóm người dùng & phân quyền', actions: ['view', 'create', 'edit', 'delete'] },
    ],
  },
  {
    key: 'catalog', label: 'Module Danh mục', subsystem: 'admin', features: [
      { key: 'department', label: 'Phòng ban (sơ đồ tổ chức)', hint: 'Ban Giám đốc và các phòng; nhân sự thuộc phòng ban', actions: ['view', 'create', 'edit', 'delete'] },
      { key: 'geo', label: 'Danh mục địa chính', hint: 'Tỉnh/thành phố, phường/xã dùng để chọn địa chỉ khách hàng', actions: ['view', 'create', 'edit', 'delete'] },
      { key: 'cstatus', label: 'Tình trạng khách hàng', hint: 'Danh mục tình trạng chọn cho khách hàng; kéo thả để sắp xếp thứ tự hiển thị', actions: ['view', 'create', 'edit', 'delete'],
        actionLabels: { delete: 'Ngừng sử dụng' }, actionHints: { delete: 'Ngừng / dùng lại một tình trạng (khách hàng đang ở tình trạng đó giữ nguyên)' } },
      { key: 'product', label: 'Danh mục Loại sản phẩm & Sản phẩm', hint: 'Sản phẩm kèm mô tả, dùng để chọn cho dự án của khách hàng', actions: ['view', 'create', 'edit', 'delete'] },
      { key: 'staff', label: 'Nhân sự', hint: 'Xếp tài khoản vào phòng ban, chọn vị trí (BGĐ, KD, AM, BA/PM, Dev, Tester, HC) và quản lý', actions: ['view', 'create', 'edit', 'delete'] },
    ],
  },
];

export type Permission = string;
export const ALL_PERMISSIONS: Permission[] = FEATURE_GROUPS.flatMap((g) => g.features.flatMap((f) => f.actions.map((a) => `${f.key}.${a}`)));
const VALID = new Set(ALL_PERMISSIONS);
/** Mã quyền thuộc phân hệ Dự án */
export const PROJECT_MODULE_PERMISSIONS: Permission[] = FEATURE_GROUPS.filter((g) => g.subsystem === 'project')
  .flatMap((g) => g.features.flatMap((f) => f.actions.map((a) => `${f.key}.${a}`)));
/** Ô Xem (view / view_all) của từng phân hệ: có ít nhất một ô Xem của module nào trong phân hệ mới thấy phân hệ (menu, đường dẫn, API) */
export const SUBSYSTEM_VIEW_CELLS: Record<string, Permission[]> = Object.fromEntries(SUBSYSTEMS.map((s) => [s.key,
  FEATURE_GROUPS.filter((g) => g.subsystem === s.key).flatMap((g) => g.features.flatMap((f) =>
    f.actions.filter((a) => a === 'view' || a === 'view_all').map((a) => `${f.key}.${a}`)))]));
export const hasSubsystem = (perms: Set<Permission>, key: string) => (SUBSYSTEM_VIEW_CELLS[key] ?? []).some((p) => perms.has(p));
/** Các phân hệ tài khoản thấy được, theo thứ tự trong SUBSYSTEMS */
export const visibleSubsystems = (perms: Set<Permission>): string[] => SUBSYSTEMS.map((s) => s.key).filter((k) => hasSubsystem(perms, k));
/** Có ít nhất một ô Xem của phân hệ Dự án mới thấy phân hệ Dự án và vào được dự án (kể cả dự án mình là thành viên / liên kết với khách hàng) */
export const hasProjectModule = (perms: Set<Permission>) => hasSubsystem(perms, 'project');
/** Màn hình dùng danh sách issue (Danh sách issue, Kế hoạch, Sprint đang chạy, Backlog): có một trong các ô Xem này mới lấy được danh sách */
export const ISSUE_LIST_VIEWS: Permission[] = ['search.view', 'plan.view', 'sprint.view', 'backlog.view'];
export const canListIssues = (perms: Set<Permission>) => ISSUE_LIST_VIEWS.some((p) => perms.has(p));

/**
 * Mã quyền gộp dùng trong code từ trước (vẫn kiểm tra ở nhiều nơi) — suy ra từ quyền mới.
 * VD 'sprint.manage' = được sắp xếp backlog/đổi sprint của issue.
 */
const DERIVED: Record<string, string[]> = {
  'issue.edit_own': ['issue_own.edit'],
  'issue.assign': ['assign.edit'],
  'issue.transition': ['transition.edit'],
  'sprint.manage': ['backlog.edit'],
  'project.admin': ['project.edit'],
  'attachment.delete_any': ['attachment.delete'],
};
function withDerived(set: Set<Permission>) {
  for (const [k, from] of Object.entries(DERIVED)) if (from.some((p) => set.has(p))) set.add(k);
  return set;
}

// ---------------------------------------------------------------------------
// Chuyển quyền kiểu cũ (danh sách quyền phẳng) sang ma trận chức năng × hành động — chạy 1 lần khi khởi động
// ---------------------------------------------------------------------------
const OLD_KEYS = ['project.admin', 'sprint.manage', 'issue.create', 'issue.edit', 'issue.edit_own', 'issue.assign', 'issue.transition',
  'issue.delete', 'issue.import', 'comment.create', 'comment.delete_any', 'attachment.create', 'attachment.delete_any'];
const OLD_MAP: Record<string, string[]> = {
  'issue.create': ['issue.create'], 'issue.edit': ['issue.edit'], 'issue.edit_own': ['issue_own.edit'], 'issue.assign': ['assign.edit'],
  'issue.transition': ['transition.edit', 'worklog.create'], 'issue.delete': ['issue.delete'], 'issue.import': ['issue.import'],
  'sprint.manage': ['sprint.create', 'sprint.edit', 'sprint.delete', 'backlog.edit'],
  'project.admin': ['project.edit', 'worklog.delete'],
  'comment.create': ['comment.create'], 'comment.delete_any': ['comment.edit', 'comment.delete'],
  'attachment.create': ['attachment.create'], 'attachment.delete_any': ['attachment.delete'],
};
/** Ô quyền mọi nhóm mặc định đều có (khớp migration v30): Dashboard, Tài liệu nội bộ (xem, xem tất cả, thêm, tải về) */
export const EVERYONE_PERMISSIONS: Permission[] = ['dashboard.view', 'document.view', 'document.view_all', 'document.create', 'document.export'];
const EVERYONE = EVERYONE_PERMISSIONS;
// Người trực tiếp làm việc thấy mọi màn hình; người chỉ theo dõi (Người xem, Phối hợp) chỉ thấy Dashboard & Kế hoạch
const VIEW_WORKER = ['project.view', 'plan.view', 'plan.export', 'search.view', 'search.export',
  'issue.view', 'comment.view', 'attachment.view', 'attachment.export', 'worklog.view', 'sprint.view', 'backlog.view'];
const VIEW_FOLLOWER = ['project.view', 'plan.view', 'plan.export', 'issue.view', 'comment.view', 'attachment.view', 'attachment.export'];

export function convertLegacyPermissions(old: string[]): Permission[] {
  const worker = old.some((p) => ['issue.create', 'issue.edit', 'issue.edit_own', 'issue.transition'].includes(p));
  const out = new Set<Permission>([...(worker ? VIEW_WORKER : VIEW_FOLLOWER), ...EVERYONE]);
  for (const p of old) for (const n of OLD_MAP[p] ?? []) out.add(n);
  if (OLD_KEYS.every((k) => old.includes(k))) ALL_PERMISSIONS.forEach((p) => out.add(p)); // vai trò toàn quyền cũ (BA Lead)
  return ALL_PERMISSIONS.filter((p) => out.has(p));
}

/** Nhóm người dùng còn lưu quyền kiểu cũ → chuyển sang kiểu mới, giữ nguyên năng lực (xem perm-legacy.ts). */
export function upgradeRolePermissions() {
  for (const r of all<{ id: number; name: string; permissions: string }>('SELECT id, name, permissions FROM roles')) {
    let p: string[] = [];
    try { p = JSON.parse(r.permissions); } catch { /* quyền hỏng → coi như rỗng */ }
    if (!isLegacyPermissionList(p, OLD_KEYS, ALL_PERMISSIONS)) continue;
    run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify(convertLegacyPermissions(p)), r.id);
    console.log(`[permissions] chuyển nhóm "${r.name}" sang phân quyền theo chức năng`);
  }
}

export const cleanPermissionList = (v: unknown): Permission[] => (Array.isArray(v) ? ALL_PERMISSIONS.filter((p) => v.includes(p)) : []);
export const isPermission = (p: string) => VALID.has(p);

/** Xem tiến độ phân hệ Dự án (không sửa) */
const PROJECT_VIEW: Permission[] = ['project.view', 'plan.view', 'plan.export', 'issue.view', 'comment.view', 'attachment.view', 'attachment.export'];
/** Nhóm Kinh doanh / AM: dùng phân hệ Khách hàng (khách hàng mình phụ trách, thực hiện, phối hợp); phân hệ Dự án chỉ xem tiến độ (khớp migration v22) */
export const SALES_PERMISSIONS: Permission[] = [...EVERYONE_PERMISSIONS, ...PROJECT_VIEW,
  'customer.view', 'customer.create', 'customer.edit', 'sales_project.view', 'sales_project.create', 'sales_project.edit',
  'journey.view', 'journey.create', 'journey.edit', 'journey.delete', 'ctask.view', 'ctask.create', 'ctask.edit',
  'cfile.view', 'cfile.create', 'cfile.export', 'ctalk.view', 'ctalk.create', 'product.view', 'geo.view', 'department.view', 'staff.view'];
/** Nhóm Ban Giám đốc: như Kinh doanh (thêm / sửa trên khách hàng, dự án mình phụ trách) + xem tất cả khách hàng */
export const BOARD_PERMISSIONS: Permission[] = [...SALES_PERMISSIONS, 'customer.view_all'];

export const DEFAULT_ROLES: { name: string; description: string; permissions: Permission[] }[] = [
  { name: 'BA Lead', description: 'Toàn quyền: quản trị dự án, xóa issue, quản trị hệ thống', permissions: ALL_PERMISSIONS },
  { name: 'BA', description: 'Kiêm PM, BA và Tester: quản lý backlog/sprint, giao việc, sửa mọi issue, kiểm thử',
    permissions: convertLegacyPermissions(['sprint.manage', 'issue.create', 'issue.edit', 'issue.edit_own', 'issue.assign', 'issue.transition', 'issue.import', 'comment.create', 'attachment.create']) },
  { name: 'Techlead', description: 'Lập kế hoạch kỹ thuật, giao việc cho Dev, quản lý sprint',
    permissions: convertLegacyPermissions(['sprint.manage', 'issue.create', 'issue.edit', 'issue.edit_own', 'issue.assign', 'issue.transition', 'issue.import', 'comment.create', 'attachment.create']) },
  { name: 'Dev', description: 'Thực hiện công việc được giao',
    permissions: convertLegacyPermissions(['issue.create', 'issue.edit_own', 'issue.transition', 'comment.create', 'attachment.create']) },
  { name: 'Người xem', description: 'Khách hàng/lãnh đạo: xem tiến độ và bình luận', permissions: convertLegacyPermissions(['comment.create']) },
  { name: 'Kinh doanh', description: 'Phòng Kinh doanh (Sale): khách hàng, dự án của khách hàng, hành trình bán hàng; xem tiến độ dự án sản xuất', permissions: SALES_PERMISSIONS },
  { name: 'AM', description: 'Phòng Kinh doanh (AM): chăm sóc khách hàng, dự án của khách hàng, hành trình bán hàng; xem tiến độ dự án sản xuất', permissions: SALES_PERMISSIONS },
  { name: 'Ban Giám đốc', description: 'Như Kinh doanh (thêm, sửa trên khách hàng, dự án mình phụ trách) + xem tất cả khách hàng, dự án của khách hàng', permissions: BOARD_PERMISSIONS },
];

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export const forbidden = (msg = 'Bạn không có quyền thực hiện thao tác này') => new HttpError(403, msg);
export const notFound = (msg = 'Không tìm thấy') => new HttpError(404, msg);
export const badRequest = (msg: string) => new HttpError(400, msg);

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  email: string | null;
  is_admin: number;
  must_change_password: number;
}

/** Quyền thực tế của tài khoản (mọi dự án): quyền của nhóm người dùng + quyền cấp thêm riêng cho người dùng (không chặn bớt quyền nhóm). */
export function userPermissions(user: Pick<AuthUser, 'id' | 'is_admin'>, fallbackRoleId?: number | null): Set<Permission> {
  if (user.is_admin) return withDerived(new Set(ALL_PERMISSIONS));
  const row = get<{ permissions: string }>(
    'SELECT r.permissions FROM roles r WHERE r.id = COALESCE((SELECT default_role_id FROM users WHERE id = ?), ?)', user.id, fallbackRoleId ?? null);
  let base: string[] = [];
  try { base = row ? JSON.parse(row.permissions) : []; } catch { /* nhóm lỗi → không có quyền */ }
  const set = new Set<Permission>(base.filter(isPermission));
  for (const o of all<{ permission: string }>("SELECT permission FROM user_permissions WHERE user_id = ? AND effect = 'allow'", user.id)) set.add(o.permission);
  return withDerived(set);
}

/**
 * Kiểm tra quyền hiệu lực (quyền nhóm + quyền cấp riêng) trên toàn bộ hai chức năng
 * Người dùng và Nhóm người dùng & phân quyền. Nhóm Quản trị hệ thống vẫn dành riêng
 * cho tài khoản quản trị hệ thống.
 */
const ACCOUNT_MANAGEMENT_PERMISSIONS: Permission[] = [
  'user.view', 'user.create', 'user.edit', 'user.delete',
  'role.view', 'role.create', 'role.edit', 'role.delete',
];
export function canManageAccountPermissions(user: Pick<AuthUser, 'id' | 'is_admin'>): boolean {
  if (user.is_admin) return true;
  const permissions = userPermissions(user);
  return ACCOUNT_MANAGEMENT_PERMISSIONS.every((permission) => permissions.has(permission));
}

/** Tập quyền của user trong dự án; null nếu không vào được: không có ô quyền nào của phân hệ Dự án, hoặc không là thành viên, không là quản lý trực tiếp của thành viên nào, không có Dự án – Xem tất cả,
 *  và dự án không liên kết với khách hàng / dự án của khách hàng mình phụ trách hoặc được xem. */
export function projectPermissions(user: AuthUser, projectId: number): Set<Permission> | null {
  if (user.is_admin) return userPermissions(user);
  if (!hasProjectModule(userPermissions(user))) return null;
  // Quyền theo tài khoản (nhóm + quyền riêng); thành viên dự án chỉ quyết định có được vào dự án hay không
  const m = get<{ role_id: number }>('SELECT role_id FROM project_members WHERE project_id = ? AND user_id = ?', projectId, user.id);
  // Phạm vi Tất cả dự án: vào mọi dự án, áp dụng quyền của tài khoản
  // Xem tất cả dự án, hoặc dự án sản xuất liên kết với khách hàng mình phụ trách: vào được, áp dụng quyền của tài khoản
  // Dự án nhân viên trực tiếp là thành viên: quản lý vào được, áp dụng quyền của quản lý
  const managed = () => !!get(`SELECT 1 FROM project_members WHERE project_id = ? AND user_id IN ${inIds(reportIds(user.id))}`, projectId);
  if (!m) { const own = userPermissions(user); return own.has('project.view_all') || managed() || linkedProjectIds(user).includes(projectId) ? own : null; }
  return userPermissions(user, m.role_id);
}

/** Tài khoản còn làm việc (users.on_staff; không gồm Quản trị hệ thống) có đủ các quyền perms (theo nhóm + quyền riêng) — dùng cho gợi ý nhắc tên */
export function activeUsersWith(perms: Permission[]): number[] {
  return all<{ id: number; is_admin: number }>('SELECT u.id, u.is_admin FROM users u LEFT JOIN roles r ON r.id = u.default_role_id WHERE u.on_staff = 1 AND u.is_admin = 0 AND COALESCE(r.is_admin, 0) = 0')
    .filter((u) => { const own = userPermissions(u); return perms.every((p) => own.has(p)); }).map((u) => u.id);
}

/** Bắt buộc có quyền (không gắn với dự án), VD quản trị người dùng, tạo dự án. */
export function requireUserPerm(user: AuthUser, perm: Permission) {
  if (!userPermissions(user).has(perm)) throw forbidden();
}

export function requireProjectAccess(user: AuthUser, projectId: number) {
  const perms = projectPermissions(user, projectId);
  if (!perms) throw forbidden('Bạn không phải thành viên của dự án này');
  return perms;
}

export function requirePerm(user: AuthUser, projectId: number, perm: Permission) {
  const perms = requireProjectAccess(user, projectId);
  if (!perms.has(perm)) throw forbidden();
  return perms;
}

/** Quyền sửa một issue cụ thể: issue.edit, hoặc issue.edit_own nếu là người tạo/người được giao. */
export function canEditIssue(user: AuthUser, perms: Set<Permission>, issue: { reporter_id: number | null; assignee_id: number | null }) {
  return perms.has('issue.edit') ||
    (perms.has('issue.edit_own') && (issue.reporter_id === user.id || issue.assignee_id === user.id));
}

/** Vai trò của tài khoản; tài khoản cũ chưa có vai trò thì lấy vai trò đầu tiên. */
export function accountRoleId(userId: number): number {
  return get<{ id: number }>('SELECT default_role_id AS id FROM users WHERE id = ? AND default_role_id IS NOT NULL', userId)?.id
    ?? get<{ id: number }>('SELECT id FROM roles ORDER BY id LIMIT 1')!.id;
}

export function accessibleProjectIds(user: AuthUser): number[] | 'all' {
  const perms = userPermissions(user);
  if (user.is_admin || perms.has('project.view_all')) return 'all';
  if (!hasProjectModule(perms)) return [];
  const member = all<{ project_id: number }>(`SELECT DISTINCT project_id FROM project_members WHERE user_id IN ${inIds(teamIds(user.id))}`).map((r) => r.project_id);
  return [...new Set([...member, ...linkedProjectIds(user)])];
}

export function seedRoles() {
  const count = get<{ c: number }>('SELECT COUNT(*) c FROM roles')!.c;
  if (count > 0) return;
  run("INSERT INTO roles(name, description, permissions, is_admin) VALUES (?, 'Toàn quyền: quản lý người dùng, phân quyền, mọi phân hệ, mọi dự án, mọi khách hàng', '[]', 1)", ADMIN_ROLE_NAME);
  for (const r of DEFAULT_ROLES) {
    run('INSERT INTO roles(name, description, permissions) VALUES (?, ?, ?)', r.name, r.description, JSON.stringify(r.permissions));
  }
}

/** Nhóm Quản trị hệ thống (thuộc nhóm này = quản trị hệ thống, toàn quyền) */
export const adminRoleId = () => get<{ id: number }>('SELECT id FROM roles WHERE is_admin = 1 ORDER BY id LIMIT 1')?.id ?? null;
/** Tài khoản duy nhất được là Quản trị hệ thống (quyền cao nhất) — người dùng chốt 2026-11-09. Người khác chỉ được cấp quyền quản trị
 *  qua phân quyền (Người dùng, Phân quyền…), luôn thấp hơn tài khoản này. */
export const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
/** Nhóm roleId có phải nhóm Quản trị hệ thống không */
export const isAdminRole = (roleId: number | null | undefined) => !!roleId && !!get('SELECT 1 FROM roles WHERE id = ? AND is_admin = 1', roleId);
