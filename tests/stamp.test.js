import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES, currentVersion, readPage, stampPage } from '../scripts/stamp.mjs';

test('pages carry the current content version (run `npm run stamp` if this fails)', () => {
  const current = currentVersion();
  PAGES.forEach((page) => assert.equal(readPage(page), stampPage(readPage(page), current), `${page} is out of date`));
});
