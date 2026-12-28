import { Router } from 'express';
import { all, get, run, tx } from '../db.ts';
import { audit } from '../audit.ts';
import { badRequest, notFound, requireUserPerm, userPermissions } from '../permissions.ts';
import { allowedPositions } from '../positions.ts';

/** Mã phòng ban từ chính nó lên các cấp trên */
export function departmentCodes(id: number): string[] {
  const out: string[] = [];
  for (let cur: number | null = id, guard = 0; cur && guard < 20; guard++) {
    const d: { code: string; parent_id: number | null } | undefined = get<{ code: string; parent_id: number | null }>('SELECT code, parent_id FROM departments WHERE id = ?', cur);
    if (!d) break;
    out.push(d.code);
    cur = d.parent_id;
  }
  return out;
}

/**
 * Phòng ban & Nhân sự (sơ đồ tổ chức): Ban Giám đốc đứng đầu, dưới là các phòng (parent_id);
 * nhân sự = tài khoản người dùng thuộc một phòng ban (phòng ban, vị trí lưu ở tài khoản); người quản lý chọn theo phòng ban.
 */
const r = Router();

function clean(b: any) {
  const code = String(b.code ?? '').replace(/\s+/g, '').toUpperCase().slice(0, 20);
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!code) throw badRequest('Mã phòng ban không được để trống');
  if (!name) throw badRequest('Tên phòng ban không được để trống');
  const parent_id = b.parent_id ? Number(b.parent_id) : null;
  if (parent_id && !get('SELECT 1 FROM departments WHERE id = ?', parent_id)) throw badRequest('Phòng ban cấp trên không hợp lệ');
  return { code, name, parent_id };
}

/** Người quản lý gửi lên (không gửi = giữ nguyên): người mới chọn phải còn làm việc, người đang là quản lý mà đã khóa thì vẫn giữ được */
function cleanManagers(b: any, before: number[]): number[] {
  if (b?.manager_ids === undefined) return before;
  if (!Array.isArray(b.manager_ids)) throw badRequest('Người quản lý không hợp lệ');
  const ids = [...new Set<number>(b.manager_ids.map(Number))];
  for (const id of ids) {
    if (!before.includes(id) && !get('SELECT 1 FROM users WHERE id = ? AND on_staff = 1 AND is_admin = 0', id)) throw badRequest('Người quản lý không hợp lệ hoặc đã bị khóa tài khoản, hãy chọn người khác');
  }
  return ids;
}
const managerIds = (id: number) => all<{ user_id: number }>('SELECT user_id FROM department_managers WHERE department_id = ? ORDER BY user_id', id).map((x) => x.user_id);
/** Lưu người quản lý; ai chưa xếp phòng ban thì xếp luôn vào phòng này (quản lý là người của phòng), đã thuộc phòng khác thì giữ nguyên. Trả về tên người vừa được xếp */
function saveManagers(id: number, ids: number[]): string[] {
  const preset = allowedPositions(departmentCodes(id)).preset ?? '';
  const placed: string[] = [];
  run('DELETE FROM department_managers WHERE department_id = ?', id);
  for (const u of ids) run('INSERT INTO department_managers(department_id, user_id) VALUES (?, ?)', id, u);
  for (const u of ids) {
    const who = get<{ full_name: string }>('SELECT full_name FROM users WHERE id = ? AND department_id IS NULL', u);
    if (!who) continue;
    run("UPDATE users SET department_id = ?, positions = CASE WHEN positions = '' THEN ? ELSE positions END WHERE id = ?", id, preset, u);
    placed.push(who.full_name);
  }
  return placed;
}
const nameList = (ids: number[]) => ids.map((id) => get<{ full_name: string }>('SELECT full_name FROM users WHERE id = ?', id)?.full_name).join(', ') || '—';

/** Phòng ban cấp trên không được là chính nó hoặc phòng ban cấp dưới của nó */
function checkNoCycle(id: number, parentId: number | null) {
  for (let p = parentId, guard = 0; p && guard < 50; guard++) {
    if (p === id) throw badRequest('Phòng ban cấp trên không được là chính nó hoặc phòng ban cấp dưới');
    p = get<{ parent_id: number | null }>('SELECT parent_id FROM departments WHERE id = ?', p)?.parent_id ?? null;
  }
}

