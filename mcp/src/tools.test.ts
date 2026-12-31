/**
 * Chạy server QLDA thật với CSDL tạm, gọi MỌI tool qua giao thức MCP, rồi đối chiếu với toàn bộ route của server:
 * route mới mà chưa có tool (và không nằm trong SKIPPED) thì test báo lỗi. Cần cài thư viện ở thư mục gốc QLDA (npm ci) trước.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { QldaClient } from './client.ts';
import { findStatus, registerTools } from './tools.ts';

const SERVER = path.resolve(import.meta.dirname, '../../server');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qlda-mcp-'));
let child: ChildProcess, base = '', mcp: Client;
const requests: string[] = [];
const called = new Set<string>();

const connect = async (api: QldaClient, readOnly = false) => {
  const server = new McpServer({ name: 'qlda', version: 'test' });
  registerTools(server, api, { readOnly });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
};
const raw = async (name: string, args: Record<string, unknown> = {}) => {
  called.add(name);
  const r = await mcp.callTool({ name, arguments: args }) as any;
  return { error: !!r.isError, text: r.content[0].text as string };
};
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await raw(name, args);
  assert.equal(r.error, false, `${name}: ${r.text}`);
  return JSON.parse(r.text);
};
const refuse = async (name: string, args: Record<string, unknown>, message: RegExp) => {
  const r = await raw(name, args);
  assert.equal(r.error, true, `${name} phải bị từ chối`);
  assert.match(r.text, message);
};

before(async () => {
  const port = await new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
  base = `http://127.0.0.1:${port}`;
  let log = '';
  child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: SERVER, env: { ...process.env, DATA_DIR: path.join(tmp, 'data'), PORT: String(port), JWT_SECRET: 'test', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Admin@123', SMTP_USER: '', SMTP_PASS: '' },
  });
  child.stdout!.on('data', (d) => { log += d; }); child.stderr!.on('data', (d) => { log += d; });
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok).catch(() => false)) break;
    if (i > 150 || child.exitCode !== null) throw new Error(`Server không chạy:\n${log}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  // Tài khoản admin mới bắt buộc đổi mật khẩu trước khi dùng
  const first = new QldaClient(base, 'admin', 'Admin@123');
  await first.post('/auth/change-password', { current_password: 'Admin@123', new_password: 'Mcp-test-2026' });
  const real = globalThis.fetch;
  globalThis.fetch = ((url: any, init: any) => { requests.push(`${init?.method ?? 'GET'} ${new URL(String(url)).pathname}`); return real(url, init); }) as typeof fetch;
  mcp = await connect(new QldaClient(base, 'admin', 'Mcp-test-2026'));
});
after(async () => {
  if (child && child.exitCode === null) { const done = new Promise((r) => child.once('exit', r)); child.kill(); await done; }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const people: Record<string, number> = {};
const file = (name: string) => { const p = path.join(tmp, name); fs.writeFileSync(p, 'nội dung'); return p; };
let customer = 0, salesProject = 0, status: Record<string, number> = {};

test('accounts, roles, catalogs', async () => {
  assert.equal((await call('qlda_whoami')).username, 'admin');
  const { roles, catalog } = await call('qlda_list_roles', { include_catalog: true });
  assert.ok(roles.length && catalog.groups.length);
  const role = (await call('qlda_save_role', { name: 'Nhóm thử', permissions: ['issue.view'] })).id;
  await call('qlda_save_role', { role_id: role, description: 'Mô tả' });
  const spare = (await call('qlda_save_role', { name: 'Nhóm bỏ', permissions: [] })).id;
  await call('qlda_delete_role', { role_id: spare });

  const dep = (await call('qlda_save_catalog_item', { catalog: 'departments', data: { code: 'THU', name: 'Phòng thử' } })).id;
  await call('qlda_save_catalog_item', { catalog: 'departments', item: dep, data: { name: 'Phòng thử 2' } });
  for (const [name, position] of [['sale', 'kd'], ['am', 'am'], ['ba', 'ba_pm'], ['dev', 'dev'], ['dev2', 'dev']]) {
    const u = await call('qlda_save_account', { username: `u.${name}`, full_name: `Người ${name}`, default_role_id: role, department_id: dep, positions: [position] });
    assert.equal(u.password, undefined, 'không trả mật khẩu tạm vào hội thoại');
    people[name] = u.id;
  }
  assert.equal((await call('qlda_reset_account_password', { user_id: people.dev2 })).password, undefined);
  assert.equal((await call('qlda_list_users')).length, 5);
  assert.equal((await call('qlda_list_accounts')).length, 6);
  const perms = await call('qlda_set_user_permissions', { user_id: people.dev2, permissions: ['issue.create'] });
  assert.ok(perms.effective.includes('issue.create'));
  assert.deepEqual((await call('qlda_get_user_permissions', { user_id: people.dev2 })).overrides, { 'issue.create': 'allow' });

  // Tài khoản tạo nhầm: khóa rồi xóa
  const extra = (await call('qlda_save_account', { username: 'u.nham', full_name: 'Tạo nhầm', default_role_id: role, department_id: dep, positions: ['dev'] })).id;
  await call('qlda_delete_catalog_item', { catalog: 'staff', item: extra });
  await call('qlda_save_catalog_item', { catalog: 'staff', data: { user_id: extra, department_id: dep, positions: ['dev'] } });
  await call('qlda_save_catalog_item', { catalog: 'staff', item: extra, data: { note: 'x' } });
  await call('qlda_save_account', { user_id: extra, is_active: false });
  assert.equal((await call('qlda_list_accounts', { locked_only: true })).length, 1);
  await call('qlda_delete_account', { user_id: extra });

  // Sửa một trường hồ sơ không làm mất trường khác
  await call('qlda_update_my_profile', { phone: '0912345678', job_title: 'QTHT' });
  await call('qlda_update_my_profile', { email: 'a@b.vn', notify: { comment: false } });
  const me = await call('qlda_whoami');
  assert.deepEqual([me.phone, me.job_title, me.email, me.preferences.notify.comment], ['0912345678', 'QTHT', 'a@b.vn', false]);

  for (const [name, data, change] of [['provinces', { code: '99', name: 'Tỉnh thử' }, { name: 'Tỉnh thử 2' }], ['wards', { code: '99999', name: 'Xã thử', province_code: '99' }, { name: 'Xã thử 2' }]] as const) {
    await call('qlda_save_catalog_item', { catalog: name, data });
    await call('qlda_save_catalog_item', { catalog: name, item: data.code, data: change });
  }
  assert.equal((await call('qlda_list_catalog', { catalog: 'wards', province_code: '99' }))[0].name, 'Xã thử 2');
  await call('qlda_delete_catalog_item', { catalog: 'wards', item: '99999' });
  await call('qlda_delete_catalog_item', { catalog: 'provinces', item: '99' });
  const type = (await call('qlda_save_catalog_item', { catalog: 'product-types', data: { name: 'Loại thử' } })).id;
  await call('qlda_save_catalog_item', { catalog: 'product-types', item: type, data: { name: 'Loại thử 2' } });
  const product = (await call('qlda_save_catalog_item', { catalog: 'products', data: { name: 'SP thử', type_id: type } })).id;
  await call('qlda_save_catalog_item', { catalog: 'products', item: product, data: { description: 'mô tả' } });
  await call('qlda_delete_catalog_item', { catalog: 'products', item: product });
  await call('qlda_delete_catalog_item', { catalog: 'product-types', item: type });
  const cs = (await call('qlda_save_catalog_item', { catalog: 'customer-statuses', data: { name: 'Tình trạng thử' } })).id;
  await call('qlda_save_catalog_item', { catalog: 'customer-statuses', item: cs, data: { is_active: false } });
  await call('qlda_order_customer_statuses', { ids: (await call('qlda_list_catalog', { catalog: 'customer-statuses' })).map((s: any) => s.id).reverse() });
  for (const c of ['departments', 'staff', 'products', 'product-types', 'provinces']) assert.ok(Array.isArray(await call('qlda_list_catalog', { catalog: c })));
  const dep2 = (await call('qlda_save_catalog_item', { catalog: 'departments', data: { code: 'BO', name: 'Phòng bỏ' } })).id;
  await call('qlda_delete_catalog_item', { catalog: 'departments', item: dep2 });
  assert.ok((await call('qlda_audit_log', { limit: 5 })).length === 5);

  await call('qlda_save_help_article', { article_id: 'bai-thu', title: 'Bài thử', body: 'Nội dung', section: 'general', is_custom: true });
  assert.equal((await call('qlda_list_help_articles')).length, 1);
  await call('qlda_delete_help_article', { article_id: 'bai-thu' });
});

test('customer, sales project, journey, calls, files, tasks', async () => {
  customer = (await call('qlda_save_customer', { data: { name: 'Sở Thử nghiệm', kd_ids: [people.sale], am_ids: [people.am] } })).id;
  await call('qlda_save_customer', { customer_id: customer, data: { source: 'Hội thảo' } });
  assert.equal((await call('qlda_list_customers')).length, 1);
  assert.equal((await call('qlda_list_customer_names')).length, 1);
  salesProject = (await call('qlda_save_sales_project', { customer_id: customer, name: 'Dự án A', kd_ids: [people.sale], dev_ids: [people.dev] })).id;
  await call('qlda_save_sales_project', { customer_id: customer, sales_project_id: salesProject, note: 'ghi chú' });
  assert.equal((await call('qlda_list_customer_names', { customer_id: customer }))[0].name, 'Dự án A');
  await call('qlda_archive_sales_project', { customer_id: customer, sales_project_id: salesProject });
  await call('qlda_archive_sales_project', { customer_id: customer, sales_project_id: salesProject, archived: false });

  const at = { customer_id: customer, sales_project_id: salesProject };
  assert.ok((await call('qlda_get_journey_template')).rows.length > 10);
  assert.ok((await call('qlda_apply_journey', at)).count > 10);
  await call('qlda_delete_journey', at);
  await call('qlda_apply_journey', { ...at, rows: [{ depth: 0, title: 'Phần I' }, { depth: 1, title: 'Gặp khách hàng' }] });
  const step = (await call('qlda_get_journey', at)).steps[1].id;
  await call('qlda_update_journey_step', { customer_id: customer, step_id: step, status: 'doing', assignee_id: people.sale, supporter_ids: [people.dev], due_date: '2027-01-31', ping_days: 3 });
  const child = (await call('qlda_add_journey_step', { customer_id: customer, parent_step_id: step, title: 'Việc con' })).id;
  await call('qlda_delete_journey_step', { customer_id: customer, step_id: child });
  const s = await call('qlda_get_journey_step', { customer_id: customer, step_id: step });
  assert.deepEqual([s.status, s.assignee_id, s.supporters.length], ['doing', people.sale, 1]);

  const k = (await call('qlda_save_customer_call', { ...at, call_date: '2027-01-05', assignee_id: people.sale })).id;
  await call('qlda_save_customer_call', { customer_id: customer, call_id: k, call_date: '2027-01-06' });
  const { next_id } = await call('qlda_confirm_customer_call', { customer_id: customer, call_id: k, status: 'done', result: 'Đồng ý', next: { call_date: '2027-02-01' } });
  await call('qlda_delete_customer_call', { customer_id: customer, call_id: next_id });
  await refuse('qlda_save_customer_call', { customer_id: customer, call_date: '2027-01-05' }, /sales_project_id/);

  const act = (await call('qlda_add_customer_activity', { customer_id: customer, data: { content: 'Đã gọi', kind: 'call' } })).id;
  await call('qlda_delete_customer_activity', { customer_id: customer, activity_id: act });
  await call('qlda_upload_customer_files', { ...at, file_paths: [file('biên bản.txt')] });
  const f = (await call('qlda_get_sales_project', at)).files[0];
  assert.equal(f.filename, 'biên bản.txt');
  assert.equal(fs.readFileSync((await call('qlda_download_customer_file', { customer_id: customer, file_id: f.id, save_to: `${tmp}/tai/` })).path, 'utf8'), 'nội dung');
  await call('qlda_delete_customer_file', { customer_id: customer, file_id: f.id });

  const ct = (await call('qlda_save_customer_task', { ...at, title: 'Gửi báo giá', assignee_id: people.sale })).id;
  await call('qlda_save_customer_task', { customer_id: customer, task_id: ct, status: 'done' });
  assert.equal((await call('qlda_get_customer', { customer_id: customer })).tasks[0].status, 'done');
  await call('qlda_delete_customer_task', { customer_id: customer, task_id: ct });
  await call('qlda_customer_work_summary'); await call('qlda_customer_product_report');

  assert.ok((await call('qlda_task_options', at)).member_ids.includes(people.sale));
  const t = (await call('qlda_save_task', { title: 'Việc nội bộ', assignee_id: people.dev })).id;
  await call('qlda_save_task', { task_id: t, status: 'doing' });
  assert.ok((await call('qlda_task_options', { task_id: t })).member_ids.includes(people.dev));
  const ta = (await call('qlda_add_task_activity', { task_id: t, content: 'Đang làm' })).id;
  const got = await call('qlda_get_task', { task_id: t });
  assert.deepEqual([got.status, got.title, got.activities.length], ['doing', 'Việc nội bộ', 1]);
  await call('qlda_delete_task_activity', { task_id: t, activity_id: ta });
  assert.equal((await call('qlda_list_tasks', { scope: 'assigned' })).length, 1);
  await call('qlda_delete_task', { task_id: t });

  await call('qlda_archive_customer', { customer_id: customer });
  await call('qlda_archive_customer', { customer_id: customer, archived: false });
});

test('project, workflow, people history', async () => {
  await call('qlda_create_project', { key: 'MCP', name: 'Dự án MCP', customer_id: customer, sales_project_id: salesProject, ba_ids: [people.ba], dev_ids: [people.dev] });
  await call('qlda_update_project', { project_key: 'mcp', project_status: 'Xây dựng', extra: { priority: 'Cao' } });
  let p = await call('qlda_get_project', { project_key: 'MCP' });
  assert.deepEqual([p.project_status, p.priority, p.dev_ids, p.customer_info.sales_project.id], ['Xây dựng', 'Cao', [people.dev], salesProject]);
  assert.equal((await call('qlda_list_projects')).length, 1);

  const added = (await call('qlda_save_project_status', { project_key: 'MCP', name: 'Tạm dừng', category: 'inprogress' })).id;
  await call('qlda_save_project_status', { project_key: 'MCP', status_id: added, wip_limit: 3 });
  p = await call('qlda_get_project', { project_key: 'MCP' });
  status = Object.fromEntries(p.statuses.map((s: any) => [s.name, s.id]));
  await call('qlda_order_project_statuses', { project_key: 'MCP', ids: p.statuses.map((s: any) => s.id) });

  // Đổi Dev kèm chuyển issue chưa xong
  const i = await call('qlda_create_issue', { project_key: 'MCP', summary: 'Việc của Dev cũ', assignee_id: people.dev, dev_id: people.dev });
  const [h] = await call('qlda_handover_preview', { project_key: 'MCP', dev_ids: [people.dev2] });
  assert.deepEqual([h.user_id, h.count], [people.dev, 1]);
  await call('qlda_update_project', { project_key: 'MCP', dev_ids: [people.dev2], people_note: 'Chuyển nhóm', handover: [{ user_id: people.dev, role: 'dev', to: people.dev2 }] });
  assert.equal((await call('qlda_get_issue', { key: i.key })).dev_id, people.dev2);
  const at = { scope: 'project', ref_id: p.id };
  assert.match(JSON.stringify(await call('qlda_list_people_history', at)), /Chuyển nhóm/);
  const hid = (await call('qlda_save_people_history', { ...at, role: 'dev', user_id: people.sale, from_date: '2026-01-01', to_date: '2026-02-01' })).id;
  await call('qlda_save_people_history', { ...at, history_id: hid, note: 'bổ sung' });
  await call('qlda_delete_people_history', { ...at, history_id: hid });
});

test('issue status: by name, several at once, workflow and unclear names refused', async () => {
  const make = async (summary: string) => (await call('qlda_create_issue', { project_key: 'MCP', summary })).key as string;
  const a = await make('A'), b = await make('B');
  let r = await call('qlda_update_issue_status', { keys: [a, b.toLowerCase(), 'MCP-999'], status: 'dang lam', comment: 'bắt đầu' });
  assert.deepEqual([r.ok, r.failed, r.results[0].from_status, r.results[0].status, r.results[2].ok], [2, 1, 'Cần làm', 'Đang làm', false]);
  const issue = await call('qlda_get_issue', { key: a, include_history: true });
  assert.deepEqual([issue.status_name, issue.comments[0].body], ['Đang làm', 'bắt đầu']);
  assert.ok(issue.history.some((h: any) => h.field === 'status' && h.new_label === 'Đang làm'));
  assert.equal((await call('qlda_transition_issue', { key: b, status: status['Hoàn thành'] })).status, 'Hoàn thành');
  await refuse('qlda_update_issue_status', { keys: [a], status: 'làm' }, /khớp nhiều trạng thái: Cần làm, Đang làm/);
  await refuse('qlda_update_issue_status', { keys: [a], status: 'không có' }, /Không thấy trạng thái/);

  await call('qlda_set_workflow', { project_key: 'MCP', strict: true, transitions: [{ from_status_id: status['Đang làm'], to_status_id: status['Đang review'] }] });
  await refuse('qlda_update_issue_status', { keys: [a], status: 'Hoàn thành' }, /Workflow không cho chuyển Đang làm → Hoàn thành.*Đang review/);
  assert.equal((await call('qlda_update_issue_status', { keys: [a], status: 'review' })).results[0].status, 'Đang review');
  await call('qlda_set_workflow', { project_key: 'MCP', strict: false });

  assert.deepEqual((await call('qlda_set_type_statuses', { project_key: 'MCP', issue_type: 'bug', status_ids: [status['Cần làm'], status['Hoàn thành']] })).moves, []);
  assert.equal((await call('qlda_get_project', { project_key: 'MCP' })).type_statuses.length ?? 0, 0, 'xem trước thì không lưu');
  await call('qlda_update_issue_status', { keys: [a], status: 'Tạm dừng' });
  await refuse('qlda_delete_project_status', { project_key: 'MCP', status_id: status['Tạm dừng'] }, /hãy chọn trạng thái/);
  await call('qlda_delete_project_status', { project_key: 'MCP', status_id: status['Tạm dừng'], move_to: status['Đang làm'] });
  assert.equal((await call('qlda_get_issue', { key: a })).status_name, 'Đang làm');
});

test('status lookup by id text, exact name before partial', () => {
  const list = [{ id: 1, name: 'Kiểm thử' }, { id: 2, name: 'Kiểm thử lại' }];
  assert.equal(findStatus(list, 'KIEM THU', [1, 2]).id, 1);
  assert.equal(findStatus(list, '2', [1, 2]).id, 2);
  assert.equal(findStatus(list, 'lại', [1, 2]).id, 2);
});

test('issues, sprints, versions, components, docs, reports', async () => {
  const pk = { project_key: 'MCP' };
  const rows = [{ ref: 'e', type: 'Epic', summary: 'Epic nhập' }, { summary: 'Task nhập', parent: 'e' }];
  const count = async () => (await call('qlda_list_issues', { project: 'MCP' })).count;
  const n = await count();
  await call('qlda_import_issues', { ...pk, rows });
  assert.equal(await count(), n, 'mặc định chỉ kiểm tra');
  await call('qlda_import_issues', { ...pk, rows, commit: true });
  assert.equal(await count(), n + 2);

  const { key: a, id: aid } = await call('qlda_create_issue', { ...pk, summary: 'X' });
  const { key: b } = await call('qlda_clone_issue', { key: a });
  await call('qlda_update_issue', { key: a, priority: 'high', status_id: status['Đang làm'] });
  const bulk = await call('qlda_bulk_update_issues', { keys: [a, b], changes: { type_to: 'bug', labels_add: ['gấp'] } });
  assert.equal(bulk.ok, 2);
  const c = (await call('qlda_add_comment', { key: a, body: 'x' })).id;
  await call('qlda_edit_comment', { comment_id: c, body: 'y' }); await call('qlda_delete_comment', { comment_id: c });
  await call('qlda_link_issues', { key: a, target_key: b });
  await call('qlda_unlink_issues', { link_id: (await call('qlda_get_issue', { key: a })).links[0].id });
  await call('qlda_watch_issue', { key: a }); await call('qlda_unwatch_issue', { key: a, user_id: 1 });
  await call('qlda_upload_attachments', { key: a, file_paths: [file('a.txt')] });
  const att = (await call('qlda_get_issue', { key: a })).attachments[0].id;
  await call('qlda_download_attachment', { attachment_id: att, save_to: path.join(tmp, 'b.txt') });
  await call('qlda_delete_attachment', { attachment_id: att });
  await call('qlda_log_work', { key: a, time_spent: '1h' });
  const w = (await call('qlda_list_worklogs', { key: a }))[0].id;
  await call('qlda_update_worklog', { worklog_id: w, time_spent: '2h' }); await call('qlda_delete_worklog', { worklog_id: w });

  const sprint = (await call('qlda_create_sprint', pk)).id;
  await call('qlda_create_sprints', { ...pk, sprints: [{ name: 'S2', start_date: '2027-01-01', end_date: '2027-01-14' }] });
  await call('qlda_sprint_plan_end', pk);
  await call('qlda_update_sprint', { ...pk, sprint_id: sprint, goal: 'g' });
  await call('qlda_start_sprint', { ...pk, sprint_id: sprint, end_date: '2099-01-01' });
  await call('qlda_move_issue', { key: a, sprint_id: sprint });
  for (const report of ['summary', 'dashboard', 'velocity', 'burndown', 'roadmap', 'sprint-report', 'worklogs']) await call('qlda_project_report', { ...pk, report, sprint_id: sprint });
  await call('qlda_complete_sprint', { ...pk, sprint_id: sprint });
  await call('qlda_delete_sprint', { ...pk, sprint_id: (await call('qlda_list_sprints', { ...pk, state: ['future'] }))[0].id });

  const v = (await call('qlda_save_version', { ...pk, name: 'v1' })).id;
  await call('qlda_save_version', { ...pk, version_id: v, description: 'd' }); await call('qlda_release_version', { ...pk, version_id: v });
  assert.equal((await call('qlda_list_versions', pk))[0].status, 'released');
  await call('qlda_delete_version', { ...pk, version_id: v });
  assert.deepEqual(await call('qlda_list_components', pk), []);

  const folder = (await call('qlda_save_doc_folder', { name: 'Thư mục' })).id;
  await call('qlda_save_doc_folder', { folder_id: folder, name: 'Thư mục 2' });
  await call('qlda_upload_doc', { folder, file_paths: [file('t.pdf')] });
  const d = (await call('qlda_list_docs', { folder })).files[0].id;
  await call('qlda_download_doc', { file_id: d, save_to: path.join(tmp, 'c.pdf') });
  await call('qlda_update_doc', { file_id: d, filename: 't2.pdf', folder_id: null });
  assert.equal((await call('qlda_list_docs')).files[0].filename, 't2.pdf');
  await call('qlda_delete_doc', { file_id: d }); await call('qlda_delete_doc_folder', { folder_id: folder });

  const filter = (await call('qlda_save_filter', { name: 'F', query: 'assignee=me' })).id;
  await call('qlda_save_filter', { filter_id: filter, name: 'F2', query: '' }); await call('qlda_list_filters'); await call('qlda_delete_filter', { filter_id: filter });
  await call('qlda_my_dashboard'); assert.equal((await call('qlda_projects_overview')).total, 1);
  await call('qlda_search', { q: 'MCP' }); await call('qlda_list_notifications');
  await call('qlda_mark_notifications_read'); await call('qlda_mark_notifications_read', { id: 1 });
  await call('qlda_api_request', { method: 'GET', path: '/users/basic' });

  await call('qlda_create_project', { key: 'DICH', name: 'Dự án đích' });
  assert.equal((await call('qlda_move_issue_to_project', { key: a, project_key: 'DICH' })).to, 'DICH-1');
  await call('qlda_delete_issue', { key: 'DICH-1' });
  await call('qlda_archive_project', { project_key: 'DICH' });
  assert.ok(aid);
});

/**
 * Route cố ý không có tool: đăng nhập, mật khẩu, API key, phiên (chỉ làm trên web), ảnh đại diện;
 * thêm / sửa / xóa mô-đun (màn này đã bỏ, quyền component.* không còn nên API luôn từ chối)
 */
