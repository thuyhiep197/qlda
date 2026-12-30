import test from 'node:test';
import assert from 'node:assert/strict';
import { peopleChange, phaseText } from './people-history';

test('detects changed / removed people regardless of order', () => {
  assert.deepEqual(peopleChange({ ba_ids: [1, 2] }, { ba_ids: [2, 1], dev_ids: [] }), { changed: false, removed: false });
  assert.deepEqual(peopleChange({ ba_ids: [1] }, { ba_ids: [1, 3] }), { changed: true, removed: false });
  assert.deepEqual(peopleChange({ ba_ids: [1] }, { ba_ids: [3] }), { changed: true, removed: true });
  assert.deepEqual(peopleChange({ kd_ids: undefined }, { kd_ids: [] }), { changed: false, removed: false });
});
test('phase text', () => {
  assert.equal(phaseText({ phase_from: 'A', phase_to: 'B' }), 'A → B');
  assert.equal(phaseText({ phase_from: 'A', phase_to: 'A' }), 'A');
  assert.equal(phaseText({ phase_from: 'A', phase_to: null }), 'A');
  assert.equal(phaseText({ phase_from: null, phase_to: 'B' }), '… → B');
  assert.equal(phaseText({ phase_from: null, phase_to: null }), '');
});
