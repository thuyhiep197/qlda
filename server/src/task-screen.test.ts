import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Màn hình Công việc: API thật trên CSDL tạm — quyền mở màn, ba danh sách, phạm vi, ngày bắt đầu
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-tasks-'));
const { migrate, run, get } = await import('./db.ts');
const { seedRoles, HttpError } = await import('./permissions.ts');
migrate();
seedRoles();
const express = (await import('express')).default;
const customerWorkRoutes = (await import('./routes/customer-work.ts')).default;
const customerRoutes = (await import('./routes/customers.ts')).default;

const role = (name: string, perms: string[]) => run('INSERT INTO roles(name, permissions) VALUES (?, ?)', name, JSON.stringify(perms)).id;
const user = (username: string, perms: string[]) =>
  run("INSERT INTO users(username, full_name, password_hash, default_role_id) VALUES (?, ?, 'x', ?)", username, username, role(`r-${username}`, perms)).id;
const BOTH = ['task_screen.view', 'ctask.view'];
const noScreen = user('noscreen', ['customer.view', 'customer.view_all', 'ctask.view']);
const noTask = user('notask', ['customer.view', 'customer.view_all', 'task_screen.view']);
const boss = user('boss', [...BOTH, 'customer.view', 'customer.view_all', 'ctask.create', 'ctask.edit']);
const worker = user('worker', BOTH);
const sale = user('sale', [...BOTH, 'customer.view']);

run("INSERT OR IGNORE INTO geo_provinces(code, name) VALUES ('01', 'Thành phố Hà Nội')");
const province = get("SELECT name FROM geo_provinces WHERE code = '01'")!.name;
const cust = (name: string, archived = 0) => run("INSERT INTO customers(name, province_code, is_archived) VALUES (?, '01', ?)", name, archived).id;
const a = cust('Sở A'), b = cust('Sở B'), old = cust('Sở cũ', 1);
const proj = (c: number, code: string, archived = 0) => run('INSERT INTO sales_projects(customer_id, code, name, is_archived) VALUES (?, ?, ?, ?)', c, code, code, archived).id;
const pa = proj(a, 'A-01'), pOld = proj(a, 'A-02', 1);
run("INSERT INTO customer_owners(customer_id, user_id, role) VALUES (?, ?, 'kd')", b, sale);
const task = (c: number, sp: number | null, title: string, by: number, to: number | null, due: string | null = null, status = 'todo') =>
  run('INSERT INTO customer_tasks(customer_id, sales_project_id, title, created_by, assignee_id, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)', c, sp, title, by, to, due, status);
task(a, pa, 'xong', boss, worker, '2026-01-01', 'done');
task(a, pa, 'muộn', boss, worker, '2026-03-01');
task(a, pa, 'sớm', boss, worker, '2026-02-01');
task(a, null, 'chung A', boss, worker);
task(b, null, 'chung B', boss, boss);
task(b, null, 'chưa giao', boss, null);
task(old, null, 'khách lưu trữ', boss, boss);
task(a, pOld, 'dự án lưu trữ', boss, worker);

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = get('SELECT * FROM users WHERE id = ?', Number(req.headers['x-user']))!; next(); });
app.use('/api/customers', customerWorkRoutes, customerRoutes);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: String(err?.message) }));
const server = app.listen(0);
after(() => server.close());
const api = async (userId: number, url: string, method = 'GET', body?: object) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/customers${url}`,
    { method, headers: { 'x-user': String(userId), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const titles = async (u: number, scope = '') => (await api(u, `/tasks${scope && `?scope=${scope}`}`)).body.map((t: any) => t.title);

test('needs both Màn hình Công việc – Xem and Công việc – Xem', async () => {
  assert.equal((await api(noScreen, '/tasks')).status, 403);
  assert.equal((await api(noTask, '/tasks')).status, 403);
  assert.equal((await api(worker, '/tasks')).status, 200);
});

test('default list = tasks assigned to me, open first by due date; archived customers and projects are left out', async () => {
  // Không có Thông tin khách hàng – Xem: không thấy việc chung của khách hàng
  assert.deepEqual(await titles(worker), ['sớm', 'muộn', 'xong']);
  assert.deepEqual(await titles(boss), ['chung B']);
});

test('assigned = created by me for someone else; all = every task in my scope', async () => {
  assert.deepEqual(await titles(boss, 'assigned'), ['sớm', 'muộn', 'chung A', 'xong']);
  assert.deepEqual(await titles(boss, 'all'), ['sớm', 'muộn', 'chung A', 'chung B', 'chưa giao', 'xong']);
  assert.deepEqual(await titles(sale, 'all'), ['chung B', 'chưa giao'], 'only customers I own');
  assert.deepEqual(await titles(sale), []);
});

test('rows carry the customer name, province, project and people', async () => {
  const t = (await api(worker, '/tasks')).body[0];
  assert.deepEqual([t.customer_name, t.province_name, t.sales_project_name, t.assignee_name, t.created_by_name], ['Sở A', province, 'A-01', 'worker', 'boss']);
});

test('start date is saved on create, kept when only the status changes, and cannot be after the end date', async () => {
  const made = await api(boss, `/${b}/tasks`, 'POST', { title: 'mới', assignee_id: sale, start_date: '2026-05-01', due_date: '2026-05-10' });
  assert.equal(made.status, 201);
  assert.equal(made.body.start_date, '2026-05-01');
  const url = `/${b}/tasks/${made.body.id}`;
  assert.equal((await api(boss, url, 'PATCH', { status: 'doing' })).status, 200);
  const row = () => get('SELECT start_date, due_date, status FROM customer_tasks WHERE id = ?', made.body.id);
  assert.deepEqual({ ...row() }, { start_date: '2026-05-01', due_date: '2026-05-10', status: 'doing' });
  assert.equal((await api(boss, url, 'PATCH', { start_date: '2026-06-01' })).status, 400);
  assert.equal((await api(sale, url, 'PATCH', { status: 'done' })).status, 403, 'needs Công việc – Sửa');
});
