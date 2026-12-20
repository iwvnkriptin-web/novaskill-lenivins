import test from 'node:test';
import assert from 'node:assert/strict';
import { gasHarness } from './gas-harness.mjs';

test('GAS saves the next email after a delivered start warning without a second confirmation', () => {
  const h = gasHarness();
  h.enqueue(1, '/start');
  h.enqueue(2, '  First+Test@Example.org  ');
  h.context.runNovaSkillPoller();
  assert.match(h.sent[0].text, /публич/i);
  assert.match(h.sent[0].text, /только тестовые email/i);
  assert.deepEqual(h.rows, [['Email', 'update_id'], ['First+Test@Example.org', '2']]);
  assert.match(h.sent[1].text, /Email успешно сохранён/);
});

test('GAS requests confirmation when no start warning was delivered', () => {
  const h = gasHarness();
  h.control.deniedChats.add(42);
  h.enqueue(1, '/start');
  h.context.runNovaSkillPoller();
  h.control.deniedChats.delete(42);
  h.enqueue(2, '  First+Test@Example.org  ');
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  assert.match(h.sent.at(-1).text, /\/confirm/);
  h.enqueue(3, '/confirm');
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows, [['Email', 'update_id'], ['First+Test@Example.org', '2']]);
  assert.match(h.sent.at(-1).text, /сохран/i);
});

test('GAS does not record a start warning when Telegram delivery is uncertain', () => {
  const h = gasHarness();
  h.control.failSend = true;
  h.enqueue(1, '/start');
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal([...h.properties.keys()].some(key => key.startsWith('NS_STATE_')), false);
  assert.equal(h.rows.length, 1);
  assert.equal(h.properties.has('NS_CURSOR'), false);
  h.context.runNovaSkillPoller();
  h.enqueue(2, 'test@sample.org', 43);
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  assert.match(h.sent.at(-1).text, /\/confirm/);
});

test('GAS does not confirm an email after start until the sheet write succeeds', () => {
  const h = gasHarness();
  h.enqueue(1, '/start');
  h.context.runNovaSkillPoller();
  h.enqueue(2, 'test@sample.org');
  h.control.failBeforeWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.rows.length, 1);
  assert.match(h.sent.at(-1).text, /не удалось сохранить email/i);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 2);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['test@sample.org', '2']]);
  assert.match(h.sent.at(-1).text, /Email успешно сохранён/);
});

test('GAS confirms each queued email and recovers a replay without duplicate rows', () => {
  const h = gasHarness();
  h.enqueue(200, 'First@sample.org');
  h.enqueue(201, 'Second@sample.org');
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  assert.ok(h.sent.slice(-2).every(message => /\/confirm/.test(message.text)));
  h.enqueue(202, '/confirm');
  h.control.failSetKey = 'NS_CURSOR';
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.deepEqual(h.rows.slice(1), [['First@sample.org', '200'], ['Second@sample.org', '201']]);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['First@sample.org', '200'], ['Second@sample.org', '201']]);
  assert.equal(h.writes.length, 2);
  assert.match(h.sent.at(-1).text, /сохранён/i);
});

test('GAS requires a delivered warning for every queued email before saving any', () => {
  const h = gasHarness();
  h.enqueue(200, 'First@sample.org');
  h.context.runNovaSkillPoller();
  h.control.deniedChats.add(42);
  h.enqueue(201, 'Second@sample.org');
  h.context.runNovaSkillPoller();
  assert.equal([...h.properties.values()].some(value => value.includes('Second@sample.org')), false);
  h.control.deniedChats.delete(42);
  h.enqueue(202, '/confirm');
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['First@sample.org', '200']]);
  h.enqueue(203, 'Second@sample.org');
  h.enqueue(204, '/confirm');
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['First@sample.org', '200'], ['Second@sample.org', '203']]);
});

