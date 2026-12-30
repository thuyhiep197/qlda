import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Phân hệ Công việc: API thật trên CSDL tạm — Xem = việc của mình, Xem tất cả = mọi nhân viên, Thêm / Sửa / Xóa trên phạm vi đang thấy
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-tasks-'));
const { all, migrate, run, get } = await import('./db.ts');
const { seedRoles, HttpError } = await import('./permissions.ts');
migrate();
seedRoles();
const express = (await import('express')).default;
const taskRoutes = (await import('./routes/tasks.ts')).default;
const notificationRoutes = (await import('./routes/notifications.ts')).default;

const role = (name: string, perms: string[]) => run('INSERT INTO roles(name, permissions) VALUES (?, ?)', name, JSON.stringify(perms)).id;
const user = (username: string, perms: string[]) =>
  run("INSERT INTO users(username, full_name, password_hash, default_role_id) VALUES (?, ?, 'x', ?)", username, username, role(`r-${username}`, perms)).id;
// Đủ quyền bên phân hệ Khách hàng nhưng không có ô nào của phân hệ Công việc
const noCell = user('nocell', ['customer.view', 'customer.view_all', 'ctask.view', 'ctask.create', 'ctask.edit', 'ctask.delete']);
const boss = user('boss', ['task_screen.view', 'task_screen.view_all', 'task_screen.create', 'task_screen.edit', 'task_screen.delete']);
const lead = user('lead', ['task_screen.view', 'task_screen.create', 'task_screen.edit']);
const worker = user('worker', ['task_screen.view']);
const sale = user('sale', ['task_screen.view', 'customer.view', 'sales_project.view', 'ctask.view']);

run("INSERT OR IGNORE INTO geo_provinces(code, name) VALUES ('01', 'Thành phố Hà Nội')");
const province = get("SELECT name FROM geo_provinces WHERE code = '01'")!.name;
const cust = (name: string, archived = 0) => run("INSERT INTO customers(name, province_code, is_archived) VALUES (?, '01', ?)", name, archived).id;
const a = cust('Sở A'), b = cust('Sở B'), old = cust('Sở cũ', 1);
const proj = (c: number, code: string, archived = 0) => run('INSERT INTO sales_projects(customer_id, code, name, is_archived) VALUES (?, ?, ?, ?)', c, code, code, archived).id;
const pa = proj(a, 'A-01'), pOld = proj(a, 'A-02', 1);
for (const u of [lead, worker, sale]) run("INSERT INTO sales_project_owners(sales_project_id, user_id, role) VALUES (?, ?, 'dev')", pa, u);
const task = (c: number, sp: number | null, title: string, by: number, to: number | null, due: string | null = null, status = 'todo') =>
  run('INSERT INTO customer_tasks(customer_id, sales_project_id, title, created_by, assignee_id, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)', c, sp, title, by, to, due, status).id;
