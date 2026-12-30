import { all, get, now, run } from './db.ts';
import { addHistory } from './issues.ts';
import { notify, watch } from './notify.ts';
import { badRequest, type Permission } from './permissions.ts';
import type { PeopleRole } from './people.ts';

/**
 * Issue chưa xong của người thôi phụ trách dự án. Chỉ chuyển khi người lưu chọn; issue đã xong giữ nguyên tên người đã làm.
 *  · Thôi vai trò Dev: ô Dev phụ trách. Thôi vai trò BA/PM: ô BA phụ trách (gồm issue lấy BA theo mô-đun).
 *  · Không còn vai trò nào trong dự án: thêm ô Người thực hiện (tính ở vai trò đầu tiên vừa thôi).
 * Theo quyền đang có: đổi Dev / BA cần Issue – Sửa, đổi Người thực hiện cần Giao việc.
 */
type ByRole = Record<PeopleRole, number[]>;
type Field = 'dev_id' | 'ba_id' | 'assignee_id';
interface Item { id: number; summary: string; dev_id: number | null; ba_id: number | null; assignee_id: number | null; ba_now: number | null }
export interface HandoverEntry {
  user_id: number; full_name: string; role: PeopleRole; count: number; targets: { id: number; full_name: string }[];
  items: { issue: Item; fields: Field[] }[];
}
const ORDER: PeopleRole[] = ['ba', 'dev', 'tester', 'am', 'kd'];
const nameOf = (id: number | null) => (id ? get<{ full_name: string }>('SELECT full_name FROM users WHERE id = ?', id)?.full_name ?? null : null);

export function handoverEntries(projectId: number, before: ByRole, after: ByRole, perms: Set<Permission>): HandoverEntry[] {
  const members = [...new Set(ORDER.flatMap((r) => after[r]))];
  const counted = new Set<number>();
  const out: HandoverEntry[] = [];
  let open: Item[] | undefined;
  for (const role of ORDER) for (const uid of before[role].filter((id) => !after[role].includes(id))) {
    open ??= all<Item>(`SELECT i.id, i.summary, i.dev_id, i.ba_id, i.assignee_id, COALESCE(i.ba_id, cp.lead_id) AS ba_now
      FROM issues i JOIN statuses s ON s.id = i.status_id LEFT JOIN components cp ON cp.id = i.component_id
      WHERE i.project_id = ? AND s.category <> 'done'`, projectId);
    const gone = !members.includes(uid) && !counted.has(uid);
    counted.add(uid);
    const items = open.map((issue) => ({ issue, fields: [
      role === 'dev' && issue.dev_id === uid && perms.has('issue.edit') && 'dev_id',
      role === 'ba' && issue.ba_now === uid && perms.has('issue.edit') && 'ba_id',
      gone && issue.assignee_id === uid && perms.has('issue.assign') && 'assignee_id',
    ].filter(Boolean) as Field[] })).filter((x) => x.fields.length);
    // Người nhận: người cùng vai trò; vai trò không còn ai thì người khác của dự án (riêng Dev phụ trách phải là Dev của dự án)
    const ids = after[role].length || role === 'dev' ? after[role] : members;
    const targets = ids.filter((id) => get('SELECT 1 FROM users WHERE id = ? AND on_staff = 1', id)).map((id) => ({ id, full_name: nameOf(id)! }));
    if (items.length) out.push({ user_id: uid, full_name: nameOf(uid) ?? '', role, count: items.length, targets, items });
  }
  return out;
}

/** choices: [{ user_id, role, to }] — to trống = giữ nguyên. Gọi sau khi đã lưu người phụ trách mới. */
export function applyHandover(actorId: number, entries: HandoverEntry[], choices: unknown) {
  for (const c of Array.isArray(choices) ? choices : []) {
    if (!c?.to) continue;
    const e = entries.find((x) => x.user_id === Number(c.user_id) && x.role === c.role);
    if (!e) continue;
    const to = e.targets.find((t) => t.id === Number(c.to));
    if (!to) throw badRequest('Người nhận bàn giao phải là người phụ trách của dự án');
    for (const { issue, fields } of e.items) {
      run(`UPDATE issues SET ${fields.map((f) => `${f} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...fields.map(() => to.id), now(), issue.id);
      for (const f of fields) {
        const old = nameOf(issue[f]);
        addHistory(issue.id, actorId, f === 'dev_id' ? 'dev' : f === 'ba_id' ? 'ba' : 'assignee', issue[f], to.id,
          old ?? (f === 'ba_id' ? 'Theo mô-đun' : null), to.full_name);
      }
      if (fields.some((f) => f !== 'dev_id')) watch(issue.id, [to.id]);
      if (fields.includes('assignee_id')) notify([to.id], actorId, issue.id, 'assigned', issue.summary);
    }
  }
}
