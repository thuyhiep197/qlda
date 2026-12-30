import { Router, type Request } from 'express';
import { all, get, localDate, run, tx } from '../db.ts';
import { badRequest, forbidden, hasSubsystem, notFound, requireUserPerm, userPermissions, type AuthUser } from '../permissions.ts';
import { cleanActivity } from '../customer.ts';
import { notifyTaskMentions, taskMentionIds } from '../notify.ts';
import { visibleCustomersSql, visibleSalesProjectsSql } from '../customer-access.ts';
import { inIds, reportIds, teamIds } from '../team.ts';
import { check, createTask, TASK_SELECT, taskMembers, updateTask } from './customer-work.ts';

/**
 * Phân hệ Công việc: việc ở phân hệ Khách hàng gom về một màn, quyền riêng (ô task_screen), không phụ thuộc ô quyền của phân hệ Khách hàng.
 * Cùng logic với Thông tin khách hàng, Dự án:
 *  · Xem = việc của mình (được giao, hoặc mình giao) và của nhân viên mình quản lý trực tiếp; Xem tất cả = việc của mọi nhân viên;
 *  · Thêm, Sửa, Xóa áp dụng trên phạm vi đang thấy (Thêm: khách hàng, dự án mình liên quan; Xem tất cả → mọi khách hàng);
 *  · Xóa: việc mình tạo xóa được khi có ô Thêm, việc của người khác cần ô Xóa (như Công việc của khách hàng).
 *  · Trao đổi trong công việc: ai thấy công việc thì xem, nhập được; xóa được trao đổi mình ghi (người dùng chốt 25/12/2026).
 *  · Khách hàng không bắt buộc (người dùng chốt 30/12/2026): việc không gắn khách hàng giao được cho mọi nhân sự.
 * Khách hàng, dự án chỉ trả tên và tỉnh.
 */
const r = Router();

r.use((req, _res, next) => {
  if (!hasSubsystem(userPermissions(req.user), 'task')) throw forbidden();
  next();
});

const TASK_ROWS = `${TASK_SELECT.replace('SELECT t.*', 'SELECT t.*, c.name AS customer_name, gp.name AS province_name')} LEFT JOIN customers c ON c.id = t.customer_id
      LEFT JOIN geo_provinces gp ON gp.code = c.province_code`;

/** Tên khách hàng, dự án chỉ bấm mở được khi người xem vào được màn đó ở phân hệ Khách hàng */
function withOpen(user: AuthUser, rows: any[]) {
  const perms = userPermissions(user);
  const vis = visibleCustomersSql(user), spVis = visibleSalesProjectsSql(user);
  const customers = new Set(!perms.has('customer.view') ? [] : all<{ id: number }>(`SELECT c.id FROM customers c WHERE ${vis.sql}`, ...vis.params).map((x) => x.id));
  const projects = new Set(!hasSubsystem(perms, 'customer') ? [] : all<{ id: number }>(`SELECT sp.id FROM sales_projects sp WHERE ${spVis.sql}`, ...spVis.params).map((x) => x.id));
  return rows.map((t) => ({ ...t, open_customer: customers.has(t.customer_id), open_project: projects.has(t.sales_project_id) }));
}

const seesAll = (user: AuthUser) => userPermissions(user).has('task_screen.view_all');

/** Danh sách: scope = mine (mặc định, việc giao cho tôi) | assigned (việc tôi giao cho người khác) | team (việc nhân viên trực tiếp được giao hoặc đã giao) | all (cần Xem tất cả); không gồm khách hàng, dự án đã lưu trữ */
r.get('/', (req, res) => {
  const { scope } = req.query;
  const me = req.user.id;
  if (scope === 'all') requireUserPerm(req.user, 'task_screen.view_all');
  const team = inIds(reportIds(me));
  const [who, params] = scope === 'all' ? ['1=1', []] : scope === 'team' ? [`(t.assignee_id IN ${team} OR t.created_by IN ${team})`, []] : scope === 'assigned' ? ['t.created_by = ? AND t.assignee_id <> ?', [me, me]] : ['t.assignee_id = ?', [me]];
  res.json(withOpen(req.user, all<any>(`${TASK_ROWS}
    WHERE ${who} AND COALESCE(c.is_archived, 0) = 0 AND COALESCE(tsp.is_archived, 0) = 0
    ORDER BY t.status = 'done', t.due_date IS NULL, t.due_date, t.id`, ...params)));
});

/** Khách hàng, dự án được chọn khi giao việc (chỉ tên): mình hoặc nhân viên trực tiếp liên quan; Xem tất cả → mọi khách hàng */
function targets(user: AuthUser) {
  const every = { sql: '1=1', params: [] as number[] };
  const vis = seesAll(user) ? every : visibleCustomersSql(user), spVis = seesAll(user) ? every : visibleSalesProjectsSql(user);
  const projects = all<{ id: number; name: string; customer_id: number }>(`SELECT sp.id, sp.name, sp.customer_id FROM sales_projects sp WHERE sp.is_archived = 0 AND ${spVis.sql} ORDER BY sp.name`, ...spVis.params);
  return all<{ id: number; name: string }>(`SELECT c.id, c.name FROM customers c WHERE c.is_archived = 0 AND ${vis.sql} ORDER BY c.name`, ...vis.params)
    .map((c) => ({ ...c, projects: projects.filter((p) => p.customer_id === c.id).map(({ id, name }) => ({ id, name })) }));
}
r.get('/targets', (req, res) => {
  requireUserPerm(req.user, 'task_screen.create');
  res.json(targets(req.user));
});

