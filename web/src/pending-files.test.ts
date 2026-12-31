import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPending, pendingMarkdown } from './pending-files';

test('images are inserted as pictures, other files as links; brackets in names cannot break the link', () => {
  assert.equal(pendingMarkdown(0, { name: 'a.png', type: 'image/png' }), '![a.png](pending:0)');
  assert.equal(pendingMarkdown(3, { name: '[1] b.docx', type: 'application/msword' }), '[1 b.docx](pending:3)');
  assert.equal(pendingMarkdown(1, { name: 'x.svg', type: 'image/svg+xml' }), '[x.svg](pending:1)');
});

test('only files still mentioned in the description are sent, renumbered in sending order', () => {
  const files = new Map([[0, 'A'], [1, 'B'], [2, 'C']]);
  assert.deepEqual(collectPending('x\n![c](pending:2)\n![a](pending:0)\n![c](pending:2)', files),
    { description: 'x\n![c](pending:0)\n![a](pending:1)\n![c](pending:0)', files: ['C', 'A'] });
});

test('text without pasted files is left alone', () => {
  assert.deepEqual(collectPending('mô tả (pending:0) [x](pending:9)', new Map()), { description: 'mô tả (pending:0) [x](pending:9)', files: [] });
});