task(a, pa, 'xong', lead, worker, '2026-01-01', 'done');
task(a, pa, 'muộn', lead, worker, '2026-03-01');
const early = task(a, pa, 'sớm', lead, worker, '2026-02-01');
task(b, null, 'chung B', boss, worker);
const bossOwn = task(b, null, 'của sếp', boss, boss);
task(b, null, 'chưa giao', boss, null);
task(old, null, 'khách lưu trữ', boss, worker);
task(a, pOld, 'dự án lưu trữ', boss, worker);

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = get('SELECT * FROM users WHERE id = ?', Number(req.headers['x-user']))!; next(); });
app.use('/api/tasks', taskRoutes);
app.use('/api/notifications', notificationRoutes);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: String(err?.message) }));
const server = app.listen(0);
after(() => server.close());
const api = async (userId: number, url: string, method = 'GET', body?: object) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api${url}`,
    { method, headers: { 'x-user': String(userId), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const titles = async (u: number, scope = '') => (await api(u, `/tasks${scope && `?scope=${scope}`}`)).body.map((t: any) => t.title);

test('needs a view cell of the Công việc subsystem; cells of the Khách hàng subsystem neither open nor are needed for it', async () => {
  for (const url of ['/tasks', '/tasks?scope=all', '/tasks/targets']) assert.equal((await api(noCell, url)).status, 403, url);
  assert.equal((await api(noCell, `/tasks/${early}`, 'PATCH', { status: 'done' })).status, 403);
  assert.equal((await api(worker, '/tasks')).status, 200);
});

test('Xem: only tasks given to me and tasks I gave; Xem tất cả: tasks of every employee', async () => {
  assert.deepEqual(await titles(worker), ['sớm', 'muộn', 'chung B', 'xong'], 'also from a customer I do not take part in; archived ones are left out');
  assert.deepEqual(await titles(lead), []);
  assert.deepEqual(await titles(lead, 'assigned'), ['sớm', 'muộn', 'xong']);
  assert.deepEqual(await titles(boss), ['của sếp']);
  assert.deepEqual(await titles(boss, 'assigned'), ['chung B']);
  assert.equal((await api(lead, '/tasks?scope=all')).status, 403);
  assert.deepEqual(await titles(boss, 'all'), ['sớm', 'muộn', 'chung B', 'của sếp', 'chưa giao', 'xong']);
});

test('rows carry names only; the customer / project opens only for those who can see it there', async () => {
  const t = (await api(worker, '/tasks')).body[0];
  assert.deepEqual([t.customer_name, t.province_name, t.sales_project_name, t.assignee_name, t.created_by_name], ['Sở A', province, 'A-01', 'worker', 'lead']);
  assert.deepEqual([t.open_customer, t.open_project], [false, false]);
  const mine = task(a, pa, 'việc của sale', lead, sale);
  const s = (await api(sale, '/tasks')).body[0];
  assert.deepEqual([s.open_customer, s.open_project], [true, true]);
  run('DELETE FROM customer_tasks WHERE id = ?', mine);
});

test('Thêm: only customers and projects I take part in, any with Xem tất cả; start date kept and checked', async () => {
  assert.equal((await api(worker, '/tasks/targets')).status, 403);
  assert.deepEqual((await api(lead, '/tasks/targets')).body, [{ id: a, name: 'Sở A', projects: [{ id: pa, name: 'A-01' }] }]);
  assert.deepEqual((await api(boss, '/tasks/targets')).body.map((c: any) => c.name), ['Sở A', 'Sở B']);
  assert.ok((await api(lead, `/tasks/members?customer=${a}&project=${pa}`)).body.includes(worker));
  assert.equal((await api(lead, `/tasks/members?customer=${b}&project=`)).status, 400);
  assert.equal((await api(worker, '/tasks', 'POST', { title: 'x', customer_id: a, sales_project_id: pa })).status, 403);
  assert.equal((await api(lead, '/tasks', 'POST', { title: 'x', customer_id: b })).status, 400);
  assert.equal((await api(lead, '/tasks', 'POST', { title: 'x', customer_id: a, sales_project_id: pa, assignee_id: noCell + 1000 })).status, 400);
  const made = await api(lead, '/tasks', 'POST', { title: 'mới', description: '- Ý một\n- Ý hai', customer_id: a, sales_project_id: pa, assignee_id: worker, start_date: '2026-05-01', due_date: '2026-05-10' });
  assert.equal(made.status, 201);
  assert.equal((await api(lead, `/tasks/${made.body.id}`, 'PATCH', { status: 'doing' })).status, 200);
  assert.equal((await api(lead, '/tasks?scope=assigned')).body.find((t: any) => t.id === made.body.id).description, '- Ý một\n- Ý hai', 'line breaks kept, also after changing the status');
  assert.deepEqual({ ...get<any>('SELECT start_date, due_date, status, created_by FROM customer_tasks WHERE id = ?', made.body.id) }, { start_date: '2026-05-01', due_date: '2026-05-10', status: 'doing', created_by: lead });
  assert.equal((await api(lead, `/tasks/${made.body.id}`, 'PATCH', { start_date: '2026-06-01' })).status, 400);
  // Việc mình tạo: xóa được khi có ô Thêm
  assert.equal((await api(lead, `/tasks/${made.body.id}`, 'DELETE')).status, 200);
});

test('Sửa, Xóa apply to the tasks in my scope', async () => {
  assert.equal((await api(worker, `/tasks/${early}`, 'PATCH', { status: 'done' })).status, 403, 'needs Sửa');
  assert.equal((await api(lead, `/tasks/${bossOwn}`, 'PATCH', { status: 'done' })).status, 403, 'not my task');
  assert.equal((await api(lead, `/tasks/members?task=${bossOwn}`)).status, 403);
  assert.equal((await api(lead, `/tasks/${bossOwn}`, 'DELETE')).status, 403);
  assert.equal((await api(worker, `/tasks/${early}`, 'DELETE')).status, 403);
  assert.equal((await api(boss, `/tasks/${early}`, 'PATCH', { status: 'doing' })).status, 200, 'Xem tất cả: any task');
  assert.equal((await api(boss, `/tasks/${early}`, 'DELETE')).status, 200);
});

test('the person given a task is notified: opens the customer project when they can see it there, otherwise the task itself', async () => {
  run('DELETE FROM notifications');
  const made: number[] = [];
  const give = async (to: number) => made.push((await api(lead, '/tasks', 'POST', { title: 'báo', customer_id: a, sales_project_id: pa, assignee_id: to })).body.id);
  await give(worker);
  await give(sale);
  assert.deepEqual(all<any>('SELECT user_id, link FROM notifications ORDER BY id').map((n) => [n.user_id, n.link]), [[worker, `task:${made[0]}`], [sale, `tasks:${pa}`]]);
  assert.equal((await api(worker, '/notifications')).body.items.length, 1);
  assert.equal((await api(sale, '/notifications')).body.items.length, 1);
});

test('task detail and its exchanges: whoever sees the task reads and writes; only the writer deletes; also shown in the customer project', async () => {
  run('DELETE FROM notifications');
  const id = task(a, pa, 'có trao đổi', lead, worker);
  const url = `/tasks/${id}`;
  for (const [u, status] of [[worker, 200], [lead, 200], [boss, 200], [sale, 403], [noCell, 403]]) assert.equal((await api(u, url)).status, status, String(u));
  assert.equal((await api(sale, `${url}/activities`, 'POST', { kind: 'internal', content: 'x' })).status, 403);
  assert.equal((await api(worker, `${url}/activities`, 'POST', { kind: 'internal', content: ' ' })).status, 400);
  // Người chỉ có ô Xem vẫn ghi được
  const made = await api(worker, `${url}/activities`, 'POST', { kind: 'internal', content: 'nhờ @lead và @sale xem, @nocell không liên quan' });
  assert.equal(made.status, 201);
  const d = (await api(lead, url)).body;
  assert.deepEqual([d.customer_name, d.sales_project_name, d.activities.length, d.activities[0].user_name], ['Sở A', 'A-01', 1, 'worker']);
  assert.ok([worker, lead, boss].every((u) => d.mention_ids.includes(u)));
  assert.deepEqual({ ...get<any>('SELECT customer_id, sales_project_id, task_id, step_id FROM customer_activities WHERE id = ?', made.body.id) }, { customer_id: a, sales_project_id: pa, task_id: id, step_id: null });
  // @nhắc: người mở được việc → chi tiết công việc; sale không có Trao đổi – Xem và không thấy việc → không nhận
  assert.deepEqual(all<any>('SELECT user_id, link FROM notifications').map((n) => [n.user_id, n.link]), [[lead, `task:${id}`]]);
  assert.equal((await api(lead, '/notifications')).body.items.length, 1);
  // Không còn thấy việc → thông báo ẩn
  run('UPDATE customer_tasks SET created_by = ? WHERE id = ?', boss, id);
  assert.equal((await api(lead, '/notifications')).body.items.length, 0);
  assert.equal((await api(boss, `${url}/activities/${made.body.id}`, 'DELETE')).status, 403);
  const second = await api(boss, `${url}/activities`, 'POST', { kind: 'meeting', activity_date: '2026-12-20', content: 'đã gặp' });
  assert.equal((await api(boss, `${url}/activities/${second.body.id}`, 'DELETE')).status, 200);
  // Xóa công việc: trao đổi còn ở dự án
  assert.equal((await api(boss, url, 'DELETE')).status, 200);
  assert.deepEqual({ ...get<any>('SELECT sales_project_id, task_id FROM customer_activities WHERE id = ?', made.body.id) }, { sales_project_id: pa, task_id: null });
});

test('customer is optional: a task without one goes to any staff member, is listed, notified, discussed and deleted with its exchanges', async () => {
  run('DELETE FROM notifications');
  const outsider = user('outsider', ['task_screen.view']);
  const left = user('left', ['task_screen.view']);
  run('UPDATE users SET is_active = 0 WHERE id = ?', left);
  const admin = run("INSERT INTO users(username, full_name, password_hash, is_admin) VALUES ('root2', 'root2', 'x', 1)").id;
  const members = (await api(lead, '/tasks/members?customer=&project=')).body;
  assert.ok([outsider, worker, lead].every((id) => members.includes(id)));
  assert.ok(![left, admin].some((id) => members.includes(id)));

  const made = await api(lead, '/tasks', 'POST', { title: 'việc nội bộ', assignee_id: outsider, customer_id: null });
  assert.equal(made.status, 201);
  assert.equal(made.body.customer_id, null);
  for (const id of [left, admin]) assert.equal((await api(lead, '/tasks', 'POST', { title: 'x', assignee_id: id })).status, 400);
  assert.equal((await api(lead, '/tasks', 'POST', { title: 'x', sales_project_id: pa })).status, 400, 'a project needs its customer');
  assert.equal((await api(lead, '/tasks', 'POST', { title: 'x', customer_id: 99999 })).status, 400);
  assert.equal((await api(lead, '/tasks', 'POST', { title: 'x', customer_id: a, sales_project_id: pa, assignee_id: outsider })).status, 400, 'with a customer: participants only, as before');

  const row = (await api(outsider, '/tasks')).body[0];
  assert.deepEqual([row.title, row.customer_name, row.open_customer, row.open_project], ['việc nội bộ', null, false, false]);
  assert.ok((await titles(boss, 'all')).includes('việc nội bộ'));
  const url = `/tasks/${made.body.id}`;
  assert.equal((await api(sale, url)).status, 403);
  const n = (await api(outsider, '/notifications')).body;
  assert.deepEqual([n.unread, n.items[0].link, n.items[0].customer_id, n.items[0].text], [1, `task:${made.body.id}`, null, 'việc nội bộ']);

  assert.equal((await api(outsider, `${url}/activities`, 'POST', { kind: 'internal', content: 'gửi @lead' })).status, 201);
  assert.equal((await api(lead, '/notifications')).body.items[0].type, 'mention');
  assert.equal((await api(lead, url)).body.activities.length, 1);
  assert.equal((await api(lead, url, 'PATCH', { assignee_id: worker })).status, 200);
  assert.equal((await api(worker, '/notifications')).body.items[0].text, 'việc nội bộ');
  assert.equal((await api(lead, url, 'PATCH', { assignee_id: left })).status, 400);
  assert.equal((await api(lead, url, 'DELETE')).status, 200);
  assert.equal(get<any>('SELECT COUNT(*) n FROM customer_activities WHERE customer_id IS NULL')!.n, 0);
});

test('schema v42 keeps every task, exchange and their link, also when run on existing data', () => {
  const id = task(a, pa, 'giữ nguyên', lead, worker);
  const act = run("INSERT INTO customer_activities(customer_id, user_id, activity_date, content, task_id) VALUES (?, ?, '2026-12-01', 'x', ?)", a, lead, id).id;
  const count = () => [get<any>('SELECT COUNT(*) n FROM customer_tasks')!.n, get<any>('SELECT COUNT(*) n FROM customer_activities')!.n];
  const before = count();
  run('PRAGMA user_version = 41');
  migrate();
  assert.deepEqual(count(), before);
  assert.deepEqual({ ...get<any>('SELECT customer_id, task_id FROM customer_activities WHERE id = ?', act) }, { customer_id: a, task_id: id });
  assert.equal(get<any>('SELECT customer_id FROM customer_tasks WHERE id = ?', id)!.customer_id, a);
  assert.deepEqual(all('PRAGMA foreign_key_check'), []);
});
