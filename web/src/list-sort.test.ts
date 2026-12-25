import test from 'node:test';
import assert from 'node:assert/strict';
import { compareBy, toListSort, type ListSort } from './list-sort';
import { byProvince, NO_PROVINCE } from './customer-filter';

const c = (id: number, name: string, province_code: string | null, province_name: string | null, created_at: string) => ({ customer: { id, name, province_code, province_name, created_at } });
const rows = [
  c(1, 'Sở Xây dựng', '46', 'Thành phố Huế', '2026-10-01 08:00:00'),
  c(2, 'Bệnh viện B', '01', 'Thành phố Hà Nội', '2026-11-05 08:00:00'),
  c(3, 'Đại học C', '01', 'Thành phố Hà Nội', '2026-11-20 08:00:00'),
  c(4, 'Xã An Bình', '92', 'Thành phố Cần Thơ', '2026-11-01 08:00:00'),
  c(5, 'Khách lẻ', null, null, '2026-12-19 09:00:00'),
  c(6, 'Khách hàng A', '46', 'Thành phố Huế', '2026-12-19 08:00:00'),
];
const view = (sort: ListSort) => byProvince(rows, sort).map((g) => [g.province, g.items.map((x) => x.customer.id)]);

test('newest: the province with the latest customer comes first, newest customer first inside it, no province last', () => {
  assert.deepEqual(view('newest'), [['Thành phố Huế', [6, 1]], ['Thành phố Hà Nội', [3, 2]], ['Thành phố Cần Thơ', [4]], [NO_PROVINCE, [5]]]);
});

test('updated: latest talk first for provinces and customers; no talk goes after, newest created first', () => {
  const at: Record<number, string> = { 1: '2026-12-20T08:00:00.000Z', 2: '2026-12-24T08:00:00.000Z', 5: '2026-12-25T08:00:00.000Z' };
  const talked = rows.map((r) => ({ customer: { ...r.customer, last_talk_at: at[r.customer.id] ?? null } }));
  assert.deepEqual(byProvince(talked, 'updated').map((g) => [g.province, g.items.map((x) => x.customer.id)]),
    [['Thành phố Hà Nội', [2, 3]], ['Thành phố Huế', [1, 6]], ['Thành phố Cần Thơ', [4]], [NO_PROVINCE, [5]]]);
  assert.equal(toListSort('updated'), 'updated');
});

test('A-Z: provinces and customers by Vietnamese name', () => {
  assert.deepEqual(view('az'), [['Thành phố Cần Thơ', [4]], ['Thành phố Hà Nội', [2, 3]], ['Thành phố Huế', [6, 1]], [NO_PROVINCE, [5]]]);
});

test('region: provinces by administrative code, customers A-Z inside', () => {
  assert.deepEqual(view('region'), [['Thành phố Hà Nội', [2, 3]], ['Thành phố Huế', [6, 1]], ['Thành phố Cần Thơ', [4]], [NO_PROVINCE, [5]]]);
});

test('project list is flat; same created_at or none falls back to the latest id', () => {
  const p = rows.map((r) => r.customer);
  assert.deepEqual([...p].sort(compareBy('newest')).map((x) => x.id), [5, 6, 3, 2, 4, 1]);
  assert.deepEqual([...p].sort(compareBy('region')).map((x) => x.id), [2, 3, 6, 1, 4, 5]);
  assert.deepEqual([{ id: 1, name: 'a' }, { id: 2, name: 'b' }].sort(compareBy('newest')).map((x) => x.id), [2, 1]);
});

test('unknown or missing saved choice → newest', () => {
  assert.equal(toListSort(null), 'newest');
  assert.equal(toListSort('x'), 'newest');
  assert.equal(toListSort('region'), 'region');
});
