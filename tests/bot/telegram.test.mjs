import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTelegramUpdate } from '../../bot/telegram.mjs';

test('accepts private user text and rejects group or non-text updates', () => {
  const message = { chat: { id: 42, type: 'private' }, from: { id: 42, is_bot: false }, text: '/start' };
  assert.deepEqual(parseTelegramUpdate({ update_id: 123, message }), { updateId: 123, chatId: 42, text: '/start' });
  assert.equal(parseTelegramUpdate({ update_id: 124, message: { ...message, chat: { id: 42, type: 'group' } } }), null);
  assert.equal(parseTelegramUpdate({ update_id: 125, message: { ...message, text: undefined } }), null);
  assert.equal(parseTelegramUpdate({ update_id: -1, message }), null);
});

test('redacts transport errors that could contain the token', async () => {
  const { createTelegramTransport } = await import('../../bot/telegram.mjs');
  const request = createTelegramTransport({
    getToken: async () => '12345:local_test_token',
    fetchImpl: async url => { throw new Error(`network error at ${url}`); }
  });
  await assert.rejects(request('getMe'), error =>
    error.message === 'Telegram request failed.' && !String(error).includes('local_test_token'));
});

test('bounds a stalled transport request', async () => {
  const { createTelegramTransport } = await import('../../bot/telegram.mjs');
  const request = createTelegramTransport({
    getToken: async () => '12345:local_test_token', timeoutMs: 5,
    fetchImpl: async (_url, { signal }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json({ ok: true, result: {} })), 50);
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
    })
  });
  await assert.rejects(request('getMe'), /Telegram request failed/);
});
