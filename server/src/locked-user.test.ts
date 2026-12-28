import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Tài khoản đã khóa (đã nghỉ): không chọn mới được, ẩn trên sơ đồ, vẫn thuộc phòng ban và quản lý vẫn xem được dữ liệu
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-locked-'));
const { migrate, run, get } = await import('./db.ts');
const { seedRoles, HttpError } = await import('./permissions.ts');
migrate();
seedRoles();
const express = (await import('express')).default;

const role = (name: string, perms: string[]) => run('INSERT INTO roles(name, permissions) VALUES (?, ?)', name, JSON.stringify(perms)).id;
const dep = get<{ id: number }>("SELECT id FROM departments WHERE code = 'P.KD.SALE'")!.id;
const user = (name: string, perms: string[], active = 1) =>
  run("INSERT INTO users(username, full_name, password_hash, default_role_id, department_id, positions, is_active) VALUES (?, ?, 'x', ?, ?, 'kd', ?)", name, name, role(`r-${name}`, perms), dep, active).id;
const boss = user('boss', ['department.view', 'department.edit', 'department.delete', 'staff.view', 'staff.create', 'staff.edit', 'customer.view', 'customer.edit', 'sales_project.view',
  'journey.view', 'journey.edit', 'ctalk.view', 'ctalk.create', 'task_screen.view', 'task_screen.create', 'task_screen.edit', 'project.view', 'issue.view', 'issue.create', 'issue.edit', 'assign.edit']);
const gone = user('gone', ['customer.view'], 0);
const gone2 = user('gone2', ['customer.view'], 0);
const active = user('active', ['customer.view']);
for (const m of [boss, gone]) run('INSERT INTO department_managers(department_id, user_id) VALUES (?, ?)', dep, m);

