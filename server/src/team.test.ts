import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Quản lý trực tiếp thấy khách hàng, dự án, công việc của nhân viên: API thật trên CSDL tạm
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-team-'));
const { migrate, run, get } = await import('./db.ts');
const { seedRoles, HttpError, accessibleProjectIds, projectPermissions } = await import('./permissions.ts');
migrate();
seedRoles();
const { canSeeCustomer, canSeeSalesProject, customerMembers, mentionableIds } = await import('./customer-access.ts');
const { customerNoticeScopeSql, projectMentionIds, taskMentionIds } = await import('./notify.ts');
const { userPermissions } = await import('./permissions.ts');
const express = (await import('express')).default;

const role = (name: string, perms: string[]) => run('INSERT INTO roles(name, permissions) VALUES (?, ?)', name, JSON.stringify(perms)).id;
const dept = (code: string, parent: number | null = null) => run('INSERT INTO departments(code, name, parent_id) VALUES (?, ?, ?)', code, code, parent).id;
const manage = (dep: number, u: number) => run('INSERT INTO department_managers(department_id, user_id) VALUES (?, ?)', dep, u);
const led = new Map<number, number>(); // phòng do mỗi người quản lý
const user = (name: string, perms: string[], manager: number | null = null) => {
  if (manager && !led.has(manager)) { led.set(manager, dept(`T-${manager}`)); manage(led.get(manager)!, manager); }
  return run("INSERT INTO users(username, full_name, password_hash, default_role_id, department_id) VALUES (?, ?, 'x', ?, ?)", name, name, role(`r-${name}`, perms), manager ? led.get(manager)! : null).id;
};
const VIEW = ['customer.view', 'sales_project.view', 'ctalk.view', 'task_screen.view', 'project.view', 'issue.view'];
const director = user('director', VIEW);
const manager = user('manager', [...VIEW, 'customer.edit', 'task_screen.create', 'task_screen.edit'], director);
const viewer = user('viewer', VIEW);
const noCell = user('nocell', ['dashboard.view']);
const staff = user('staff', [...VIEW, 'customer.edit'], manager);
const staff2 = user('staff2', VIEW, viewer);
const staff3 = user('staff3', VIEW, noCell);
// Nhân viên có Xem tất cả: quản lý chỉ thấy phần nhân viên tham gia
const wide = user('wide', [...VIEW, 'customer.view_all', 'project.view_all', 'task_screen.view_all'], manager);

const cust = (name: string) => run('INSERT INTO customers(name) VALUES (?)', name).id;
const [a, b, c, d] = ['Sở A', 'Sở B', 'Sở C', 'Sở D'].map(cust);
const sp = (customer: number, code: string) => run('INSERT INTO sales_projects(customer_id, code, name) VALUES (?, ?, ?)', customer, code, code).id;
const pa = sp(a, 'A-01'), pb1 = sp(b, 'B-01'), pb2 = sp(b, 'B-02'), pd = sp(d, 'D-01');
run("INSERT INTO customer_owners(customer_id, user_id, role) VALUES (?, ?, 'kd')", a, staff);
run("INSERT INTO sales_project_owners(sales_project_id, user_id, role) VALUES (?, ?, 'dev')", pb1, staff);
for (const u of [staff2, staff3]) run("INSERT INTO customer_owners(customer_id, user_id, role) VALUES (?, ?, 'kd')", c, u);
const prod = (key: string, member: number | null) => {
  const id = run("INSERT INTO projects(key, name, type) VALUES (?, ?, 'kanban')", key, key).id;
  if (member) run('INSERT INTO project_members(project_id, user_id, role_id) VALUES (?, ?, (SELECT default_role_id FROM users WHERE id = ?))', id, member, member);
  return id;
};
const p1 = prod('PONE', staff), p2 = prod('PTWO', null), p3 = prod('PTHREE', staff3);
const task = (title: string, customer: number, project: number | null, by: number | null, to: number | null) =>
  run('INSERT INTO customer_tasks(customer_id, sales_project_id, title, created_by, assignee_id) VALUES (?, ?, ?, ?, ?)', customer, project, title, by, to).id;