/** Khách hàng (trống = việc không gắn khách hàng) và dự án (trống = việc chung) người dùng được giao việc vào */
function targetOf(user: AuthUser, customerId: unknown, projectId: unknown) {
  if (!customerId) {
    if (projectId) throw badRequest('Chọn khách hàng của dự án');
    return { customer: null, projectId: null };
  }
  const c = targets(user).find((x) => x.id === Number(customerId));
  if (!c) throw badRequest('Chọn khách hàng bạn đang tham gia');
  if (!projectId) return { customer: c, projectId: null };
  if (!c.projects.some((p) => p.id === Number(projectId))) throw badRequest('Chọn dự án bạn đang tham gia của khách hàng này');
  return { customer: c, projectId: Number(projectId) };
}

/** Công việc :tid trong phạm vi: của mình hoặc nhân viên trực tiếp (được giao hoặc đã giao), hoặc Xem tất cả */
function loadTask(req: Request, id: unknown) {
  const t = get('SELECT * FROM customer_tasks WHERE id = ?', Number(id));
  if (!t) throw notFound('Không tìm thấy công việc');
  if (!seesAll(req.user) && !teamIds(req.user.id).some((id) => id === t.assignee_id || id === t.created_by)) throw forbidden('Công việc này không phải của bạn hoặc nhân viên của bạn');
  return t;
}

/** Người được giao: ?task=<id> khi sửa; ?customer=&project= khi giao mới — người tham gia khách hàng / dự án; không gắn khách hàng: mọi nhân sự */
r.get('/members', (req, res) => {
  if (req.query.task) {
    requireUserPerm(req.user, 'task_screen.edit');
    const t = loadTask(req, req.query.task);
    return res.json(taskMembers(t.customer_id, t.sales_project_id));
  }
  requireUserPerm(req.user, 'task_screen.create');
  const { customer, projectId } = targetOf(req.user, req.query.customer, req.query.project);
  res.json(taskMembers(customer?.id ?? null, projectId));
});

/** Chi tiết công việc kèm trao đổi */
r.get('/:tid', (req, res) => {
  const t = loadTask(req, req.params.tid);
  const [detail] = withOpen(req.user, all(`${TASK_ROWS} WHERE t.id = ?`, t.id));
  res.json({ ...detail, mention_ids: taskMentionIds(t as any), activities: all(`SELECT a.*, u.full_name AS user_name FROM customer_activities a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.task_id = ? ORDER BY a.created_at, a.id`, t.id) });
});

/** Trao đổi trong công việc = trao đổi của khách hàng / dự án chứa việc, gắn thêm công việc → hiện cả hai nơi */
r.post('/:tid/activities', (req, res) => {
  const t: any = loadTask(req, req.params.tid);
  const v = check(() => cleanActivity(req.body || {}, localDate()));
  const { id } = run('INSERT INTO customer_activities(customer_id, user_id, kind, activity_date, content, sales_project_id, task_id) VALUES (?,?,?,?,?,?,?)',
    t.customer_id, req.user.id, v.kind, v.activity_date, v.content, t.sales_project_id, t.id);
  notifyTaskMentions(t, req.user.id, v.content);
  res.status(201).json(get('SELECT a.*, u.full_name AS user_name FROM customer_activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.id = ?', id));
});

r.delete('/:tid/activities/:aid', (req, res) => {
  const t = loadTask(req, req.params.tid);
  const a = get('SELECT * FROM customer_activities WHERE id = ? AND task_id = ?', Number(req.params.aid), t.id);
  if (!a) throw notFound('Không tìm thấy trao đổi');
  if (a.user_id !== req.user.id) throw forbidden('Bạn chỉ xóa được trao đổi do mình ghi');
  run('DELETE FROM customer_activities WHERE id = ?', a.id);
  res.json({ ok: true });
});

r.post('/', (req, res) => {
  requireUserPerm(req.user, 'task_screen.create');
  const { customer, projectId } = targetOf(req.user, req.body?.customer_id, req.body?.sales_project_id);
  res.status(201).json(createTask(req.user, customer, projectId, req.body));
});

r.patch('/:tid', (req, res) => {
  requireUserPerm(req.user, 'task_screen.edit');
  updateTask(req.user, loadTask(req, req.params.tid), req.body);
  res.json({ ok: true });
});

r.delete('/:tid', (req, res) => {
  const t = loadTask(req, req.params.tid);
  const perms = userPermissions(req.user);
  if (!(perms.has('task_screen.create') && t.created_by === req.user.id) && !perms.has('task_screen.delete')) throw forbidden('Bạn chỉ xóa được công việc do mình tạo');
  tx(() => {
    // Không gắn khách hàng: trao đổi không còn nơi nào khác để xem → xóa cùng công việc
    if (!t.customer_id) run('DELETE FROM customer_activities WHERE task_id = ?', t.id);
    run('DELETE FROM customer_tasks WHERE id = ?', t.id);
  });
  res.json({ ok: true });
});

export default r;
