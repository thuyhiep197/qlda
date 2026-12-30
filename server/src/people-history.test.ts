import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-history-'));
const { default: express } = await import('express');
const { migrate, db, run, get, all, localDate } = await import('./db.ts');
const { seedRoles, HttpError } = await import('./permissions.ts');
const { historyOf, closeAllOf } = await import('./people-history.ts');
migrate();
seedRoles();
const today = localDate();

const role = (name: string, perms: string[]) => run('INSERT INTO roles(name, permissions) VALUES (?, ?)', name, JSON.stringify(perms)).id;
const pm = role('t-pm', ['project.create', 'project.view', 'project.view_all', 'project.edit', 'issue.view', 'issue.edit', 'assign.edit']);
const pmNoIssue = role('t-pm2', ['project.view', 'project.view_all', 'project.edit']);
const member = role('t-member', ['project.view', 'issue.view']);
const sales = role('t-sales', ['customer.view', 'customer.view_all', 'customer.edit', 'sales_project.view', 'sales_project.edit']);
const user = (name: string, roleId: number, positions = '') => run("INSERT INTO users(username, full_name, password_hash, default_role_id, positions) VALUES (?, ?, 'x', ?, ?)", name, name.toUpperCase(), roleId, positions).id;
const boss = user('boss', pm), boss2 = user('boss2', pmNoIssue), seller = user('seller', sales);
const ba1 = user('ba1', member, 'ba_pm'), ba2 = user('ba2', member, 'ba_pm'), dev1 = user('dev1', member, 'dev'), dev2 = user('dev2', member, 'dev');
const kd1 = user('kd1', member, 'kd'), kd2 = user('kd2', member, 'kd');

let actor = boss, admin = 0;
const app = express();
app.use(express.json());
app.use((req, _res, next) => { const u = get<any>('SELECT id, username, full_name FROM users WHERE id = ?', actor); (req as any).user = { ...u, is_admin: admin, email: null, must_change_password: 0 }; next(); });
app.use('/projects', (await import('./routes/projects.ts')).default);
app.use('/customers', (await import('./routes/sales-projects.ts')).default);
app.use('/customers', (await import('./routes/customers.ts')).default);
app.use('/h', (await import('./routes/people-history.ts')).default);
app.use((e: any, _req: any, res: any, _next: any) => { res.status(e instanceof HttpError ? e.status : 500).json({ error: e.message }); });
const server = app.listen(0);
await new Promise((ok) => server.once('listening', ok));
after(() => server.close());
const call = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any };
};

const created = await call('POST', '/projects', { key: 'HIS', name: 'Lịch sử', project_status: 'Khảo sát, phân tích', ba_ids: [ba1], dev_ids: [dev1] });
assert.equal(created.status, 201, JSON.stringify(created.body));
const pid = get<{ id: number }>("SELECT id FROM projects WHERE key = 'HIS'")!.id;
const st = (c: string) => get<{ id: number }>('SELECT id FROM statuses WHERE project_id = ? AND category = ?', pid, c)!.id;
let n = 0;
const issue = (cat: string, f: { assignee_id?: number; dev_id?: number; ba_id?: number; component_id?: number }) => {
  n++;
  return run("INSERT INTO issues(project_id, number, key, type, summary, status_id, reporter_id, assignee_id, dev_id, ba_id, component_id, rank, created_at, updated_at) VALUES (?,?,?,'task','Việc',?,?,?,?,?,?,?,?,?)",
    pid, n, `HIS-${n}`, st(cat), boss, f.assignee_id ?? null, f.dev_id ?? null, f.ba_id ?? null, f.component_id ?? null, n, today, today).id;
};
const comp = run("INSERT INTO components(project_id, name, lead_id, position) VALUES (?, 'M', ?, 0)", pid, ba1).id;
const openDev = issue('todo', { dev_id: dev1, assignee_id: dev1 }), doneDev = issue('done', { dev_id: dev1, assignee_id: dev1 }), openBa = issue('todo', { component_id: comp });
const row = (id: number) => get<any>('SELECT * FROM issues WHERE id = ?', id);