const given = task('nhân viên được giao', a, pa, viewer, staff), gave = task('nhân viên giao', a, null, staff, viewer), other = task('của người khác', d, pd, viewer, viewer);

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = get('SELECT * FROM users WHERE id = ?', Number(req.headers['x-user']))!; next(); });
app.use('/api/tasks', (await import('./routes/tasks.ts')).default);
app.use('/api/customers', (await import('./routes/customers.ts')).default);
app.use('/api/projects', (await import('./routes/projects.ts')).default);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: String(err?.message) }));
const server = app.listen(0);
after(() => server.close());
const api = async (u: number, url: string, method = 'GET', body?: object) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api${url}`,
    { method, headers: { 'x-user': String(u), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const U = (id: number) => get('SELECT * FROM users WHERE id = ?', id)! as any;
const names = async (u: number, url: string, k = 'name') => (await api(u, url)).body.map((x: any) => x[k]).sort();

test('customers and customer projects: those of direct reports only, not of reports of reports nor what a report sees by Xem tất cả', async () => {
  const list = (await api(manager, '/customers')).body;
  assert.deepEqual(list.map((x: any) => x.name).sort(), ['Sở A', 'Sở B']);
  assert.ok(list.every((x: any) => !x.is_mine), 'Khách hàng của tôi stays my own');
  assert.deepEqual([pa, pb1, pb2, pd].map((x) => canSeeSalesProject(U(manager), x)), [true, true, false, false], 'only the project the report takes part in');
  assert.deepEqual(await names(director, '/customers'), []);
  assert.equal((await api(director, `/customers/${a}`)).status, 403);
  assert.deepEqual(await names(staff2, '/customers'), ['Sở C'], 'a report does not see the manager side');
});

test('needs the Xem cell; write actions follow the cells the manager has', async () => {
  assert.equal(canSeeCustomer(U(noCell), c), false);
  assert.equal((await api(noCell, '/customers')).status, 403);
  assert.equal((await api(noCell, '/tasks?scope=team')).status, 403);
  assert.deepEqual(accessibleProjectIds(U(noCell)), []);
  assert.equal(projectPermissions(U(noCell), p3), null);
  assert.equal((await api(manager, `/customers/${a}`, 'PATCH', { name: 'Sở A' })).status, 200);
  assert.equal((await api(manager, `/customers/${c}`, 'PATCH', { name: 'Sở C' })).status, 403);
  assert.equal((await api(viewer, `/customers/${c}`)).status, 200);
  assert.equal((await api(viewer, `/customers/${c}`, 'PATCH', { name: 'Sở C' })).status, 403);
});

test('production projects a direct report is a member of', async () => {
  assert.deepEqual(accessibleProjectIds(U(manager)), [p1]);
  assert.deepEqual(await names(manager, '/projects', 'key'), ['PONE']);
  assert.ok(projectPermissions(U(manager), p1)?.has('project.view'));
  assert.ok(!projectPermissions(U(manager), p1)?.has('project.edit'), 'own cells of the manager');
  assert.equal(projectPermissions(U(manager), p2), null);
  assert.equal(projectPermissions(U(director), p1), null);
  assert.ok(projectMentionIds(p1).includes(manager) && !projectMentionIds(p1).includes(director));
});

test('tasks: Việc của nhân viên = given to or by direct reports; open, edit and assign there', async () => {
  assert.deepEqual(await names(manager, '/tasks?scope=team', 'title'), ['nhân viên giao', 'nhân viên được giao']);
  assert.deepEqual(await names(manager, '/tasks', 'title'), []);
  assert.deepEqual(await names(director, '/tasks?scope=team', 'title'), []);
  assert.equal((await api(manager, `/tasks/${given}`)).status, 200);
  assert.equal((await api(manager, `/tasks/${gave}`, 'PATCH', { status: 'doing' })).status, 200);
  assert.equal((await api(manager, `/tasks/${gave}`, 'DELETE')).status, 403, 'no Xóa cell');
  assert.equal((await api(manager, `/tasks/${other}`)).status, 403);
  assert.equal((await api(director, `/tasks/${given}`)).status, 403);
  assert.equal((await api(manager, '/tasks?scope=all')).status, 403);
  assert.deepEqual(await names(manager, '/tasks/targets'), ['Sở A', 'Sở B']);
  assert.equal((await api(manager, '/tasks', 'POST', { title: 'giao', customer_id: a, sales_project_id: pa, assignee_id: staff })).status, 201);
});

test('the direct manager can be assigned and mentioned; notices follow the same scope', () => {
  assert.ok(customerMembers(a, pa).has(manager) && !customerMembers(a, pa).has(director));
  assert.ok(mentionableIds(a, null).includes(manager) && !mentionableIds(a, null).includes(director));
  assert.ok(taskMentionIds(get('SELECT * FROM customer_tasks WHERE id = ?', given) as any).includes(manager));
  const add = (link: string, customer: number) => run("INSERT INTO notifications(user_id, type, customer_id, link) VALUES (?, 'mention', ?, ?)", manager, customer, link).id;
  const seen = (id: number) => !!get(`SELECT 1 FROM notifications n WHERE n.id = ? AND ${customerNoticeScopeSql(U(manager), userPermissions(U(manager)))}`, id);
  assert.deepEqual([add(`task:${given}`, a), add(`info:${pa}`, a), add('info', a), add(`task:${other}`, d), add('info', c)].map(seen), [true, true, true, false, false]);
});

test('department managers: own department plus managers of the groups right below, several managers alike', async () => {
  const { reportIds, managersOf } = await import('./team.ts');
  const root = dept('X-ROOT'), room = dept('X-ROOM', root), dev = dept('X-DEV', room), ba = dept('X-BA', room);
  const put = (name: string, dep: number) => { const id = user(name, VIEW); run('UPDATE users SET department_id = ? WHERE id = ?', dep, id); return id; };
  const boss = put('x-boss', root), head = put('x-head', room), deputy = put('x-deputy', room), direct = put('x-direct', room);
  const devLead = put('x-devlead', dev), devStaff = put('x-dev', dev), baStaff = put('x-ba', ba);
  manage(root, boss); manage(room, head); manage(room, deputy); manage(dev, devLead);
  assert.deepEqual(reportIds(head), [deputy, direct, devLead], 'not the staff inside groups, not a group without a manager');
  assert.deepEqual(reportIds(deputy), [head, direct, devLead]);
  assert.deepEqual(reportIds(devLead), [devStaff]);
  assert.deepEqual(reportIds(boss), [head, deputy]);
  assert.deepEqual(reportIds(devStaff), []);
  const up = (id: number) => managersOf([id]).map((m) => m.id).sort((x, y) => x - y);
  assert.deepEqual([up(devStaff), up(devLead), up(head), up(baStaff), up(boss)], [[devLead], [head, deputy], [boss, deputy], [], []], 'the same rule seen from below');
});

test('changing the department manager takes effect at once', async () => {
  run('UPDATE department_managers SET user_id = ? WHERE department_id = ?', viewer, led.get(manager)!);
  assert.deepEqual(await names(manager, '/customers'), []);
  assert.deepEqual(accessibleProjectIds(U(manager)), []);
  assert.deepEqual(await names(viewer, '/customers'), ['Sở A', 'Sở B', 'Sở C', 'Sở D'], 'reports side plus own task at Sở D');
  assert.ok(wide);
});
