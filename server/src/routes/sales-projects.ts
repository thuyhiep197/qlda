import { Router, type Request } from 'express';
import { all, get, localDate, now, run, tx } from '../db.ts';
import { audit } from '../audit.ts';
import { accessibleProjectIds, badRequest, forbidden, userPermissions, type AuthUser, type Permission } from '../permissions.ts';
import { cleanSalesProject, customerCode, salesProjectCode } from '../customer.ts';
import { journeyProgress, journeyStatus } from '../journey.ts';
import { syncJourneys } from '../journey-sync.ts';
import { autoProjectStatuses } from '../phases.ts';
import { customerMembers, loadCustomer, mentionableIds, loadCustomerRef, loadSalesProjectOf, managesSalesProject, visibleSalesProjectsSql } from '../customer-access.ts';
import { checkPeople, namesSql, savePeople, type PeopleRole } from '../people.ts';
import type { PeopleChange } from '../people-history.ts';
import { callAlerts, callsOf, TASK_SELECT } from './customer-work.ts';

/**
 * Dự án của khách hàng (cấp 2 dưới khách hàng) — do Kinh doanh tạo và theo dõi.
 * Mỗi dự án có mã (mã khách hàng + số), Kinh doanh, AM, BA/PM, sản phẩm, ghi chú và hành trình bán hàng (quy trình I–IV) riêng;
 * tình trạng tự động theo phần đang chạy của hành trình. Phía phân hệ Dự án gắn dự án sản xuất với dự án của khách hàng.
 */
const r = Router();

function check<T>(fn: () => T): T {
  try { return fn(); } catch (e) { throw badRequest(e instanceof Error ? e.message : String(e)); }
}

/** Gán mã cho khách hàng chưa có mã (khách hàng có từ trước, khách hàng mới tạo) — tự sinh từ tên, không sửa */
export function assignCustomerCodes() {
  const taken = all<{ code: string }>('SELECT code FROM customers WHERE code IS NOT NULL').map((x) => x.code);
  for (const c of all<{ id: number; name: string }>('SELECT id, name FROM customers WHERE code IS NULL ORDER BY id')) {
    const code = customerCode(c.name, taken);
    run('UPDATE customers SET code = ? WHERE id = ?', code, c.id);
    taken.push(code);
  }
}

/** Vai trò người của dự án của khách hàng (id tài khoản): Sale, AM, BA/PM, Dev, Tester */
const ROLES: PeopleRole[] = ['kd', 'am', 'ba', 'dev', 'tester'];
/** Tên các sản phẩm của dự án (một dự án chọn được nhiều sản phẩm), cách nhau dấu phẩy, theo thứ tự đã chọn */
const PRODUCT_NAMES = `(SELECT group_concat(name, ', ') FROM (SELECT pd.name FROM sales_project_products spp JOIN products pd ON pd.id = spp.product_id
    WHERE spp.sales_project_id = sp.id ORDER BY spp.position, pd.name))`;
const SP_SELECT = `SELECT sp.*, c.name AS customer_name, pt.name AS product_type_name, ${PRODUCT_NAMES} AS product_name, pr.key AS project_key, pr.name AS project_name,
    ${ROLES.map((r) => `${namesSql('sales_project_owners', 'sales_project_id', 'sp.id', r)} AS ${r}_names`).join(',\n    ')},
    (SELECT COUNT(*) FROM customer_tasks t WHERE t.sales_project_id = sp.id AND t.status <> 'done') AS open_tasks
  FROM sales_projects sp JOIN customers c ON c.id = sp.customer_id LEFT JOIN product_types pt ON pt.id = sp.product_type_id
  LEFT JOIN projects pr ON pr.id = sp.project_id`;

/** Sản phẩm của các dự án: id dự án → [id sản phẩm] theo thứ tự đã chọn */
export function productIdsBySalesProject() {
  const map = new Map<number, number[]>();
  for (const x of all<{ sales_project_id: number; product_id: number }>('SELECT sales_project_id, product_id FROM sales_project_products ORDER BY sales_project_id, position, product_id')) {
    if (!map.has(x.sales_project_id)) map.set(x.sales_project_id, []);
    map.get(x.sales_project_id)!.push(x.product_id);
  }
  return map;
}

/**
 * Danh sách dự án (của các khách hàng trong ids, hoặc tất cả) kèm tình trạng và tiến độ hành trình.
 * user: chỉ dự án người dùng được xem; archived: kèm cả dự án đã lưu trữ.
 */
