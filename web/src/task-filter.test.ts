import test from 'node:test';
import assert from 'node:assert/strict';
import { filterTasks, NO_TASK_FILTER, periodRange, searchTasks, shortDescription, type TaskFilter } from './task-filter';

const today = '2026-12-25'; // Thứ Sáu
const at = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h).toISOString();
const tasks = [
  { id: 1, status: 'todo' as const, start_date: '2026-12-01', due_date: '2026-12-24', created_at: at(2026, 11, 30, 9) },
  { id: 2, status: 'doing' as const, start_date: '2026-12-25', due_date: '2026-12-25', created_at: at(2026, 12, 25, 1) },
  { id: 3, status: 'done' as const, start_date: null, due_date: '2026-12-10', created_at: at(2026, 12, 25, 23) },
  { id: 4, status: 'todo' as const, start_date: null, due_date: null, created_at: at(2026, 12, 21, 9) },
];
const ids = (f: Partial<TaskFilter>) => filterTasks(tasks, { ...NO_TASK_FILTER, ...f }, today).map((t) => t.id);

test('periods: today, week from Monday to Sunday, whole month, custom', () => {
  const range = (period: TaskFilter['period'], day = today) => periodRange({ period, from: 'a', to: 'b' }, day);
  assert.deepEqual(range('today'), [today, today]);
  assert.deepEqual(range('week'), ['2026-12-21', '2026-12-27']);
  assert.deepEqual(range('week', '2026-12-27'), ['2026-12-21', '2026-12-27'], 'Sunday belongs to the week before it');
  assert.deepEqual(range('week', '2027-01-01'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(range('month'), ['2026-12-01', '2026-12-31']);
  assert.deepEqual(range('month', '2028-02-10'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(range('custom'), ['a', 'b']);
  assert.deepEqual(range(''), ['', '']);
});

test('no filter keeps every task; the period applies to the chosen date, tasks without that date are left out', () => {
  assert.deepEqual(ids({}), [1, 2, 3, 4]);
  assert.deepEqual(ids({ period: 'week' }), [1, 2]);
  assert.deepEqual(ids({ period: 'month' }), [1, 2, 3]);
  assert.deepEqual(ids({ period: 'today', dateField: 'start_date' }), [2]);
  assert.deepEqual(ids({ period: 'today', dateField: 'created_at' }), [2, 3], 'given date is the local day');
});

test('custom range includes both ends and may be open on one side', () => {
  assert.deepEqual(ids({ period: 'custom', from: '2026-12-24', to: '2026-12-25' }), [1, 2]);
  assert.deepEqual(ids({ period: 'custom', to: '2026-12-10' }), [3]);
  assert.deepEqual(ids({ period: 'custom', from: '2026-12-25' }), [2]);
  assert.deepEqual(ids({ period: 'custom' }), [1, 2, 3, 4]);
});

test('status filter; overdue = unfinished and past the end date; combines with the period', () => {
  assert.deepEqual(ids({ status: 'todo' }), [1, 4]);
  assert.deepEqual(ids({ status: 'overdue' }), [1]);
  assert.deepEqual(ids({ status: 'todo', period: 'month' }), [1]);
});

test('list shows the description on one line, at most 200 characters', () => {
  assert.deepEqual(shortDescription(null), { text: '', cut: false });
  assert.deepEqual(shortDescription('- Ý một\n- Ý hai\n'), { text: '- Ý một - Ý hai', cut: false });
  assert.deepEqual(shortDescription('ệ'.repeat(200)), { text: 'ệ'.repeat(200), cut: false });
  assert.deepEqual(shortDescription('ệ'.repeat(201)), { text: `${'ệ'.repeat(200)}…`, cut: true });
});

test('search in the detail screen: title, customer, project, without accents or case', () => {
  const list = [{ title: 'Gửi báo giá', customer_name: 'Sở A' }, { title: 'Họp', customer_name: 'Bệnh viện Đông', sales_project_name: 'Kho hồ sơ' }];
  const find = (q: string) => searchTasks(list, q).map((t) => t.title);
  assert.deepEqual(find(' '), ['Gửi báo giá', 'Họp']);
  assert.deepEqual(find('bao GIA'), ['Gửi báo giá']);
  assert.deepEqual(find('dong'), ['Họp']);
  assert.deepEqual(find('hồ sơ'), ['Họp']);
  assert.deepEqual(find('xyz'), []);
});
