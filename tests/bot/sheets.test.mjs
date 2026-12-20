import test from 'node:test';
import assert from 'node:assert/strict';
import { createSheetsRepository } from '../../bot/sheets.mjs';

function fixture(metadata = { spreadsheetId: 'sheet-test', sheets: [
  { properties: { index: 0, title: 'Задание №1' } },
  { properties: { index: 1, title: 'Задача 2' } }
] }) {
  const rows = [['Email', 'Update ID']];
  const requests = [];
  const request = async ({ method, url, body }) => {
    requests.push({ method, url, body });
    const target = new URL(url);
    if (target.searchParams.has('fields')) return metadata;
    if (method === 'POST') {
      rows.push(...body.values);
      return { updates: { updatedRows: 1 } };
    }
    return { values: rows.map(row => [...row]) };
  };
  return { repository: createSheetsRepository({ spreadsheetId: 'sheet-test', request }), rows, requests };
}

test('verifies the target and appends email and update ID as raw text', async () => {
  const f = fixture();
  await f.repository.appendEmail({ email: '=tag@Example.org', updateId: 72 });
  assert.deepEqual(f.rows[1], ['=tag@Example.org', '72']);
  assert.deepEqual(await f.repository.findByUpdateId(72), { email: '=tag@Example.org', updateId: '72' });
  const write = f.requests.find(r => r.method === 'POST');
  assert.equal(new URL(write.url).searchParams.get('valueInputOption'), 'RAW');
  assert.match(decodeURIComponent(new URL(write.url).pathname), /Задача 2/);
});

test('refuses writes to a different spreadsheet or incorrectly ordered sheets', async () => {
  const f = fixture({ spreadsheetId: 'other', sheets: [] });
  await assert.rejects(f.repository.appendEmail({ email: 'test@example.org', updateId: 73 }));
  assert.ok(!f.requests.some(r => r.method === 'POST'));
  const g = fixture({ spreadsheetId: 'sheet-test', sheets: [
    { properties: { index: 0, title: 'Задача 2' } }, { properties: { index: 1, title: 'Задание №1' } }
  ] });
  await assert.rejects(g.repository.appendEmail({ email: 'test@example.org', updateId: 74 }));
  assert.ok(!g.requests.some(r => r.method === 'POST'));
});

test('rejects null email records before any network write', async () => {
  const f = fixture();
  await assert.rejects(f.repository.appendEmail({ email: null, updateId: 75 }));
  assert.ok(!f.requests.some(r => r.method === 'POST'));
});

test('redacts access tokens and rejects untrusted transport destinations', async () => {
  const { createGoogleSheetsTransport } = await import('../../bot/sheets.mjs');
  let called = false;
  const request = createGoogleSheetsTransport({
    getAccessToken: async () => 'local_test_access_token',
    fetchImpl: async () => { called = true; throw new Error('local_test_access_token'); }
  });
  await assert.rejects(request({ method: 'GET', url: 'https://example.invalid/' }));
  assert.equal(called, false);
  await assert.rejects(request({ method: 'GET', url: 'https://sheets.googleapis.com/v4/spreadsheets/test' }), error =>
    error.message === 'Google Sheets request failed.' && !String(error).includes('local_test_access_token'));
});
