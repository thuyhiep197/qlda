import { all, get, localDate, now, run } from './db.ts';
import type { PeopleRole } from './people.ts';

/**
 * Lịch sử người phụ trách: ai giữ vai trò nào, từ ngày nào đến ngày nào.
 * Bảng phụ trách (project_people, sales_project_owners, customer_owners) chỉ có người đang phụ trách; đổi người ở đó thì
 * ngày lưu là ngày người cũ kết thúc và người mới bắt đầu. Lịch sử không dùng để xét quyền, thống kê hay lọc.
 */
export type HistoryScope = 'project' | 'sales_project' | 'customer';
export const SCOPE_OF = { project_people: 'project', sales_project_owners: 'sales_project', customer_owners: 'customer' } as const;
/** Người lưu, ghi chú, giai đoạn lúc lưu (chỉ tính khi thật sự có thay đổi) */
export interface PeopleChange { by?: string; note?: unknown; phase?: () => string | null }

export interface HistoryRow {
  id: number; scope: HistoryScope; ref_id: number; role: PeopleRole; user_id: number | null; full_name: string;
  from_date: string | null; to_date: string | null; phase_from: string | null; phase_to: string | null;
  note: string | null; updated_by: string | null; updated_at: string | null;
}

export const cleanNote = (v: unknown) => String(v ?? '').trim().slice(0, 1000) || null;
const nameOf = (id: number) => get<{ full_name: string }>('SELECT full_name FROM users WHERE id = ?', id)?.full_name;

export function recordPeople(table: keyof typeof SCOPE_OF, refId: number, role: PeopleRole, before: number[], after: number[], change: PeopleChange) {
  const removed = before.filter((id) => !after.includes(id)), added = after.filter((id) => !before.includes(id));
  if (!removed.length && !added.length) return;
  const scope = SCOPE_OF[table], today = localDate(), ts = now(), by = change.by ?? null;
  const phase = change.phase?.() ?? null, note = cleanNote(change.note);
  for (const id of removed) {
    const open = get<HistoryRow>('SELECT * FROM people_history WHERE scope = ? AND ref_id = ? AND role = ? AND user_id = ? AND to_date IS NULL', scope, refId, role, id);
    const merged = [open?.note, note].filter(Boolean).join('\n') || null;
    if (open) run('UPDATE people_history SET to_date = ?, phase_to = ?, note = ?, updated_by = ?, updated_at = ? WHERE id = ?', today, phase, merged, by, ts, open.id);
    else run('INSERT INTO people_history(scope, ref_id, role, user_id, full_name, to_date, phase_to, note, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      scope, refId, role, id, nameOf(id) ?? '', today, phase, note, by, ts);
  }
  for (const id of added) {
    // Bỏ nhầm rồi chọn lại trong ngày: nối tiếp lần phụ trách đó, không tách thành hai dòng
    const same = get<{ id: number }>('SELECT id FROM people_history WHERE scope = ? AND ref_id = ? AND role = ? AND user_id = ? AND to_date = ? ORDER BY id DESC LIMIT 1', scope, refId, role, id, today);
    if (same) { run('UPDATE people_history SET to_date = NULL, phase_to = NULL, updated_by = ?, updated_at = ? WHERE id = ?', by, ts, same.id); continue; }
    // Ghi chú bàn giao nằm ở dòng của người cũ; không có người cũ thì ở dòng của người mới
    run('INSERT INTO people_history(scope, ref_id, role, user_id, full_name, from_date, phase_from, note, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      scope, refId, role, id, nameOf(id) ?? '', today, phase, removed.length ? null : note, by, ts);
  }
}

/** Tài khoản sắp bị xóa hẳn: kết thúc mọi vai trò đang giữ, chốt họ tên (khóa ngoại tự bỏ trống user_id) */
export function closeAllOf(userId: number, by: string) {
  run('UPDATE people_history SET full_name = ? WHERE user_id = ?', nameOf(userId) ?? '', userId);
  run('UPDATE people_history SET to_date = ?, updated_by = ?, updated_at = ? WHERE user_id = ? AND to_date IS NULL', localDate(), by, now(), userId);
}

/** Lịch sử của một dự án / dự án của khách hàng / khách hàng: theo vai trò, người đang phụ trách trước, rồi mới nhất trước */
export const historyOf = (scope: HistoryScope, refId: number) => all<HistoryRow>(
  `SELECT h.id, h.scope, h.ref_id, h.role, h.user_id, COALESCE(u.full_name, h.full_name) AS full_name, h.from_date, h.to_date, h.phase_from, h.phase_to, h.note, h.updated_by, h.updated_at
   FROM people_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.scope = ? AND h.ref_id = ?
   ORDER BY CASE h.role WHEN 'kd' THEN 1 WHEN 'am' THEN 2 WHEN 'ba' THEN 3 WHEN 'dev' THEN 4 ELSE 5 END, h.to_date IS NOT NULL, h.to_date DESC, h.from_date DESC, h.id DESC`, scope, refId);
