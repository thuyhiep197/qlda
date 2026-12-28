import { all, run } from './db.ts';

/**
 * Quản lý xem của nhân viên (người dùng chốt 28/12/2026): mỗi phòng ban / nhóm có một hoặc nhiều người quản lý (department_managers).
 * Nhân viên của người quản lý = người xếp thẳng vào phòng đó + người quản lý các nhóm ngay bên dưới (không gồm nhân viên trong các nhóm ấy).
 * Có ô Xem của phân hệ là thấy khách hàng, dự án, công việc của nhân viên trực tiếp (không cần ô riêng); Thêm, Sửa, Xóa theo ô đang có.
 * Tính theo phần nhân viên tham gia, không theo quyền Xem tất cả của nhân viên; gồm cả nhân viên đã khóa tài khoản (để bàn giao).
 */
export const reportIds = (userId: number): number[] =>
  all<{ id: number }>(`WITH mine AS (SELECT department_id AS id FROM department_managers WHERE user_id = ?1)
    SELECT u.id FROM users u WHERE u.id <> ?1 AND (u.department_id IN (SELECT id FROM mine)
      OR u.id IN (SELECT dm.user_id FROM department_managers dm JOIN departments d ON d.id = dm.department_id WHERE d.parent_id IN (SELECT id FROM mine)))
    ORDER BY u.id`, Number(userId)).map((x) => x.id);

/** Mình và nhân viên trực tiếp */
export const teamIds = (userId: number): number[] => [Number(userId), ...reportIds(userId)];

/** Danh sách id đưa thẳng vào SQL: "(1,2)" — chỉ dùng với id số nguyên lấy từ CSDL / phiên đăng nhập */
export const inIds = (ids: number[]) => `(${ids.map((n) => Math.trunc(Number(n))).join(',') || 'NULL'})`;

/** Quản lý trực tiếp (còn làm việc, không gồm Quản trị hệ thống) của những người này */
export const managersOf = (ids: Iterable<number>): { id: number; is_admin: number }[] =>
  all(`SELECT m.id, m.is_admin FROM users m WHERE m.on_staff = 1 AND m.is_admin = 0
    AND EXISTS (SELECT 1 FROM department_managers dm JOIN users u ON u.id <> m.id AND u.id IN ${inIds([...ids])}
      WHERE dm.user_id = m.id AND (u.department_id = dm.department_id
        OR EXISTS (SELECT 1 FROM department_managers k JOIN departments d ON d.id = k.department_id WHERE k.user_id = u.id AND d.parent_id = dm.department_id)))`);

/** Chuyển khỏi phòng ban: thôi quản lý phòng cũ (để không còn xem dữ liệu của phòng đó) */
export const leaveDepartment = (userId: number, from: number | null, to: number | null) => {
  if (from && from !== to) run('DELETE FROM department_managers WHERE user_id = ? AND department_id = ?', userId, from);
};