test('creating a project opens history; unchanged save adds nothing', async () => {
  assert.deepEqual(historyOf('project', pid).map((h) => [h.role, h.user_id, h.from_date, h.to_date, h.phase_from, h.updated_by]),
    [['ba', ba1, today, null, 'Khảo sát, phân tích', 'BOSS'], ['dev', dev1, today, null, 'Khảo sát, phân tích', 'BOSS']]);
  await call('PATCH', '/projects/HIS', { ba_ids: [ba1], people_note: 'x' });
  assert.equal(historyOf('project', pid).length, 2);
});

test('preview counts open issues only and respects issue permissions', async () => {
  const p = await call('POST', '/projects/HIS/handover-preview', { ba_ids: [ba2], dev_ids: [dev2] });
  assert.deepEqual(p.body.map((e: any) => [e.user_id, e.role, e.count, e.targets.map((t: any) => t.id)]), [[ba1, 'ba', 1, [ba2]], [dev1, 'dev', 1, [dev2]]]);
  actor = boss2;
  assert.deepEqual((await call('POST', '/projects/HIS/handover-preview', { ba_ids: [ba2], dev_ids: [dev2] })).body, []);
  actor = boss;
});

test('an invalid receiver rolls the whole save back', async () => {
  const r = await call('PATCH', '/projects/HIS', { dev_ids: [dev2], handover: [{ user_id: dev1, role: 'dev', to: ba1 }] });
  assert.equal(r.status, 400);
  assert.ok(get("SELECT 1 FROM project_people WHERE project_id = ? AND user_id = ? AND role = 'dev'", pid, dev1));
  assert.equal(historyOf('project', pid).length, 2);
});