const SKIPPED = [
  'GET /api/health', 'POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/auth/logout-others', 'POST /api/auth/change-password',
  'GET /api/auth/api-keys', 'POST /api/auth/api-keys', 'GET /api/auth/api-keys/:id/reveal', 'DELETE /api/auth/api-keys/:id',
  'GET /api/auth/avatars/:filename', 'POST /api/auth/avatar', 'DELETE /api/auth/avatar', 'POST /api/users/logout-all',
  'POST /api/projects/:key/components', 'PATCH /api/projects/:key/components/:id', 'DELETE /api/projects/:key/components/:id',
];

test('every tool was called and every server route has a tool', async () => {
  const tools = (await mcp.listTools()).tools.map((t) => t.name);
  assert.deepEqual(tools.filter((t) => !called.has(t)), [], 'tool chưa được kiểm thử');

  const index = fs.readFileSync(path.join(SERVER, 'src/index.ts'), 'utf8');
  const files = new Map([...index.matchAll(/import (\w+)[^\n]* from '\.\/routes\/([\w-]+)\.ts'/g)].map((m) => [m[1], m[2]]));
  const routes = [...index.matchAll(/app\.(get|post|put|patch|delete)\('(\/api\/[^']+)'/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`);
  for (const [, prefix, name] of index.matchAll(/app\.use\('(\/api[^']*)', (\w+)\)/g)) {
    if (!files.has(name)) continue;
    const src = fs.readFileSync(path.join(SERVER, `src/routes/${files.get(name)}.ts`), 'utf8');
    for (const [, method, sub] of src.matchAll(/^r\.(get|post|put|patch|delete)\('([^']+)'/gm)) routes.push(`${method.toUpperCase()} ${prefix}${sub === '/' ? '' : sub}`);
  }
  assert.ok(routes.length > 150, `chỉ đọc được ${routes.length} route`);
  const missing = routes.filter((r) => {
    const re = new RegExp(`^${r.replace(/:\w+/g, '[^/]+')}/?$`);
    return !SKIPPED.includes(r) && !requests.some((x) => re.test(x));
  });
  assert.deepEqual(missing, [], 'route chưa có tool MCP');
  assert.deepEqual(SKIPPED.filter((s) => !routes.includes(s)), [], 'SKIPPED có route không còn tồn tại');
});

test('read-only mode exposes no tool that changes data', async () => {
  const ro = (await (await connect(new QldaClient(base, 'admin', 'Mcp-test-2026'), true)).listTools()).tools;
  assert.ok(ro.length > 30 && ro.every((t) => t.annotations?.readOnlyHint));
  assert.ok(!ro.some((t) => /_(save|update|delete|create|set|archive|api)_/.test(t.name)), ro.map((t) => t.name).join());
});
