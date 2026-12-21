import test from 'node:test';
import assert from 'node:assert/strict';
import { createRepresentativeLabels } from '../js/representative-labels.mjs';

const labels = createRepresentativeLabels([
  { id: 'r1', name: 'New Rep', historicalNames: ['Old Rep', 'Shared'] },
  { id: 'r2', name: 'Other Rep', historicalNames: ['Shared'] }
]);
test('current name displays for old orders without modifying original audit data', () => {
  const order = Object.freeze({ repId: 'r1', repName: 'Old Rep', createdAt: '2025-12-01', total: 50 });
  assert.equal(labels.nameFor(order), 'New Rep');
  assert.deepEqual(order, { repId: 'r1', repName: 'Old Rep', createdAt: '2025-12-01', total: 50 });
});
test('name-only legacy records accept unique aliases but not ambiguous aliases', () => {
  assert.equal(labels.nameFor({ representativeName: '  OLD   REP  ' }), 'New Rep');
  assert.equal(labels.nameFor({ repName: 'Shared' }), 'Shared');
  assert.equal(labels.nameFor({ repId: 'unknown', repName: 'Old Rep' }), 'Old Rep');
});
test('no directory entry preserves the original label, including special routing', () => {
  assert.equal(labels.nameFor({ repName: 'آخرين - محمد' }), 'آخرين - محمد');
  assert.equal(labels.nameFor({}, 'غير محدد'), 'غير محدد');
});