test('GAS retries a partially written confirmation batch without duplicating rows', () => {
  const h = gasHarness();
  h.enqueue(200, 'First@sample.org');
  h.enqueue(201, 'Second@sample.org');
  h.context.runNovaSkillPoller();
  h.enqueue(202, '/confirm');
  h.control.failAfterWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.deepEqual(h.rows.slice(1), [['First@sample.org', '200']]);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['First@sample.org', '200'], ['Second@sample.org', '201']]);
  assert.equal(h.writes.length, 2);
});

test('GAS rejects invalid input, supports cancellation and stores repeated emails for distinct updates', () => {
  const h = gasHarness();
  h.enqueue(1, 'not an email');
  h.enqueue(2, 'test@example.org');
  h.enqueue(3, '/cancel');
  h.enqueue(4, '/confirm');
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  assert.match(h.sent[0].text, /проверьте правильность email/i);
  assert.match(h.sent.at(-1).text, /нет адреса/i);
  h.enqueue(5, '=tag@Example.net');
  h.enqueue(6, '/confirm');
  h.enqueue(7, '=tag@Example.net');
  h.enqueue(8, '=tag@Example.net');
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [
    ['=tag@Example.net', '5'], ['=tag@Example.net', '7'], ['=tag@Example.net', '8']
  ]);
  assert.ok(h.writes.every(write => write.col === 1 && write.values[0][0] === '=tag@Example.net'));
});

test('GAS retries a delayed sheet write in the same reserved row', () => {
  const h = gasHarness();
  h.enqueue(10, 'test@sample.org');
  h.context.runNovaSkillPoller();
  h.enqueue(11, '/confirm');
  h.control.delayWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller(), /polling failed/);
  assert.equal(h.rows.length, 1);
  assert.ok(h.properties.has('NS_WRITE_INTENT'));
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 11);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.writes.map(write => write.row), [2, 2]);
  h.delayed[0]();
  assert.deepEqual(h.rows, [['Email', 'update_id'], ['test@sample.org', '10']]);
  assert.equal(h.properties.has('NS_WRITE_INTENT'), false);
});

test('GAS stops on a conflicting reserved row instead of overwriting it', () => {
  const h = gasHarness();
  h.enqueue(20, 'test@sample.org');
  h.context.runNovaSkillPoller();
  h.enqueue(21, '/confirm');
  h.control.delayWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  h.rows.push(['other@sample.org', '99']);
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.deepEqual(h.rows[1], ['other@sample.org', '99']);
  assert.ok(h.properties.has('NS_WRITE_INTENT'));
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 21);
});

test('GAS recovers if the write succeeds but its response is lost', () => {
  const h = gasHarness();
  h.enqueue(30, 'test@sample.org');
  h.context.runNovaSkillPoller();
  h.enqueue(31, '/confirm');
  h.control.failAfterWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.rows.length, 2);
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 2);
  assert.equal(h.writes.length, 1);
  assert.match(h.sent.at(-1).text, /Email успешно сохранён/);
});

test('GAS recovers from a failed confirmation response and cursor checkpoint', () => {
  const h = gasHarness();
  h.enqueue(40, 'test@sample.org');
  h.context.runNovaSkillPoller();
  h.enqueue(41, '/confirm');
  h.control.failSend = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.rows.length, 2);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 41);
  h.control.failSetKey = 'NS_CURSOR';
  assert.throws(() => h.context.runNovaSkillPoller());
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 2);
  assert.equal(h.writes.length, 1);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 42);
});

test('GAS recovers if consent state cannot be saved after the row', () => {
  const h = gasHarness();
  h.enqueue(50, 'test@sample.org');
  h.context.runNovaSkillPoller();
  const stateKey = [...h.properties.keys()].find(key => key.startsWith('NS_STATE_'));
  h.enqueue(51, '/confirm');
  h.control.failSetKey = stateKey;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.rows.length, 1); // in-flight state must persist before writing
  h.context.runNovaSkillPoller();
  assert.equal(h.writes.length, 1);
  assert.match(h.sent.at(-1).text, /Email успешно сохранён/);
});