export function salesProjectsOf(customerIds: number[] | 'all', opts: { user?: AuthUser; archived?: boolean } = {}, today = localDate()) {
  const where: string[] = [], params: unknown[] = [];
  if (customerIds !== 'all') {
    if (!customerIds.length) return [];
    where.push(`sp.customer_id IN (${customerIds.map(() => '?').join(',')})`); params.push(...customerIds);
  }
  if (!opts.archived) where.push('sp.is_archived = 0');
  if (opts.user) { const v = visibleSalesProjectsSql(opts.user); where.push(v.sql); params.push(...v.params); }
  const rows = all(`${SP_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sp.customer_id, sp.code`, ...(params as any[]));
  const steps = new Map<number, any[]>();
  for (const st of all('SELECT id, sales_project_id, depth, position, code, title, status, due_date FROM journey_steps WHERE sales_project_id IS NOT NULL ORDER BY sales_project_id, position, id')) {
    if (!steps.has(st.sales_project_id)) steps.set(st.sales_project_id, []);
    steps.get(st.sales_project_id)!.push(st);
  }
  // Lịch gọi đã đến ngày mà chưa xác nhận → cảnh báo cho mọi người xem được dự án (có quyền Trao đổi – Xem)
  const calls = callAlerts(today);
  const products = productIdsBySalesProject();
  const out = rows.map((p: any) => {
    const list = steps.get(p.id) ?? [];
    const j = journeyProgress(list, today);
    return { ...p, product_ids: products.get(p.id) ?? [], status: journeyStatus(list), journey_pct: j.total ? j.pct : null,
      journey_overdue: j.sections.reduce((n, s) => n + s.overdue, 0), call_alert: calls.get(p.id) ?? null };
  });
  return opts.user ? out.map(forViewer(opts.user)) : out;
}

/** Không có quyền Dự án của khách hàng – Xem: chỉ giữ tên dự án, tên khách hàng (và trạng thái lưu trữ để lọc danh sách) */
const NAME_ONLY = ['id', 'customer_id', 'customer_name', 'name', 'is_archived'];
/** Dữ liệu của chức năng khác gắn vào dự án — vẫn trả về theo ô quyền của chức năng đó khi chỉ được xem tên dự án */
const FUNCTION_EXTRAS = ['open_tasks', 'call_alert', 'journey_pct', 'journey_overdue', 'project_key', 'project_name'];

/**
 * Dữ liệu của chức năng khác gắn vào dự án của khách hàng chỉ trả về khi người xem có quyền Xem chức năng đó:
 * số việc đang mở (Công việc), cảnh báo lịch gọi (Trao đổi), tiến độ / số bước quá hạn (Hành trình),
 * dự án sản xuất đã gắn (Kế hoạch, và vào được dự án đó). Tình trạng tự động vẫn là dữ liệu của dự án của khách hàng.
 * Thông tin của chính dự án (mã, sản phẩm, tình trạng, Sale/AM/BA/Dev/Tester, ghi chú, mô tả)
 * chỉ khi có quyền Dự án của khách hàng – Xem; không có thì chỉ tên dự án, tên khách hàng.
 */
export function forViewer(user: AuthUser) {
  const perms = userPermissions(user);
  const info = perms.has('sales_project.view');
  const access = perms.has('plan.view') ? accessibleProjectIds(user) : [];
  return <T extends Record<string, any>>(p: T): T => {
    const v: Record<string, any> = { ...p };
    if (!perms.has('ctask.view')) delete v.open_tasks;
    if (!perms.has('ctalk.view')) v.call_alert = null;
    if (!perms.has('journey.view')) { delete v.journey_pct; delete v.journey_overdue; }
    if (!(v.project_id && (access === 'all' || access.includes(v.project_id)))) { v.project_key = null; v.project_name = null; }
    if (!info) return Object.fromEntries(Object.entries(v).filter(([k]) => NAME_ONLY.includes(k) || FUNCTION_EXTRAS.includes(k))) as T;
    return v as T;
  };
}

/** Dự án :pid của khách hàng :id — cần quyền perm (không truyền = một ô Xem bất kỳ của phân hệ) và dự án trong phạm vi; không cần Thông tin khách hàng – Xem */
function loadSalesProject(req: Request, perm?: Permission) {
  const c = loadCustomerRef(req, perm);
  const sp = loadSalesProjectOf(req.user, c.id, req.params.pid, perm);
  return { c, sp };
}

/**
 * Kiểm tra sản phẩm với danh mục: mọi sản phẩm phải có thật. Đã chọn sản phẩm thì loại sản phẩm theo các sản phẩm đó
 * (cùng một loại → loại đó; khác loại → để trống); chưa chọn sản phẩm thì giữ loại người dùng chọn.
 */
function validate(body: any) {
  const v = check(() => cleanSalesProject(body));
  if (v.product_type_id && !get('SELECT 1 FROM product_types WHERE id = ?', v.product_type_id)) throw badRequest('Loại sản phẩm không hợp lệ');
  if (v.product_ids.length) {
    const types = v.product_ids.map((id) => get<{ type_id: number }>('SELECT type_id FROM products WHERE id = ?', id)?.type_id);
    if (types.some((t) => !t)) throw badRequest('Sản phẩm không hợp lệ');
    v.product_type_id = new Set(types).size === 1 ? types[0]! : null;
  }
  return v;
}

