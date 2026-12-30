import type { PeopleRole } from './people';

/** Lịch sử người phụ trách của dự án, dự án của khách hàng, khách hàng; to_date trống = đang phụ trách */
export type HistoryScope = 'project' | 'sales_project' | 'customer';
export interface HistoryRow {
  id: number; role: PeopleRole; user_id: number | null; full_name: string; from_date: string | null; to_date: string | null;
  phase_from: string | null; phase_to: string | null; note: string | null; updated_by: string | null; updated_at: string | null;
}
/** Người thôi phụ trách còn issue chưa xong; targets = người nhận được */
export interface HandoverEntry { user_id: number; full_name: string; role: PeopleRole; count: number; targets: { id: number; full_name: string }[] }
export interface HandoverChoice { user_id: number; role: PeopleRole; to: number | null }

type Ids = Partial<Record<`${PeopleRole}_ids`, number[]>>;
const KEYS = ['kd_ids', 'am_ids', 'ba_ids', 'dev_ids', 'tester_ids'] as const;
/** So người phụ trách trước và sau khi sửa (không xét thứ tự): có đổi không, có ai bị bỏ không */
export function peopleChange(before: Ids, after: Ids) {
  let removed = false, added = false;
  for (const k of KEYS) {
    const b = before[k] ?? [], a = after[k] ?? [];
    if (b.some((id) => !a.includes(id))) removed = true;
    if (a.some((id) => !b.includes(id))) added = true;
  }
  return { changed: removed || added, removed };
}

/** Gom lịch sử theo vai trò, giữ thứ tự máy chủ trả về (đang phụ trách trước, rồi người cũ mới nhất trước) */
export function byRole<T extends Pick<HistoryRow, 'role'>>(rows: T[]): [PeopleRole, T[]][] {
  const groups = new Map<PeopleRole, T[]>();
  for (const h of rows) groups.set(h.role, [...(groups.get(h.role) ?? []), h]);
  return [...groups];
}

/** "Khảo sát, phân tích → Xây dựng"; đang phụ trách hoặc không đổi giai đoạn thì một tên */
export function phaseText(h: Pick<HistoryRow, 'phase_from' | 'phase_to'>) {
  if (h.phase_from && h.phase_to && h.phase_from !== h.phase_to) return `${h.phase_from} → ${h.phase_to}`;
  return h.phase_from ?? (h.phase_to ? `… → ${h.phase_to}` : '');
}