test('GAS omits stale offsets after long inactivity to accept a new random update ID', () => {
  const h = gasHarness();
  h.context.runNovaSkillPoller();
  h.properties.set('NS_CURSOR', JSON.stringify({ offset: 9000, at: h.control.now - 7 * 86400000 }));
  h.enqueue(12, '/start');
  h.context.runNovaSkillPoller();
  assert.equal(h.polls.at(-1).offset, undefined);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 13);
  assert.match(h.sent[0].text, /публич/i);
});

test('GAS checks target, capacity and lock before advancing the cursor', () => {
  const h = gasHarness();
  h.control.busy = true;
  assert.equal(h.context.runNovaSkillPoller().status, 'BUSY');
  assert.equal(h.polls.length, 0);
  h.control.busy = false;
  h.names[1] = 'Другая вкладка';
  h.enqueue(59, '/start');
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.properties.has('NS_CURSOR'), false);
  h.names[1] = 'Задача 2';
  h.rows[0][1] = 'wrong';
  assert.throws(() => h.context.runNovaSkillPoller());
  h.rows[0][1] = 'update_id';
  h.control.maxRows = 1;
  h.enqueue(60, 'test@sample.org', 43);
  h.context.runNovaSkillPoller();
  h.enqueue(61, '/confirm', 43);
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.rows.length, 1);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 61);
  assert.equal(h.properties.has('NS_WRITE_INTENT'), false);
});

test('GAS installation refuses an existing webhook and does not duplicate triggers', () => {
  const h = gasHarness();
  h.control.webhook = 'https://example.invalid/private';
  const check = h.context.preflightNovaSkillBot();
  assert.equal(check.hasWebhook, true);
  assert.ok(!JSON.stringify(check).includes('example.invalid'));
  assert.throws(() => h.context.installNovaSkillPoller());
  assert.equal(h.triggers.length, 0);
  h.control.webhook = '';
  assert.equal(h.context.installNovaSkillPoller().status, 'INSTALLED');
  assert.equal(h.context.installNovaSkillPoller().status, 'EXISTS');
  assert.equal(h.triggers.length, 1);
  assert.equal(h.triggers[0].minutes, 1);
});

test('GAS expires unconfirmed email and does not expose secrets in failures', () => {
  const h = gasHarness();
  h.enqueue(70, 'test@sample.org');
  h.context.runNovaSkillPoller();
  h.control.now += 86400001;
  h.enqueue(71, '/confirm');
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  assert.match(h.sent.at(-1).text, /истекло/i);
  h.control.failApi = 'getUpdates';
  assert.throws(() => h.context.runNovaSkillPoller(), error =>
    !String(error).includes('local_test_token') && !String(error).includes('sensitive'));
});

test('GAS avoids opening the spreadsheet on an idle polling tick', () => {
  const h = gasHarness();
  h.context.runNovaSkillPoller(); // First tick verifies and binds the target.
  h.control.openCount = 0;
  assert.equal(h.context.runNovaSkillPoller().status, 'IDLE');
  assert.equal(h.control.openCount, 0);
});

test('GAS refuses to reuse a cursor and consent after the bot configuration changes', () => {
  const h = gasHarness();
  h.enqueue(80, '/start');
  h.context.runNovaSkillPoller();
  h.properties.set('TELEGRAM_BOT_TOKEN', '12345:another_local_test_token');
  h.enqueue(81, 'test@sample.org');
  const before = h.polls.length;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.polls.length, before);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 81);
});

test('GAS does not bind an invalid initial spreadsheet configuration', () => {
  const h = gasHarness();
  h.names[1] = 'Другая вкладка';
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.properties.has('NS_CONFIG_BINDING'), false);
  assert.equal(h.polls.length, 0);
});