/** Ghi lại các sản phẩm của dự án theo thứ tự đã chọn */
function saveProducts(spId: number, ids: number[]) {
  run('DELETE FROM sales_project_products WHERE sales_project_id = ?', spId);
  ids.forEach((id, i) => run('INSERT INTO sales_project_products(sales_project_id, product_id, position) VALUES (?,?,?)', spId, id, i));
}

/** Id tài khoản theo vai trò của dự án: { kd: [...], am: [...], ... } */
const ownerIds = (spId: number) => {
  const rows = all<{ user_id: number; role: PeopleRole }>('SELECT user_id, role FROM sales_project_owners WHERE sales_project_id = ?', spId);
  return Object.fromEntries(ROLES.map((r) => [r, rows.filter((o) => o.role === r).map((o) => o.user_id)])) as Record<PeopleRole, number[]>;
};
/** Kiểm tra (người mới phải đúng vị trí) và lưu người ở mọi vai trò */
function savePeopleOf(spId: number, v: Record<`${PeopleRole}_ids`, number[]>, before: Partial<Record<PeopleRole, number[]>>, change: PeopleChange) {
  for (const r of ROLES) checkPeople(v[`${r}_ids`], r, before[r] ?? []);
  savePeople('sales_project_owners', 'sales_project_id', spId, Object.fromEntries(ROLES.map((r) => [r, v[`${r}_ids`]])), change);
}
/** Tình trạng dự án của khách hàng (theo hành trình) để ghi vào lịch sử phụ trách */
const statusOf = (customerId: number, spId: number) => () =>
  (salesProjectsOf([customerId], { archived: true }).find((p: any) => p.id === spId) as any)?.status ?? null;

/** Người đang điền form Tạo / Sửa dự án (phân hệ Dự án): chọn khách hàng, dự án của khách hàng để gắn */
export function requireProjectForm(user: AuthUser) {
  const perms = userPermissions(user);
  if (!perms.has('project.create') && !perms.has('project.edit')) throw forbidden();
}

/** Tên dự án của một khách hàng — để phía phân hệ Dự án chọn gắn dự án sản xuất (người có quyền Dự án – Thêm / Sửa) */
r.get('/:id/project-names', (req, res) => {
  requireProjectForm(req.user);
  res.json(all(`SELECT sp.id, sp.code, sp.name, sp.project_id, pr.key AS project_key FROM sales_projects sp LEFT JOIN projects pr ON pr.id = sp.project_id
    WHERE sp.customer_id = ? ORDER BY sp.code`, Number(req.params.id)));
});

r.post('/:id/projects', (req, res) => {
  const c = loadCustomer(req, 'sales_project.create') as { id: number; name: string };
  const v = validate(req.body || {});
  const id = tx(() => {
    if (!get<{ code: string | null }>('SELECT code FROM customers WHERE id = ?', c.id)?.code) assignCustomerCodes();
    const cc = get<{ code: string }>('SELECT code FROM customers WHERE id = ?', c.id)!.code;
    const code = salesProjectCode(cc, all<{ code: string }>('SELECT code FROM sales_projects WHERE code LIKE ?', `${cc}-%`).map((x) => x.code));
    const { id } = run(`INSERT INTO sales_projects(customer_id, code, name, product_type_id, product_id, product_description, note, created_by)
      VALUES (?,?,?,?,?,?,?,?)`, c.id, code, v.name, v.product_type_id, v.product_id, v.product_description, v.note, req.user.id);
    savePeopleOf(id, v, {}, { by: req.user.full_name, phase: statusOf(c.id, id) });
    saveProducts(id, v.product_ids);
    return id;
  });
  audit(req, 'customer_updated', { target: c.name, detail: `Thêm dự án ${v.name}` });
  res.status(201).json(salesProjectsOf([c.id], { archived: true }).map(forViewer(req.user)).find((p: any) => p.id === id));
});

/**
 * Chi tiết dự án: thông tin, Kinh doanh / AM, tình trạng, công việc, tài liệu, trao đổi, dự án sản xuất đã gắn.
 * Vào được với một ô Xem bất kỳ của phân hệ khi dự án trong phạm vi; thông tin dự án chỉ khi có Dự án của khách hàng – Xem,
 * công việc / tài liệu / trao đổi / lịch gọi theo ô Xem của từng chức năng.
 */
