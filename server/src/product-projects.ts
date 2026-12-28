import { all } from './db.ts';

/**
 * Tách Dự án / Sản phẩm theo phòng của người làm (người dùng chốt 28/12/2026): dự án có ít nhất một BA/PM hoặc Dev thuộc
 * Phòng Sản phẩm (mã P.SP, gồm các nhóm bên trong) là Sản phẩm; còn lại (kể cả chưa phân công) là Dự án.
 */
export type ProjectUnit = 'project' | 'product';

export const PRODUCT_PROJECTS_SQL = `SELECT pp.project_id FROM project_people pp JOIN users u ON u.id = pp.user_id
  WHERE pp.role IN ('ba', 'dev') AND u.department_id IN (
    WITH RECURSIVE sp(id) AS (SELECT id FROM departments WHERE code = 'P.SP' UNION SELECT d.id FROM departments d JOIN sp ON d.parent_id = sp.id)
    SELECT id FROM sp)`;

export const productProjectIds = () => new Set(all<{ project_id: number }>(PRODUCT_PROJECTS_SQL).map((x) => x.project_id));
