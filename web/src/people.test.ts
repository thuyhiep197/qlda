import test from 'node:test';
import assert from 'node:assert/strict';
import { activeChoices, candidates, filterChoices, keepLocked, personLabel, projectDevOptions, suggestPlacement } from './people';

// Hai tài khoản cùng họ tên ở hai phòng — hiện kèm phòng ban để phân biệt
const users = [
  { id: 3, full_name: 'Nguyễn Hồng Nhung', positions: ['ba_pm', 'tester'], department_short: 'BA' },
  { id: 23, full_name: 'Nguyễn Hồng Nhung', positions: ['am'], department_short: 'AM' },
  { id: 9, full_name: 'Lưu Văn Đông', positions: ['dev'], department_short: 'Dev' },
  { id: 11, full_name: 'Chưa xếp phòng', positions: [], department_short: null },
];

test('a person shows as "Họ tên (Phòng ban)"', () => {
  assert.equal(personLabel(users[0]), 'Nguyễn Hồng Nhung (BA)');
  assert.equal(personLabel(users[3]), 'Chưa xếp phòng');
});

test('each role lists only accounts with the matching position, minus the chosen ones', () => {
  assert.deepEqual(candidates(users, 'am', []).map((u) => u.id), [23]);
  assert.deepEqual(candidates(users, 'ba', []).map((u) => u.id), [3]);
  assert.deepEqual(candidates(users, 'tester', [3]).map((u) => u.id), []);
  assert.deepEqual(candidates(users, 'kd', []).map((u) => u.id), []);
});

test('issue Dev options: the project Devs, or every Dev without a project', () => {
  assert.deepEqual(projectDevOptions(users, [9]).map((u) => u.id), [9]);
  assert.deepEqual(projectDevOptions(users, []).map((u) => u.id), []);
  assert.deepEqual(projectDevOptions(users, undefined).map((u) => u.id), [9]);
});

test('creating an account suggests the department and position of its group', () => {
  const deps = [{ id: 1, code: 'BGĐ' }, { id: 7, code: 'P.KD.AM' }, { id: 6, code: 'P.KD.SALE' }, { id: 9, code: 'P.DA.BA' }];
  assert.deepEqual(suggestPlacement('AM', deps), { department_id: 7, positions: ['am'] });
  assert.deepEqual(suggestPlacement('Kinh doanh', deps), { department_id: 6, positions: ['kd'] });
  assert.deepEqual(suggestPlacement('Ban Giám Đốc', deps), { department_id: 1, positions: ['bgd'] });
  assert.equal(suggestPlacement('BA Lead', deps), null);
  assert.equal(suggestPlacement('Dev', deps), null); // không có phòng Dev trong sơ đồ → không gợi ý
});

test('locked accounts: not offered, but the one already chosen stays marked; filters keep them last', () => {
  const members = [{ id: 1, full_name: 'An', is_active: 0 }, { id: 2, full_name: 'Bình', is_active: 1 }];
  assert.deepEqual(activeChoices(members).map((m) => m.full_name), ['Bình']);
  assert.deepEqual(activeChoices(members, 1).map((m) => m.full_name), ['An (đã khóa)', 'Bình']);
  assert.deepEqual(activeChoices(undefined, 1), []);
  const active = [{ id: 2, full_name: 'Bình' }], locked = [{ id: 1, full_name: 'An' }, { id: 3, full_name: 'Chi' }];
  assert.deepEqual(keepLocked(active, locked, [1, null]).map((m) => m.full_name), ['Bình', 'An (đã khóa)']);
  assert.deepEqual(keepLocked(active, locked, [2]).map((m) => m.id), [2]);
  assert.deepEqual(filterChoices(members).map((m) => m.full_name), ['Bình', 'An (đã khóa)']);
  assert.deepEqual(filterChoices([locked[0], active[0]], locked).map((m) => m.full_name), ['Bình', 'An (đã khóa)']);
});