r.get('/:id/projects/:pid', (req, res) => {
  const { c, sp } = loadSalesProject(req);
  syncJourneys([sp.id]);
  const p: any = salesProjectsOf([c.id], { archived: true }).map(forViewer(req.user)).find((x: any) => x.id === sp.id);
  p.can_manage = managesSalesProject(req.user, sp.id);
  const perms = userPermissions(req.user);
  if (perms.has('sales_project.view')) {
    const ids = ownerIds(sp.id);
    for (const r of ROLES) p[`${r}_ids`] = ids[r];
  }
  p.tasks = !perms.has('ctask.view') ? [] : all(`${TASK_SELECT} WHERE t.sales_project_id = ? ORDER BY t.status = 'done', t.due_date IS NULL, t.due_date, t.id`, sp.id);
  p.files = !perms.has('cfile.view') ? [] : all(`SELECT f.id, f.filename, f.mime, f.size, f.created_at, f.uploader_id, u.full_name AS uploader_name, f.step_id, s.title AS step_title
    FROM customer_files f LEFT JOIN users u ON u.id = f.uploader_id LEFT JOIN journey_steps s ON s.id = f.step_id
    WHERE f.sales_project_id = ? ORDER BY f.created_at DESC`, sp.id);
  p.activities = !perms.has('ctalk.view') ? [] : all(`SELECT a.*, u.full_name AS user_name, t.title AS task_title FROM customer_activities a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN customer_tasks t ON t.id = a.task_id
    WHERE a.sales_project_id = ? AND a.step_id IS NULL ORDER BY a.created_at, a.id`, sp.id);
  // Dự án sản xuất: tiến độ theo số việc; người không là thành viên chỉ xem tên
  p.calls = !perms.has('ctalk.view') ? [] : callsOf(sp.id);
  // Người tham gia dự án — chỉ những người này được giao việc, lịch gọi, bước
  p.member_ids = [...customerMembers(c.id, sp.id)];
  // Người được nhắc (@) trong trao đổi của dự án: Sale / AM / BA / Dev / Tester của dự án
  p.mention_ids = mentionableIds(c.id, sp.id);
  // Liên kết tiến độ sản xuất = dữ liệu phân hệ Dự án: chỉ trả về khi có quyền Kế hoạch – Xem
  p.production = null;
  if (sp.project_id && perms.has('plan.view')) {
    const access = accessibleProjectIds(req.user);
    const pr: any = get(`SELECT p.id, p.key, p.name, p.project_status, p.is_archived,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id AND i.type <> 'epic') AS total_issues,
        (SELECT COUNT(*) FROM issues i JOIN statuses s ON s.id = i.status_id WHERE i.project_id = p.id AND i.type <> 'epic' AND s.category = 'done') AS done_issues
      FROM projects p WHERE p.id = ?`, sp.project_id);
    if (pr) {
      pr.status_auto = autoProjectStatuses().get(pr.id)?.status ?? 'Chưa bắt đầu';
      pr.accessible = access === 'all' || access.includes(pr.id);
      p.production = pr;
    }
  }
  res.json(p);
});

r.patch('/:id/projects/:pid', (req, res) => {
  const { c, sp } = loadSalesProject(req, 'sales_project.edit');
  const before = ownerIds(sp.id);
  // Sản phẩm: không gửi thì giữ nguyên; chỉ gửi product_id (kiểu cũ) thì thay bằng một sản phẩm đó
  const products = req.body?.product_ids === undefined && req.body?.product_id !== undefined ? undefined : productIdsBySalesProject().get(sp.id) ?? [];
  const v = validate({ ...sp, product_ids: products, ...Object.fromEntries(ROLES.map((r) => [`${r}_ids`, before[r]])), ...req.body });
  tx(() => {
    run(`UPDATE sales_projects SET name = ?, product_type_id = ?, product_id = ?, product_description = ?, note = ?, updated_at = ? WHERE id = ?`,
      v.name, v.product_type_id, v.product_id, v.product_description, v.note, now(), sp.id);
    savePeopleOf(sp.id, v, before, { by: req.user.full_name, note: req.body?.people_note, phase: statusOf(c.id, sp.id) });
    saveProducts(sp.id, v.product_ids);
  });
  audit(req, 'customer_updated', { target: c.name, detail: `Sửa dự án ${sp.code} ${v.name}` });
  res.json({ ok: true });
});

/** Lưu trữ / mở lại dự án (không xóa): dự án đã lưu trữ ẩn khỏi danh sách; dự án sản xuất ở phân hệ Dự án giữ nguyên */
r.post('/:id/projects/:pid/archive', (req, res) => {
  const { c, sp } = loadSalesProject(req, 'sales_project.delete');
  const archived = req.body?.archived === false ? 0 : 1;
  run('UPDATE sales_projects SET is_archived = ?, updated_at = ? WHERE id = ?', archived, now(), sp.id);
  audit(req, 'customer_updated', { target: c.name, detail: `${archived ? 'Lưu trữ' : 'Mở lại'} dự án ${sp.code} ${sp.name}` });
  res.json({ ok: true });
});

export default r;
