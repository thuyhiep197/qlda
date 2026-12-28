import { all } from './db.ts';

/**
 * Quản lý xem của nhân viên (người dùng chốt 28/12/2026): "Quản lý" ở Phòng ban & Nhân sự (users.manager_id), chỉ cấp trực tiếp.
 * Có ô Xem của phân hệ là thấy khách hàng, dự án, công việc của nhân viên trực tiếp (không cần ô riêng); Thêm, Sửa, Xóa theo ô đang có.
 * Tính theo phần nhân viên tham gia, không theo quyền Xem tất cả của nhân viên; gồm cả nhân viên đã khóa tài khoản (để bàn giao).
 */
export const reportIds = (userId: number): number[] =>
  all<{ id: number }>('SELECT id FROM users WHERE manager_id = ? ORDER BY id', Number(userId)).map((x) => x.id);

/** Mình và nhân viên trực tiếp */
export const teamIds = (userId: number): number[] => [Number(userId), ...reportIds(userId)];

/** Danh sách id đưa thẳng vào SQL: "(1,2)" — chỉ dùng với id số nguyên lấy từ CSDL / phiên đăng nhập */
export const inIds = (ids: number[]) => `(${ids.map((n) => Math.trunc(Number(n))).join(',') || 'NULL'})`;

/** Quản lý trực tiếp (tài khoản đang hoạt động, không gồm Quản trị hệ thống) của những người này */
export const managersOf = (ids: Iterable<number>): { id: number; is_admin: number }[] =>
  all(`SELECT m.id, m.is_admin FROM users m WHERE m.is_active = 1 AND m.is_admin = 0
    AND m.id IN (SELECT u.manager_id FROM users u WHERE u.id IN ${inIds([...ids])})`);
