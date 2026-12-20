import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmail } from '../../bot/validation.mjs';

test('normalizes only surrounding whitespace and accepts ordinary email addresses', () => {
  assert.equal(normalizeEmail('  First.Last+Work@Example.org  '), 'First.Last+Work@Example.org');
  for (const value of ['', '   ', 'not an email', 'a@@example.org', 'a..b@example.org', 'a@-example.org', '=SUM(A1)']) {
    assert.equal(normalizeEmail(value), null, value);
  }
  assert.equal(normalizeEmail('=tag@example.net'), '=tag@example.net');
});