// Tài khoản đã khóa do nghỉ việc (on_staff = 0; không tính tự khóa do sai mật khẩu) vẫn thuộc phòng ban, chỉ không hiện trong sơ đồ (người dùng chốt 28/12/2026)
// Mọi người đã đăng nhập đều xem được danh sách phòng ban (dùng để chọn); danh sách nhân sự của phòng chỉ khi có quyền Nhân sự – Xem
r.get('/', (req, res) => {
  const deps = all(`SELECT d.id, d.code, d.name, d.parent_id, d.position FROM departments d ORDER BY d.position, d.name`);
  const perms = userPermissions(req.user);
  const staff = !perms.has('staff.view') ? [] : all(`SELECT u.id, u.full_name, u.positions, u.staff_note AS note, u.id AS user_id, u.department_id, u.username, u.is_active
    FROM users u WHERE u.department_id IS NOT NULL AND u.on_staff = 1 ORDER BY u.full_name`);
  // Người quản lý: người xem được nhân sự, hoặc được thêm / sửa phòng ban (để chọn)
  const managers = !['staff.view', 'department.create', 'department.edit'].some((x) => perms.has(x)) ? undefined
    : all(`SELECT dm.department_id, u.id, u.full_name, u.on_staff = 0 AS locked FROM department_managers dm JOIN users u ON u.id = dm.user_id ORDER BY u.full_name`);
  // allowed_positions: vị trí được chọn khi thêm nhân sự vào phòng ban; preset: vị trí tích sẵn của nhóm
  res.json(deps.map((d: any) => { const a = allowedPositions(departmentCodes(d.id)); return { ...d, allowed_positions: a.allowed, preset_position: a.preset, managers: managers?.filter((x: any) => x.department_id === d.id).map(({ department_id: _, ...m }: any) => m), staff: staff.filter((x: any) => x.department_id === d.id) }; }));
});

r.post('/', (req, res) => {
  requireUserPerm(req.user, 'department.create');
  const v = clean(req.body || {});
  if (get('SELECT 1 FROM departments WHERE code = ?', v.code)) throw badRequest('Mã phòng ban đã tồn tại');
  const managers = cleanManagers(req.body, []);
  const pos = (get<{ m: number | null }>('SELECT MAX(position) m FROM departments')?.m ?? -1) + 1;
  let placed: string[] = [];
  const id = tx(() => {
    const dep = run('INSERT INTO departments(code, name, parent_id, position) VALUES (?,?,?,?)', v.code, v.name, v.parent_id, pos).id;
    placed = saveManagers(dep, managers);
    return dep;
  });
  audit(req, 'department_created', { target: v.name, detail: managers.length ? { quan_ly: nameList(managers), ...(placed.length ? { xep_vao_phong: placed.join(', ') } : {}) } : undefined });
  res.status(201).json({ id, ...v });
});

r.patch('/:id', (req, res) => {
  requireUserPerm(req.user, 'department.edit');
  const d = get('SELECT * FROM departments WHERE id = ?', Number(req.params.id));
  if (!d) throw notFound();
  const v = clean({ ...d, ...req.body });
  if (get('SELECT 1 FROM departments WHERE code = ? AND id <> ?', v.code, d.id)) throw badRequest('Mã phòng ban đã tồn tại');
  checkNoCycle(d.id, v.parent_id);
  const before = managerIds(d.id), managers = cleanManagers(req.body, before);
  let placed: string[] = [];
  tx(() => {
    run('UPDATE departments SET code = ?, name = ?, parent_id = ? WHERE id = ?', v.code, v.name, v.parent_id, d.id);
    placed = saveManagers(d.id, managers);
  });
  // Đổi người quản lý hoặc phòng ban cấp trên là đổi người xem được dữ liệu → ghi nhật ký
  const changes: Record<string, string> = {};
  if (nameList(before) !== nameList([...managers].sort((a, b) => a - b))) changes.quan_ly = `${nameList(before)} → ${nameList(managers)}`;
  if (v.parent_id !== d.parent_id) changes.truc_thuoc = `${get('SELECT name FROM departments WHERE id = ?', d.parent_id)?.name ?? '—'} → ${get('SELECT name FROM departments WHERE id = ?', v.parent_id)?.name ?? '—'}`;
  if (placed.length) changes.xep_vao_phong = placed.join(', ');
  if (Object.keys(changes).length) audit(req, 'department_updated', { target: v.name, detail: changes });
  res.json({ ok: true });
});

r.delete('/:id', (req, res) => {
  requireUserPerm(req.user, 'department.delete');
  const d = get('SELECT * FROM departments WHERE id = ?', Number(req.params.id));
  if (!d) throw notFound();
  if (get('SELECT 1 FROM departments WHERE parent_id = ?', d.id)) throw badRequest('Phòng ban đang có phòng ban cấp dưới');
  if (get('SELECT 1 FROM users WHERE department_id = ? AND on_staff = 1', d.id)) throw badRequest('Phòng ban đang có nhân sự, hãy chuyển nhân sự sang phòng ban khác trước');
  const locked = all<{ full_name: string }>('SELECT full_name FROM users WHERE department_id = ? ORDER BY full_name', d.id);
  if (locked.length) throw badRequest(`Phòng ban còn tài khoản đã khóa (không hiện trên sơ đồ): ${locked.map((u) => u.full_name).join(', ')}. Đổi phòng ban của họ ở Quản trị → Người dùng trước`);
  run('DELETE FROM departments WHERE id = ?', d.id);
  audit(req, 'department_deleted', { target: d.name });
  res.json({ ok: true });
});

export default r;