test('a permanently blocked recipient does not prevent the next chat from being served', () => {
  const h = gasHarness();
  h.control.deniedChats.add(42);
  h.enqueue(100, '/start', 42);
  h.enqueue(101, '/start', 43);
  for (let i = 0; i < 3; i++) h.context.runNovaSkillPoller();
  assert.ok(h.sent.some(message => message.chatId === 43 && /публич/i.test(message.text)));
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 102);
  assert.ok(!h.sent.some(message => message.chatId === 42));
});

test('polling explicitly replaces an inherited update filter with message', () => {
  const h = gasHarness();
  h.control.allowedUpdates = ['callback_query'];
  h.enqueue(110, '/start');
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.polls[0].allowed_updates, ['message', 'callback_query']);
  assert.match(h.sent[0].text, /публич/i);
});

test('temporary send failure keeps the update available for retry', () => {
  const h = gasHarness();
  h.control.sendHttpStatus = 500;
  h.enqueue(120, '/start', 42);
  h.enqueue(121, '/start', 43);
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.properties.has('NS_CURSOR'), false);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.sent.map(message => message.chatId), [42, 43]);
});

test('a failed warning cannot authorize a pending email', () => {
  const h = gasHarness();
  h.control.deniedChats.add(42);
  h.enqueue(130, 'test@sample.org');
  h.context.runNovaSkillPoller();
  assert.equal([...h.properties.values()].some(value => value.includes('test@sample.org')), false);
  h.control.deniedChats.delete(42);
  h.enqueue(131, '/confirm');
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  assert.match(h.sent.at(-1).text, /нет адреса/i);
  h.enqueue(132, 'test@sample.org');
  h.enqueue(133, '/confirm');
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows[1], ['test@sample.org', '132']);
});

test('an uncertain warning does not persist a new email or replace prior pending data', () => {
  const h = gasHarness();
  h.enqueue(134, 'first@sample.org');
  h.context.runNovaSkillPoller();
  h.control.failApi = 'sendMessage';
  h.enqueue(135, 'second@sample.org');
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal([...h.properties.values()].some(value => value.includes('second@sample.org')), false);
  assert.equal([...h.properties.values()].some(value => value.includes('first@sample.org')), true);
  h.context.runNovaSkillPoller();
  h.enqueue(136, '/confirm');
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['first@sample.org', '134'], ['second@sample.org', '135']]);
});

test('a permanent send error cannot turn a failed sheet write into a processed update', () => {
  const h = gasHarness();
  h.enqueue(140, 'test@sample.org');
  h.context.runNovaSkillPoller();
  h.enqueue(141, '/confirm');
  h.control.failBeforeWrite = true;
  h.control.deniedChats.add(42);
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 141);
  assert.equal(h.rows.length, 1);
  assert.ok(h.properties.has('NS_WRITE_INTENT'));
  h.control.deniedChats.delete(42);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows[1], ['test@sample.org', '140']);
});

test('a generic forbidden response is not mistaken for a recipient rejection', () => {
  const h = gasHarness();
  h.control.sendHttpStatus = 403;
  h.control.sendHttpDescription = 'Forbidden: bot is banned';
  h.enqueue(150, '/start', 42);
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.properties.has('NS_CURSOR'), false);
});

test('a recipient-specific bad request does not block later updates', () => {
  const h = gasHarness();
  h.control.sendHttpStatus = 400;
  h.control.sendHttpDescription = 'Bad Request: chat not found';
  h.enqueue(160, '/start', 42);
  h.enqueue(161, '/start', 43);
  const result = h.context.runNovaSkillPoller();
  assert.equal(result.undeliverable, 1);
  assert.deepEqual(h.sent.map(message => message.chatId), [43]);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 162);
});

