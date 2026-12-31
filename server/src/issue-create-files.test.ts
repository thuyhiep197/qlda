import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Dán ảnh, tệp ngay trong form Tạo issue: gửi kèm lúc tạo, lưu cùng issue
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-cfiles-'));
const { migrate, run, get, all, UPLOAD_DIR } = await import('./db.ts');
const { seedRoles, HttpError } = await import('./permissions.ts');
migrate();
seedRoles();
const express = (await import('express')).default;
const issueRoutes = (await import('./routes/issues.ts')).default;

const user = (name: string, perms: string[]) => {
  const role = run('INSERT INTO roles(name, permissions) VALUES (?, ?)', name, JSON.stringify(perms)).id;
  return run("INSERT INTO users(username, full_name, password_hash, default_role_id) VALUES (?, ?, 'x', ?)", name, name, role).id;
};
const pid = run("INSERT INTO projects(key, name, type) VALUES ('PF', 'Dự án F', 'scrum')").id;
run("INSERT INTO statuses(project_id, name, category, position) VALUES (?, 'Cần làm', 'todo', 0)", pid);
const full = user('full', ['issue.view', 'issue.create', 'attachment.view', 'attachment.create']);
const noFile = user('nofile', ['issue.view', 'issue.create']);
for (const u of [full, noFile]) run('INSERT INTO project_members(project_id, user_id, role_id) VALUES (?, ?, (SELECT default_role_id FROM users WHERE id = ?))', pid, u, u);

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = get('SELECT * FROM users WHERE id = ?', Number(req.headers['x-user']))!; next(); });
app.use('/api/issues', issueRoutes);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: String(err?.message) }));
const server = app.listen(0);
after(() => server.close());
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/issues`;
const PNG = new Uint8Array([137, 80, 78, 71]);
const create = async (u: number, data: unknown, files: File[]) => {
  const fd = new FormData();
  fd.append('data', typeof data === 'string' ? data : JSON.stringify(data));
  files.forEach((f) => fd.append('files', f));
  const r = await fetch(base(), { method: 'POST', headers: { 'x-user': String(u) }, body: fd });
  return { status: r.status, body: await r.json() as any };
};
const image = () => new File([PNG], 'ảnh.png', { type: 'image/png' });
const counts = () => [get('SELECT COUNT(*) n FROM issues')!.n, get('SELECT COUNT(*) n FROM attachments')!.n];
const settle = () => new Promise((r) => setTimeout(r, 150)); // xóa tệp chạy nền

test('pasted image and file are saved with the new issue and shown in its description', async () => {
  const r = await create(full, { project_key: 'PF', type: 'task', summary: 'Có ảnh', description: 'Xem:\n![ảnh.png](pending:0)\n[t.txt](pending:1)' },
    [image(), new File(['hi'], 't.txt', { type: 'text/plain' })]);
  assert.equal(r.status, 201);
  const rows = all('SELECT * FROM attachments ORDER BY id');
  assert.deepEqual(rows.map((a) => [a.filename, a.inline, a.issue_id]), [['ảnh.png', 1, r.body.id], ['t.txt', 1, r.body.id]]);
  const expected = `Xem:\n![ảnh.png](/api/issues/attachments/${rows[0].id}?inline=1)\n[t.txt](/api/issues/attachments/${rows[1].id})`;
  assert.equal(r.body.description, expected);
  assert.equal(get('SELECT description FROM issues WHERE id = ?', r.body.id)!.description, expected);
  const img = await fetch(`${base()}/attachments/${rows[0].id}?inline=1`, { headers: { 'x-user': String(full) } });
  assert.equal(img.status, 200);
  assert.deepEqual(new Uint8Array(await img.arrayBuffer()), PNG);
});

test('without the attachment permission nothing is created and no file is left on disk', async () => {
  const before = counts(), disk = fs.readdirSync(UPLOAD_DIR).length;
  assert.equal((await create(noFile, { project_key: 'PF', type: 'task', summary: 'X', description: '![a](pending:0)' }, [image()])).status, 403);
  await settle();
  assert.deepEqual(counts(), before);
  assert.equal(fs.readdirSync(UPLOAD_DIR).length, disk);
});

test('a refused issue (no title, broken data) keeps no file either', async () => {
  const before = counts(), disk = fs.readdirSync(UPLOAD_DIR).length;
  assert.equal((await create(full, { project_key: 'PF', type: 'task', summary: '' }, [image()])).status, 400);
  assert.equal((await create(full, '{hỏng', [image()])).status, 400);
  await settle();
  assert.deepEqual(counts(), before);
  assert.equal(fs.readdirSync(UPLOAD_DIR).length, disk);
});

test('creating without files still works as plain JSON, even without the attachment permission', async () => {
  const r = await fetch(base(), { method: 'POST', headers: { 'x-user': String(noFile), 'content-type': 'application/json' }, body: JSON.stringify({ project_key: 'PF', type: 'task', summary: 'Thường', description: 'abc' }) });
  assert.equal(r.status, 201);
  assert.equal((await r.json() as any).description, 'abc');
});
