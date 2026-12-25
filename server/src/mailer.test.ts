import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Email báo được giao việc: đi cùng thông báo "được giao", gộp theo người, chỉ người dùng nội bộ có email
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-mail-'));
process.env.DOMAIN = 'qlda.example.com';
delete process.env.APP_URL;
const { migrate, run, get, tx } = await import('./db.ts');
const { seedRoles } = await import('./permissions.ts');
migrate();
seedRoles();
const { flushMail, isEmail, mailConfig, setMailSender } = await import('./mailer.ts');
const { notifyCustomer, notifyTask } = await import('./notify.ts');

const role = run('INSERT INTO roles(name, permissions) VALUES (?, ?)', 'mail', JSON.stringify(['task_screen.view'])).id;
const user = (name: string, email: string | null, prefs = '{}') =>
  run("INSERT INTO users(username, full_name, email, password_hash, default_role_id, preferences) VALUES (?, ?, ?, 'x', ?, ?)", name, name, email, role, prefs).id;
const boss = user('Sếp <b>', 'boss@example.com');
const an = user('An', ' an@example.com ');
const noMail = user('Không email', null);
const off = user('Tắt', 'off@example.com', JSON.stringify({ notify: { assigned: false } }));
const c = run("INSERT INTO customers(name) VALUES ('Sở A')").id;
const task = (title: string, to: number) => ({ id: run('INSERT INTO customer_tasks(customer_id, title, created_by, assignee_id) VALUES (?, ?, ?, ?)', c, title, boss, to).id, customer_id: c, sales_project_id: null });

let sent: any[] = [];
const on = () => { sent = []; setMailSender(async (m) => { sent.push(m); }); };

test('one mail with a link to the task; several assignments in a row are gathered', async () => {
  on();
  const t = task('Gửi báo giá', an);
  notifyTask(an, boss, t, 'Sở A: Gửi báo giá');
  assert.equal(sent.length, 0, 'not sent within the request');
  await flushMail(an);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].to, sent[0].subject], ['an@example.com', '[QLDA] Bạn được giao: Sở A: Gửi báo giá']);
  assert.ok(sent[0].text.includes(`https://qlda.example.com/tasks/${t.id}`));
  assert.ok(sent[0].html.includes('Sếp &#60;b&#62;') && !sent[0].html.includes('Sếp <b>'), 'names are escaped');
  notifyTask(an, boss, task('Một', an), 'Sở A: Một');
  notifyTask(an, boss, task('Hai', an), 'Sở A:\r\nBcc: x@example.com Hai');
  await flushMail(an);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].subject, '[QLDA] Bạn được giao 2 việc');
  await flushMail(an);
  assert.equal(sent.length, 2, 'nothing left');
});

test('no mail: own action, no address, switched off, other notification kinds, locked account, rolled back', async () => {
  on();
  notifyTask(boss, boss, task('tự giao', boss), 'x');
  notifyTask(noMail, boss, task('a', noMail), 'x');
  notifyTask(off, boss, task('b', off), 'x');
  const t = task('c', an);
  notifyCustomer([an], boss, c, 'mention', `task:${t.id}`, 'nhắc @An');
  assert.throws(() => tx(() => { notifyTask(an, boss, t, 'hủy'); throw new Error('rollback'); }));
  for (const u of [boss, noMail, off, an]) await flushMail(u);
  assert.equal(sent.length, 0);
  notifyTask(an, boss, t, 'khóa');
  run('UPDATE users SET is_active = 0 WHERE id = ?', an);
  await flushMail(an);
  run('UPDATE users SET is_active = 1 WHERE id = ?', an);
  assert.equal(sent.length, 0);
});

test('a failing mail server or no configuration never breaks assigning', async () => {
  setMailSender(async () => { throw Object.assign(new Error('535'), { responseCode: 535 }); });
  const before = get<{ n: number }>('SELECT COUNT(*) n FROM notifications')!.n;
  notifyTask(an, boss, task('d', an), 'x');
  await flushMail(an);
  setMailSender(null);
  notifyTask(an, boss, task('e', an), 'x');
  assert.equal(get<{ n: number }>('SELECT COUNT(*) n FROM notifications')!.n, before + 2);
});

test('configuration: off without account or password; Google by default; app password without spaces', () => {
  assert.equal(mailConfig({}), null);
  assert.equal(mailConfig({ SMTP_USER: 'info@example.com' }), null);
  const g = mailConfig({ SMTP_USER: 'info@example.com', SMTP_PASS: 'abcd efgh ijkl mnop' })!;
  assert.deepEqual([g.host, g.port, g.secure, g.auth.pass, g.from], ['smtp.gmail.com', 465, true, 'abcdefghijklmnop', '"QLDA" <info@example.com>']);
  const o = mailConfig({ SMTP_USER: 'u', SMTP_PASS: 'a b', SMTP_HOST: 'mail.example.com', SMTP_PORT: '587' })!;
  assert.deepEqual([o.secure, o.requireTLS, o.auth.pass], [false, true, 'a b']);
  assert.ok(isEmail('a.b@dth.com.vn') && !isEmail('a@b') && !isEmail('a@x.vn, b@y.vn') && !isEmail('A <a@x.vn>'));
});