test('a blocked confirmation after a verified write does not duplicate or block another chat', () => {
  const h = gasHarness();
  h.enqueue(170, 'test@sample.org', 42);
  h.context.runNovaSkillPoller();
  h.control.deniedChats.add(42);
  h.enqueue(171, '/confirm', 42);
  h.enqueue(172, '/start', 43);
  const result = h.context.runNovaSkillPoller();
  assert.equal(result.undeliverable, 1);
  assert.deepEqual(h.rows[1], ['test@sample.org', '170']);
  assert.equal(h.writes.length, 1);
  assert.equal(h.sent.at(-1).chatId, 43);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 173);
});


test('confirmed batch survives a partial failure and expiry without losing pending emails', () => {
  const h = gasHarness();
  h.enqueue(200, 'first@sample.org'); h.enqueue(201, 'second@sample.org');
  h.context.runNovaSkillPoller();
  h.enqueue(202, '/confirm'); h.control.failAfterWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  h.control.now += 86400001;
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['first@sample.org', '200'], ['second@sample.org', '201']]);
});

test('a replay of a confirmation sent before warning cannot authorize writes', () => {
  const h = gasHarness();
  h.enqueue(10, 'test@sample.org'); h.context.runNovaSkillPoller();
  const stateKey = [...h.properties.keys()].find(key => key.startsWith('NS_STATE_'));
  const legacyState = JSON.parse(h.properties.get(stateKey));
  legacyState.pending[0].warned = false;
  h.properties.set(stateKey, JSON.stringify(legacyState));
  h.enqueue(11, '/confirm'); h.control.failSetKey = 'NS_CURSOR';
  assert.throws(() => h.context.runNovaSkillPoller());
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  h.enqueue(12, '/confirm'); h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows[1], ['test@sample.org', '10']);
});

test('menu and inline callbacks are acknowledged without writing any data', () => {
  const h = gasHarness();
  h.context.installNovaSkillPoller();
  assert.deepEqual(JSON.parse(JSON.stringify(h.commands[0])).map(c => c.command), ['start', 'help']);
  h.enqueue(1, '/start'); h.enqueue(2, '/help'); h.enqueueCallback(3, 'help'); h.enqueueCallback(4, 'another');
  h.context.runNovaSkillPoller();
  assert.equal(h.rows.length, 1);
  assert.deepEqual(h.callbacks.map(c => c.callback_query_id), ['callback-3', 'callback-4']);
  assert.equal(h.sent[0].reply_markup.inline_keyboard[0][0].text, 'Как это работает?');
  h.enqueue(5, 'test@sample.org'); h.context.runNovaSkillPoller();
  assert.equal(h.sent.at(-1).reply_markup.inline_keyboard[0][0].text, 'Отправить другой email');
});


test('confirmed batch and its receipt recover after Telegram has discarded the original update', () => {
  const h = gasHarness();
  h.enqueue(300, 'first@sample.org'); h.enqueue(301, 'second@sample.org'); h.context.runNovaSkillPoller();
  h.enqueue(302, '/confirm'); h.control.failAfterWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.deepEqual(h.rows.slice(1), [['first@sample.org', '300']]);
  h.queue.length = 0; h.control.now += 86400001;
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['first@sample.org', '300'], ['second@sample.org', '301']]);
  assert.match(h.sent.at(-1).text, /Email успешно сохранён/);
  assert.equal(h.writes.length, 2);
});

test('expired callback acknowledgements do not block subsequent chats', () => {
  const h = gasHarness();
  h.enqueueCallback(400, 'help'); h.enqueue(401, '/start', 43);
  h.control.callbackStatus = 400; h.control.callbackDescription = 'Bad Request: query is too old and response timeout expired or query ID is invalid';
  h.context.runNovaSkillPoller();
  assert.ok(h.sent.some(message => message.chatId === 43));
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 402);
  assert.equal(h.rows.length, 1);
});

test('transient callback acknowledgement failure is retried and does not advance cursor', () => {
  const h = gasHarness();
  h.enqueueCallback(410, 'help'); h.enqueue(411, '/start', 43);
  h.control.callbackStatus = 500;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.properties.has('NS_CURSOR'), false);
  h.context.runNovaSkillPoller();
  assert.equal(h.callbacks.length, 2);
  assert.ok(h.sent.some(message => message.chatId === 43));
});


