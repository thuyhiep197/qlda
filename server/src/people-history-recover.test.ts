import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-recover-'));
const { migrate, db, run, all, get, DATA_DIR } = await import('./db.ts');
const { historyOf } = await import('./people-history.ts');
const { recoverPeopleHistory, backupTime, RECOVERED_BY } = await import('./people-history-recover.ts');
migrate();
const dir = path.join(DATA_DIR, 'backups');
fs.mkdirSync(dir, { recursive: true });
const user = (n: string) => run("INSERT INTO users(username, full_name, password_hash) VALUES (?, ?, 'x')", n, `Tên ${n}`).id;
const a = user('a'), b = user('b'), c = user('c'), d = user('d');
const T0 = '2026-10-01T00:00:00.000Z';
const pid = run("INSERT INTO projects(key, name, type, created_at) VALUES ('P', 'P', 'scrum', ?)", T0).id;
const cid = run("INSERT INTO customers(name, code, created_at) VALUES ('KH', 'KH', ?)", T0).id;
const sid = run("INSERT INTO sales_projects(customer_id, code, name, created_at) VALUES (?, 'KH-01', 'DA', ?)", cid, T0).id;
const set = (role: string, ids: number[]) => { run('DELETE FROM project_people WHERE project_id = ? AND role = ?', pid, role); ids.forEach((u) => run('INSERT INTO project_people VALUES (?,?,?)', pid, u, role)); };
const snap = (file: string, change?: (x: DatabaseSync) => void) => {
  const f = path.join(dir, file);
  db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  if (change) { const x = new DatabaseSync(f); change(x); x.close(); }
};
const utc = (v: number, day: string, hm = '03-00') => `truoc-nang-cap-v${v}-${day}T${hm}-00-000Z.db`;

// v15: họ tên gõ thẳng ở dự án, PM riêng; "Người Lạ" không có tài khoản
snap(utc(15, '2026-10-07'), (x) => { x.exec("ALTER TABLE projects ADD COLUMN pm TEXT; UPDATE projects SET pm = 'Tên a', ba = 'Người Lạ', dev = 'Tên c'; DROP TABLE project_people; DROP TABLE customer_owners; DROP TABLE sales_project_owners; DELETE FROM customers; DELETE FROM sales_projects; PRAGMA user_version = 15;"); });
// v25: danh mục nhân sự
snap(utc(25, '2026-10-20'), (x) => { x.exec(`UPDATE projects SET ba = 'Tên a,Người Lạ', dev = 'Tên c'; DROP TABLE project_people;
  INSERT INTO staff(id, full_name, positions, user_id) VALUES (9001, 'Tên d', 'kd', ${d});
  DROP TABLE customer_owners; CREATE TABLE customer_owners(customer_id, staff_id, role); INSERT INTO customer_owners VALUES (${cid}, 9001, 'kd'); DROP TABLE sales_project_owners; PRAGMA user_version = 25;`); });
// v26+: theo tài khoản
set('ba', [a]); set('dev', [c]); run("INSERT INTO customer_owners VALUES (?,?,'kd')", cid, d); run("INSERT INTO sales_project_owners(sales_project_id, user_id, role) VALUES (?,?,'ba')", sid, a);
snap(utc(30, '2026-10-22'));
// Trong cùng ngày 10/11: a → b
snap(utc(34, '2026-11-10', '02-00'));
set('ba', [b]);
snap(utc(35, '2026-11-10', '08-00'));
// Bản hằng ngày 20/12 → hiện tại: dev c → d; khách hàng đổi d → a, nhật ký chỉ có một lần sửa
snap('qlda-2026-12-20_0800.db');
fs.writeFileSync(path.join(dir, 'qlda-2026-12-21_0800.db'), 'hỏng');
fs.writeFileSync(path.join(dir, 'ghi-chu.txt'), 'x');
set('dev', [d]);
run('DELETE FROM customer_owners'); run("INSERT INTO customer_owners VALUES (?,?,'kd')", cid, a);
run("INSERT INTO audit_log(at, user_id, username, action, target) VALUES ('2026-12-22T05:00:00.000Z', ?, 'b', 'customer_updated', 'KH')", b);
db.exec('DROP TABLE people_history; PRAGMA user_version = 40;');
migrate(); // tự sao lưu v40 rồi tạo lịch sử với người đang phụ trách
const extra = fs.readdirSync(dir).filter((f) => f.startsWith('truoc-nang-cap-v40'));

const flat = (scope: 'project' | 'customer' | 'sales_project', id: number, role: string) => historyOf(scope, id).filter((h) => h.role === role).map((h) => [h.full_name, h.from_date, h.to_date]);

test('reads the time from backup names', () => {
  assert.equal(backupTime('truoc-nang-cap-v40-2026-12-28T09-02-08-123Z.db'), Date.parse('2026-12-28T09:02:08.123Z'));
  assert.equal(backupTime('qlda-2026-12-28_0902.db'), new Date('2026-12-28T09:02:00').getTime());
  assert.equal(backupTime('ghi-chu.txt'), null);
});

test('rebuilds history from every backup format, once', () => {
  assert.equal(extra.length, 1);
  const r = recoverPeopleHistory()!;
  assert.deepEqual([r.snapshots, r.unreadable], [7, ['qlda-2026-12-21_0800.db']]);
  assert.deepEqual(flat('project', pid, 'ba'), [['Tên b', '2026-11-10', null], ['Tên a', null, '2026-11-10'], ['Người Lạ', null, '2026-10-22']]);
  const h = historyOf('project', pid);
  assert.match(h.find((x) => x.full_name === 'Người Lạ')!.note!, /chuyển sang chọn người theo tài khoản/);
  const devOld = h.find((x) => x.role === 'dev' && x.to_date)!;
  assert.equal(devOld.user_id, c);
  assert.match(devOld.note!, /Kết thúc trong khoảng từ 20\/12\/2026 đến /);
  assert.equal(devOld.updated_by, RECOVERED_BY);
  const newDev = h.find((x) => x.role === 'dev' && !x.to_date)!;
  assert.deepEqual([newDev.user_id, newDev.from_date], [d, devOld.to_date]);
});

test('the security log pins down the exact day and person', () => {
  assert.deepEqual(flat('customer', cid, 'kd').map(([n, , to]) => [n, to]), [['Tên a', null], ['Tên d', '2026-12-22']]);
  assert.equal(historyOf('customer', cid)[0].from_date, '2026-12-22');
  assert.equal(historyOf('customer', cid)[1].updated_by, 'Tên b');
});

test('open rows match current people; a second start changes nothing', () => {
  assert.deepEqual(all('SELECT user_id, role FROM people_history WHERE scope = ? AND to_date IS NULL ORDER BY role', 'project'), all('SELECT user_id, role FROM project_people ORDER BY role'));
  const n = get<{ c: number }>('SELECT COUNT(*) c FROM people_history')!.c;
  assert.equal(recoverPeopleHistory(), null);
  assert.equal(get<{ c: number }>('SELECT COUNT(*) c FROM people_history')!.c, n);
  assert.equal(get<{ c: number }>("SELECT COUNT(*) c FROM audit_log WHERE action = 'people_history_recovered'")!.c, 1);
});