const cust = run("INSERT INTO customers(name) VALUES ('Sở A')").id;
const sp = run("INSERT INTO sales_projects(customer_id, code, name) VALUES (?, 'A-01', 'A-01')", cust).id;
for (const u of [gone, active]) run("INSERT INTO customer_owners(customer_id, user_id, role) VALUES (?, ?, 'kd')", cust, u);
const task = run("INSERT INTO customer_tasks(customer_id, title, created_by, assignee_id) VALUES (?, 'việc dở', ?, ?)", cust, gone, gone).id;
const step = run("INSERT INTO journey_steps(customer_id, sales_project_id, position, depth, title, assignee_id) VALUES (?, ?, 10, 1, 'Khảo sát', ?)", cust, sp, gone).id;
run('INSERT INTO journey_step_supporters(step_id, user_id) VALUES (?, ?)', step, gone);
const call = run("INSERT INTO customer_calls(customer_id, sales_project_id, call_date, assignee_id, created_by) VALUES (?, ?, '2026-12-28', ?, ?)", cust, sp, gone, gone).id;

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = get('SELECT * FROM users WHERE id = ?', Number(req.headers['x-user']))!; next(); });
app.use('/api/customers', (await import('./routes/customers.ts')).default);
app.use('/api/customers', (await import('./routes/customer-work.ts')).default);
app.use('/api/tasks', (await import('./routes/tasks.ts')).default);
app.use('/api/departments', (await import('./routes/departments.ts')).default);
app.use('/api/staff', (await import('./routes/staff.ts')).default);
app.use('/api', (await import('./routes/admin.ts')).default);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: String(err?.message) }));
const server = app.listen(0);
after(() => server.close());
const api = async (url: string, method = 'GET', body?: object) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api${url}`,
    { method, headers: { 'x-user': String(boss), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const ids = (rows: any[]) => rows.map((x) => x.id);

test('hidden on the org chart and in pickers, still in the department', async () => {
  const d = (await api('/departments')).body.find((x: any) => x.id === dep);
  assert.deepEqual(ids(d.staff).sort(), [boss, active].sort());
  assert.deepEqual(d.managers, [{ id: boss, full_name: 'boss', locked: 0 }, { id: gone, full_name: 'gone', locked: 1 }], 'a locked manager is marked');
  assert.deepEqual(ids((await api('/staff')).body).sort(), [boss, active].sort());
  assert.ok(!ids((await api('/users/basic')).body).includes(gone));
  assert.deepEqual((await api('/users/locked')).body, [{ id: gone, full_name: 'gone', positions: ['kd'] }, { id: gone2, full_name: 'gone2', positions: ['kd'] }]);
  assert.deepEqual({ ...get<any>('SELECT department_id FROM users WHERE id = ?', gone) }, { department_id: dep });
});

test('the direct manager still sees the customers and tasks of a locked report', async () => {
  assert.deepEqual((await api('/customers')).body.map((c: any) => c.name), ['Sở A']);
  assert.deepEqual((await api('/tasks?scope=team')).body.map((t: any) => t.title), ['việc dở']);
  assert.ok(!(await api(`/tasks/members?task=${task}`)).body.includes(gone));
});

test('work held by a locked person can still be updated and handed over, but not newly given to a locked person', async () => {
  assert.equal((await api(`/tasks/${task}`, 'PATCH', { status: 'doing' })).status, 200);
  assert.equal((await api(`/tasks/${task}`, 'PATCH', { assignee_id: active })).status, 200);
  assert.equal((await api(`/tasks/${task}`, 'PATCH', { assignee_id: gone })).status, 400);
  const url = `/customers/${cust}/journey/${step}`;
  assert.equal((await api(url, 'PATCH', { assignee_id: gone, supporter_ids: [gone, active] })).status, 200);
  assert.equal((await api(url, 'PATCH', { supporter_ids: [gone2] })).status, 400);
  assert.equal((await api(`/customers/${cust}/calls/${call}`, 'PATCH', { note: 'x' })).status, 200);
  const done = await api(`/customers/${cust}/calls/${call}/confirm`, 'POST', { status: 'done', result: 'ok', next: { call_date: '2026-12-30' } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(get<any>('SELECT assignee_id FROM customer_calls WHERE id = ?', done.body.next_id).assignee_id, boss, 'next call goes to the person confirming');
});

test('a locked manager is kept when saving, never newly chosen; a department with locked staff is not deleted', async () => {
  const managers = () => get<{ s: string }>('SELECT group_concat(user_id) s FROM (SELECT user_id FROM department_managers WHERE department_id = ? ORDER BY user_id)', dep)!.s;
  assert.equal((await api(`/departments/${dep}`, 'PATCH', { name: 'Sale' })).status, 200);
  assert.equal(managers(), `${boss},${gone}`, 'not sent = kept');
  assert.equal((await api(`/departments/${dep}`, 'PATCH', { manager_ids: [boss, gone, active] })).status, 200);
  assert.equal(managers(), `${boss},${gone},${active}`);
  assert.ok(get("SELECT 1 FROM audit_log WHERE action = 'department_updated' AND detail LIKE '%boss, gone → boss, gone, active%'"));
  assert.equal((await api(`/departments/${dep}`, 'PATCH', { manager_ids: [boss, gone2] })).status, 400);
  // Chuyển phòng thì thôi quản lý phòng cũ
  const am = get<{ id: number }>("SELECT id FROM departments WHERE code = 'P.KD.AM'")!.id;
  assert.equal((await api(`/staff/${active}`, 'PATCH', { positions: ['am'], department_id: am })).status, 200);
  assert.equal(managers(), `${boss},${gone}`);
  assert.equal((await api(`/staff/${active}`, 'PATCH', { positions: ['kd'], department_id: dep })).status, 200);
  const d = run("INSERT INTO departments(code, name) VALUES ('P.X', 'Phòng X')").id;
  run('UPDATE users SET department_id = ? WHERE id = ?', d, gone2);
  const del = await api(`/departments/${d}`, 'DELETE');
  assert.equal(del.status, 400);
  assert.match(del.body.error, /đã khóa.*gone2/);
});

test('a manager without a department joins the one they manage; one placed elsewhere stays there', async () => {
  const dev = get<{ id: number }>("SELECT id FROM departments WHERE code = 'P.DA.DEV'")!.id, room = get<{ id: number }>("SELECT id FROM departments WHERE code = 'P.DA'")!.id;
  const lead = user('lead', ['customer.view']);
  const state = () => ({ ...get<any>('SELECT department_id d, positions p FROM users WHERE id = ?', lead) });
  const unplace = () => run("UPDATE users SET department_id = NULL, positions = '' WHERE id = ?", lead);
  unplace();
  assert.equal((await api(`/departments/${dev}`, 'PATCH', { manager_ids: [lead, active] })).status, 200);
  assert.deepEqual(state(), { d: dev, p: 'dev' });
  assert.equal(get<any>('SELECT department_id d FROM users WHERE id = ?', active).d, dep);
  assert.equal((await api(`/departments/${room}`, 'PATCH', { manager_ids: [lead] })).status, 200);
  assert.deepEqual(state(), { d: dev, p: 'dev' });
  // Nâng cấp: quản lý đã chọn từ trước mà chưa có phòng
  unplace();
  run('PRAGMA user_version = 39');
  migrate();
  assert.deepEqual(state(), { d: room, p: 'dev' }, 'top department first, position from the group');
  assert.equal(get<any>('SELECT department_id d FROM users WHERE id = ?', active).d, dep);
});

test('production issues: a locked member is refused as a new assignee, others are fine', async () => {
  const { createIssue } = await import('./issues.ts');
  const { userPermissions } = await import('./permissions.ts');
  const p = run("INSERT INTO projects(key, name, type) VALUES ('PX', 'PX', 'kanban')").id;
  run("INSERT INTO statuses(project_id, name, category, position) VALUES (?, 'Cần làm', 'todo', 0)", p);
  for (const u of [gone, active]) run('INSERT INTO project_members(project_id, user_id, role_id) VALUES (?, ?, (SELECT default_role_id FROM users WHERE id = ?))', p, u, u);
  const me = get('SELECT * FROM users WHERE id = ?', boss) as any;
  const make = (assignee_id: number) => createIssue(me, p, userPermissions(me), { type: 'task', summary: 'x', assignee_id } as any);
  assert.throws(() => make(gone), /không thuộc dự án/);
  assert.ok(make(active));
});

test('unlocking brings the person back', async () => {
  run('UPDATE users SET is_active = 1 WHERE id = ?', gone);
  assert.ok(ids((await api('/users/basic')).body).includes(gone));
  assert.ok(ids((await api('/staff')).body).includes(gone));
});