test('recovery does not block other chats if the batch recipient blocked the bot', () => {
  const h = gasHarness();
  h.enqueue(500, 'first@sample.org'); h.enqueue(501, 'second@sample.org'); h.context.runNovaSkillPoller();
  h.enqueue(502, '/confirm'); h.control.failAfterWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  h.queue.length = 0; h.control.deniedChats.add(42); h.enqueue(503, '/start', 43);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['first@sample.org', '500'], ['second@sample.org', '501']]);
  assert.ok(h.sent.some(message => message.chatId === 43));
});


test('completed confirmation retries delivery after Telegram discards the original update', () => {
  const h = gasHarness();
  h.enqueue(600, 'notice@sample.org'); h.context.runNovaSkillPoller();
  h.enqueue(601, '/confirm'); h.control.sendHttpStatus = 500;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.deepEqual(h.rows.slice(1), [['notice@sample.org', '600']]);
  h.queue.length = 0; h.control.now += 86400001;
  h.context.runNovaSkillPoller();
  assert.equal(h.writes.length, 1);
  assert.match(h.sent.at(-1).text, /Email успешно сохранён/);
  assert.equal([...h.properties.values()].some(value => value.includes('recoveryNoticeChatId')), false);
});

test('recipient permanently unavailable after confirmed write does not stop later chats', () => {
  const h = gasHarness();
  h.enqueue(610, 'notice@sample.org'); h.context.runNovaSkillPoller();
  h.enqueue(611, '/confirm'); h.enqueue(612, '/start', 43); h.control.deniedChats.add(42);
  h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['notice@sample.org', '610']]);
  assert.ok(h.sent.some(message => message.chatId === 43));
  assert.equal([...h.properties.values()].some(value => value.includes('recoveryNoticeChatId')), false);
});


test('callback action survives a successful acknowledgement followed by a failed response and expired retry', () => {
  const h = gasHarness();
  h.enqueueCallback(700, 'help'); h.control.sendHttpStatus = 500;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.equal(h.properties.has('NS_CURSOR'), false);
  h.control.callbackStatus = 400; h.control.callbackDescription = 'Bad Request: query is too old and response timeout expired or query ID is invalid';
  h.context.runNovaSkillPoller();
  assert.equal(h.callbacks.length, 2);
  assert.match(h.sent.at(-1).text, /отправьте ваш email/i);
  assert.equal(h.rows.length, 1);
  assert.equal(JSON.parse(h.properties.get('NS_CURSOR')).offset, 701);
});


test('direct email recovers its notification without original update after a temporary Telegram failure', () => {
  const h = gasHarness();
  h.enqueue(800, '/start'); h.context.runNovaSkillPoller();
  h.enqueue(801, 'direct@sample.org'); h.control.sendHttpStatus = 500;
  assert.throws(() => h.context.runNovaSkillPoller());
  assert.deepEqual(h.rows.slice(1), [['direct@sample.org', '801']]);
  h.queue.length = 0; h.control.now += 86400001; h.context.runNovaSkillPoller();
  assert.equal(h.writes.length, 1);
  assert.match(h.sent.at(-1).text, /Email успешно сохранён/);
});

test('direct email write recovers after uncertain result and discarded update', () => {
  const h = gasHarness();
  h.enqueue(810, '/start'); h.context.runNovaSkillPoller();
  h.enqueue(811, 'direct@sample.org'); h.control.failAfterWrite = true;
  assert.throws(() => h.context.runNovaSkillPoller());
  h.queue.length = 0; h.control.now += 86400001; h.context.runNovaSkillPoller();
  assert.deepEqual(h.rows.slice(1), [['direct@sample.org', '811']]);
  assert.equal(h.writes.length, 1);
  assert.match(h.sent.at(-1).text, /Email успешно сохранён/);
});
