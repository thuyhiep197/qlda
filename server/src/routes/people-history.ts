import { Router, type Request } from 'express';
import { get, localDate, now, run } from '../db.ts';
import { audit } from '../audit.ts';
import { badRequest, forbidden, notFound, requireProjectAccess, type Permission } from '../permissions.ts';
import { loadCustomer, loadSalesProjectOf } from '../customer-access.ts';
import { PEOPLE_ROLES, ROLE_LABELS, type PeopleRole } from '../people.ts';
import { cleanNote, historyOf, type HistoryRow, type HistoryScope } from '../people-history.ts';

/**
 * Lịch sử người phụ trách: /project/:id, /sales_project/:id, /customer/:id.
 * Xem: quyền Xem thông tin của chính mục đó. Sửa ngày, ghi chú, thêm người cũ còn thiếu: quyền Sửa. Xóa dòng: Quản trị hệ thống.
 */
const r = Router();

function open(req: Request, write = false) {
  const scope = req.params.scope as HistoryScope, id = Number(req.params.id);
  if (scope === 'project') {
    const p = get<{ id: number; key: string }>('SELECT id, key FROM projects WHERE id = ?', id);
    if (!p) throw notFound('Không tìm thấy dự án');
    const perms = requireProjectAccess(req.user, p.id);
    if (!perms.has('project.view') || (write && !perms.has('project.edit'))) throw forbidden();
    return { scope, id, target: p.key };
  }
  if (scope === 'sales_project') {
    const sp = get<{ customer_id: number; code: string }>('SELECT customer_id, code FROM sales_projects WHERE id = ?', id);
    if (!sp) throw notFound('Không tìm thấy dự án của khách hàng');
    loadSalesProjectOf(req.user, sp.customer_id, id, 'sales_project.view');
    if (write) loadSalesProjectOf(req.user, sp.customer_id, id, 'sales_project.edit');
    return { scope, id, target: sp.code };
  }
  if (scope === 'customer') {
    const c = loadCustomer(req);
    if (write) loadCustomer(req, 'customer.edit' as Permission);
    return { scope, id, target: c.name as string };
  }
  throw notFound();
}

const rowOf = (scope: HistoryScope, id: number, hid: unknown) => {
  const h = get<HistoryRow>('SELECT * FROM people_history WHERE id = ? AND scope = ? AND ref_id = ?', Number(hid), scope, id);
  if (!h) throw notFound('Không tìm thấy dòng lịch sử');
  return h;
};

function date(v: unknown, label: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v), d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw badRequest(`${label} không hợp lệ`);
  if (s > localDate()) throw badRequest(`${label} không được sau hôm nay`);
  return s;
}
const checkRange = (from: string | null, to: string | null) => { if (from && to && from > to) throw badRequest('Từ ngày phải trước hoặc bằng Đến ngày'); };

r.get('/:scope/:id', (req, res) => {
  const { scope, id } = open(req);
  res.json(historyOf(scope, id));
});

/** Thêm người đã phụ trách trước đây (đã kết thúc); người đang phụ trách thì chọn ở ô nhân sự */
r.post('/:scope/:id', (req, res) => {
  const { scope, id, target } = open(req, true);
  const b = req.body || {}, role = b.role as PeopleRole;
  if (!PEOPLE_ROLES.includes(role) || (scope === 'customer' && role !== 'kd' && role !== 'am')) throw badRequest('Vai trò không hợp lệ');
  const u = get<{ id: number; full_name: string }>('SELECT id, full_name FROM users WHERE id = ?', Number(b.user_id));
  if (!u) throw badRequest('Chọn người phụ trách');
  const from = date(b.from_date, 'Từ ngày'), to = date(b.to_date, 'Đến ngày');
  if (!to) throw badRequest('Nhập Đến ngày');
  checkRange(from, to);
  const { id: hid } = run('INSERT INTO people_history(scope, ref_id, role, user_id, full_name, from_date, to_date, note, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    scope, id, role, u.id, u.full_name, from, to, cleanNote(b.note), req.user.full_name, now());
  audit(req, 'people_history_added', { target, detail: `${ROLE_LABELS[role]}: ${u.full_name} (${from ?? '?'} → ${to})` });
  res.status(201).json({ id: hid });
});

r.patch('/:scope/:id/:hid', (req, res) => {
  const { scope, id, target } = open(req, true);
  const h = rowOf(scope, id, req.params.hid), b = req.body || {};
  const from = b.from_date === undefined ? h.from_date : date(b.from_date, 'Từ ngày');
  // Đang phụ trách thì chưa có ngày kết thúc: chỉ kết thúc bằng cách đổi người ở ô nhân sự
  if (!h.to_date && b.to_date) throw badRequest('Người đang phụ trách chưa có Đến ngày; muốn kết thúc thì bỏ khỏi ô nhân sự');
  const to = b.to_date === undefined || !h.to_date ? h.to_date : date(b.to_date, 'Đến ngày');
  if (h.to_date && !to) throw badRequest('Nhập Đến ngày');
  checkRange(from, to);
  run('UPDATE people_history SET from_date = ?, to_date = ?, note = ?, updated_by = ?, updated_at = ? WHERE id = ?',
    from, to, b.note === undefined ? h.note : cleanNote(b.note), req.user.full_name, now(), h.id);
  audit(req, 'people_history_updated', { target, detail: `${ROLE_LABELS[h.role]}: ${h.full_name} (${h.from_date ?? '?'} → ${h.to_date ?? 'nay'}) thành (${from ?? '?'} → ${to ?? 'nay'})` });
  res.json({ ok: true });
});

r.delete('/:scope/:id/:hid', (req, res) => {
  const { scope, id, target } = open(req);
  if (!req.user.is_admin) throw forbidden('Chỉ Quản trị hệ thống được xóa dòng lịch sử');
  const h = rowOf(scope, id, req.params.hid);
  if (!h.to_date) throw badRequest('Người đang phụ trách thì không xóa được khỏi lịch sử');
  run('DELETE FROM people_history WHERE id = ?', h.id);
  audit(req, 'people_history_deleted', { target, detail: `${ROLE_LABELS[h.role]}: ${h.full_name} (${h.from_date ?? '?'} → ${h.to_date})` });
  res.json({ ok: true });
});

export default r;
