import test from 'node:test';
import assert from 'node:assert/strict';
import { isReservedGrantId } from '../api-authorize.js';

test('grants that start a batch worker cannot be minted through api-authorize', () => {
  for (const id of ['pipeline-pb-1', 'batch-3f2a', 'PIPELINE-x', 'x'.repeat(201)]) {
    assert.equal(isReservedGrantId(id), true, id);
  }
});

test('single-job ids used by the app are accepted', () => {
  for (const id of ['job-1766000000000-ab12cd3', 'openai-1766000000000-ab12cd3', 'quiver-1-a', 'gemini-1-a']) {
    assert.equal(isReservedGrantId(id), false, id);
  }
});