test('changing people closes the old one, opens the new one, moves only chosen open issues', async () => {
  const r = await call('PATCH', '/projects/HIS', { project_status: 'Xây dựng', ba_ids: [ba2], dev_ids: [dev2], people_note: 'Bàn giao',
    handover: [{ user_id: dev1, role: 'dev', to: dev2 }, { user_id: ba1, role: 'ba', to: null }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const h = historyOf('project', pid).filter((x) => x.role === 'dev');
  assert.deepEqual(h.map((x) => [x.user_id, x.from_date, x.to_date, x.phase_from, x.phase_to, x.note]),
    [[dev2, today, null, 'Xây dựng', null, null], [dev1, today, today, 'Khảo sát, phân tích', 'Xây dựng', 'Bàn giao']]);
  assert.deepEqual([row(openDev).dev_id, row(openDev).assignee_id], [dev2, dev2]);
  assert.deepEqual([row(doneDev).dev_id, row(doneDev).assignee_id], [dev1, dev1]);
  assert.equal(row(openBa).ba_id, null);
  assert.deepEqual(all<any>('SELECT field, old_label, new_label FROM issue_history WHERE issue_id = ? ORDER BY id', openDev).map((x) => [x.field, x.old_label, x.new_label]),
    [['dev', 'DEV1', 'DEV2'], ['assignee', 'DEV1', 'DEV2']]);
  // Người cũ không còn là thành viên
  assert.equal(get('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?', pid, dev1), undefined);
  actor = dev1;
  assert.equal((await call('GET', `/h/project/${pid}`)).status, 403);
  actor = boss;
});

test('coming back: same day continues, another day is a new row', async () => {
  await call('PATCH', '/projects/HIS', { dev_ids: [dev1, dev2] });
  assert.equal(historyOf('project', pid).filter((x) => x.user_id === dev1).length, 1);
  await call('PATCH', '/projects/HIS', { dev_ids: [dev2] });
  run("UPDATE people_history SET from_date = '2026-01-01', to_date = '2026-02-01' WHERE user_id = ? AND scope = 'project'", dev1);
  await call('PATCH', '/projects/HIS', { dev_ids: [dev1, dev2] });
  assert.deepEqual(historyOf('project', pid).filter((x) => x.user_id === dev1).map((x) => x.to_date), [null, '2026-02-01']);
});

test('editing history: permissions, dates, admin-only delete', async () => {
  const url = `/h/project/${pid}`;
  const cur = historyOf('project', pid).find((x) => x.user_id === ba2 && !x.to_date)!;
  actor = ba2;
  assert.equal((await call('GET', url)).status, 200);
  assert.equal((await call('PATCH', `${url}/${cur.id}`, { from_date: '2026-01-01' })).status, 403);
  actor = boss;
  assert.equal((await call('PATCH', `${url}/${cur.id}`, { to_date: today })).status, 400);
  assert.equal((await call('PATCH', `${url}/${cur.id}`, { from_date: '2999-01-01' })).status, 400);
  assert.equal((await call('PATCH', `${url}/${cur.id}`, { from_date: '2026-01-05', note: 'n' })).status, 200);
  assert.equal(historyOf('project', pid).find((x) => x.id === cur.id)!.from_date, '2026-01-05');
  assert.equal((await call('POST', url, { role: 'dev', user_id: dev1, from_date: '2025-03-01', to_date: '2025-02-01' })).status, 400);
  assert.equal((await call('POST', url, { role: 'dev', user_id: dev1 })).status, 400);
  const add = await call('POST', url, { role: 'dev', user_id: dev1, from_date: '2025-01-01', to_date: '2025-02-01' });
  assert.equal(add.status, 201);
  assert.equal((await call('DELETE', `${url}/${add.body.id}`)).status, 403);
  admin = 1;
  assert.equal((await call('DELETE', `${url}/${cur.id}`)).status, 400);
  assert.equal((await call('DELETE', `${url}/${add.body.id}`)).status, 200);
  admin = 0;
});

test('customers and customer projects keep history too', async () => {
  actor = seller;
  const c = run("INSERT INTO customers(name, code) VALUES ('Sở Y', 'SY')").id;
  assert.equal((await call('PATCH', `/customers/${c}`, { kd_ids: [kd1] })).status, 200);
  assert.equal((await call('PATCH', `/customers/${c}`, { kd_ids: [kd2], people_note: 'đổi' })).status, 200);
  const h = await call('GET', `/h/customer/${c}`);
  assert.deepEqual(h.body.map((x: any) => [x.user_id, x.to_date, x.note]), [[kd2, null, null], [kd1, today, 'đổi']]);
  assert.equal((await call('POST', `/h/customer/${c}`, { role: 'dev', user_id: dev1, to_date: today })).status, 400);
  const sp = run("INSERT INTO sales_projects(customer_id, code, name) VALUES (?, 'SY-01', 'DA')", c).id;
  assert.equal((await call('PATCH', `/customers/${c}/projects/${sp}`, { ba_ids: [ba1] })).status, 200);
  assert.equal((await call('PATCH', `/customers/${c}/projects/${sp}`, { ba_ids: [ba2] })).status, 200);
  const s = await call('GET', `/h/sales_project/${sp}`);
  assert.deepEqual(s.body.map((x: any) => [x.user_id, x.to_date]), [[ba2, null], [ba1, today]]);
  assert.equal((await call('PATCH', `/h/sales_project/${sp}/${s.body[0].id}`, { from_date: '2026-01-01' })).status, 200);
  actor = dev1;
  assert.equal((await call('GET', `/h/customer/${c}`)).status, 403);
  assert.equal((await call('GET', `/h/sales_project/${sp}`)).status, 403);
  actor = boss;
});

test('phase stays blank when the project status cannot be determined', async () => {
  // Có việc đang làm nhưng không Epic nào gắn được giai đoạn: màn Thông tin hiện "—", lịch sử cũng để trống
  issue('inprogress', {});
  assert.equal((await call('PATCH', '/projects/HIS', { project_status: '', kd_ids: [kd1] })).status, 200);
  assert.equal(historyOf('project', pid).find((x) => x.role === 'kd')!.phase_from, null);
});

test('deleted accounts keep their name in history', () => {
  const x = user('gone', member, 'dev');
  run("INSERT INTO people_history(scope, ref_id, role, user_id, full_name, from_date) VALUES ('project', ?, 'dev', ?, 'GONE', '2026-01-01')", pid, x);
  closeAllOf(x, 'BOSS');
  run('DELETE FROM users WHERE id = ?', x);
  const h = historyOf('project', pid).find((r) => r.full_name === 'GONE')!;
  assert.deepEqual([h.user_id, h.to_date], [null, today]);
});

test('upgrade v41 keeps current people with a blank start date', () => {
  db.exec('DROP TABLE people_history; PRAGMA user_version = 40;');
  migrate();
  const rows = historyOf('project', pid);
  assert.equal(rows.length, get<{ c: number }>('SELECT COUNT(*) c FROM project_people WHERE project_id = ?', pid)!.c);
  assert.ok(rows.every((r) => r.from_date === null && r.to_date === null && r.full_name));
});
