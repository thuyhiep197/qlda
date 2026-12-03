import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Xoá hẳn tài khoản: chỉ tài khoản đã khóa, chưa từng đăng nhập, chưa có dữ liệu công việc; gỡ khỏi dự án rồi xoá
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-user-delete-'));
const { migrate, run, get } = await import('./db.ts');
const { seedRoles, HttpError } = await import('./permissions.ts');
migrate();
seedRoles();
const express = (await import('express')).default;
const adminRoutes = (await import('./routes/admin.ts')).default;

const role = (name: string, perms: string[]) => run('INSERT INTO roles(name, permissions) VALUES (?, ?)', name, JSON.stringify(perms)).id;
const user = (username: string, roleId: number | null, opts: { active?: number; login?: string | null; admin?: number } = {}) =>
  run("INSERT INTO users(username, full_name, password_hash, default_role_id, is_active, last_login_at, is_admin) VALUES (?, ?, 'x', ?, ?, ?, ?)",
    username, username, roleId, opts.active ?? 1, opts.login ?? null, opts.admin ?? 0).id;

const dev = role('Dev thử', ['plan.view']);
const deleter = user('deleter', role('Xoá tài khoản', ['user.view', 'user.edit', 'user.delete']));
const editor = user('editor', role('Sửa tài khoản', ['user.view', 'user.edit']));
const proj = run("INSERT INTO projects(key, name, type) VALUES ('PX', 'Dự án X', 'scrum')").id;
const todo = run("INSERT INTO statuses(project_id, name, category) VALUES (?, 'Cần làm', 'todo')", proj).id;

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = get<any>('SELECT * FROM users WHERE id = ?', Number(req.headers['x-user'])); next(); });
app.use('/api', adminRoutes);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: String(err?.message) }));
const server = app.listen(0);
after(() => server.close());
const del = async (by: number, id: number) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/users/${id}`, { method: 'DELETE', headers: { 'x-user': String(by) } });
  return { status: r.status, body: await r.json() as any };
};
const exists = (id: number) => !!get('SELECT 1 FROM users WHERE id = ?', id);

test('a locked, never-used duplicate account is deleted and removed from its projects', async () => {
  const dup = user('dup', dev, { active: 0 });
  run("INSERT INTO project_people(project_id, user_id, role) VALUES (?, ?, 'dev')", proj, dup);
  run('INSERT INTO project_members(project_id, user_id, role_id) VALUES (?, ?, ?)', proj, dup, dev);
  run("INSERT INTO user_permissions(user_id, permission, effect) VALUES (?, 'issue.view', 'allow')", dup);
  const r0 = await del(deleter, dup); assert.equal(r0.status, 200, JSON.stringify(r0.body));
  assert.equal(exists(dup), false);
  assert.equal(get('SELECT 1 FROM project_people WHERE user_id = ?', dup), undefined);
  assert.equal(get('SELECT 1 FROM project_members WHERE user_id = ?', dup), undefined);
  assert.ok(get("SELECT 1 FROM audit_log WHERE action = 'user_deleted' AND target = 'dup'"));
});

test('needs the delete permission', async () => {
  const dup = user('dup2', dev, { active: 0 });
  assert.equal((await del(editor, dup)).status, 403);
  assert.equal(exists(dup), true);
});

test('active, logged-in, admin and own accounts are not deleted', async () => {
  const active = user('active1', dev);
  const used = user('used1', dev, { active: 0, login: '2026-11-01T00:00:00.000Z' });
  const adm = user('admin', get<{ id: number }>('SELECT id FROM roles WHERE is_admin = 1')!.id, { active: 0, admin: 1 });
  assert.match((await del(deleter, active)).body.error, /Khóa tài khoản trước/);
  assert.match((await del(deleter, used)).body.error, /đã từng đăng nhập/);
  assert.equal((await del(deleter, adm)).status, 403);
  assert.equal((await del(deleter, deleter)).status, 400);
  for (const id of [active, used, adm, deleter]) assert.equal(exists(id), true);
});

test('an account with work data is kept and the reason is named', async () => {
  const worker = user('worker', dev, { active: 0 });
  run("INSERT INTO issues(project_id, key, number, type, summary, status_id, assignee_id) VALUES (?, 'PX-1', 1, 'task', 'Khảo sát', ?, ?)", proj, todo, worker);
  const r = await del(deleter, worker);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /issue/);
  assert.equal(exists(worker), true);
});
