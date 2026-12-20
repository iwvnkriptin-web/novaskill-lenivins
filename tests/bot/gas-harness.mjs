import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../../bot/apps-script/Code.gs', import.meta.url), 'utf8');

// A synchronous simulation of the Apps Script services. No network is available.
export function gasHarness() {
  const properties = new Map([
    ['TELEGRAM_BOT_TOKEN', '12345:local_test_token'],
    ['SPREADSHEET_ID', 'sheet-test'],
    ['STATE_HMAC_KEY', 'local-test-state-key-'.repeat(3)]
  ]);
  const rows = [['Email', 'update_id']];
  const names = ['Задание №1', 'Задача 2'];
  const queue = [], sent = [], writes = [], polls = [], triggers = [], delayed = [], callbacks = [], commands = [];
  const control = { now: 1_800_000_000_000, locked: false, busy: false, maxRows: 1000, sheetId: 'sheet-test', webhook: '', openCount: 0, deniedChats: new Set(), allowedUpdates: undefined };
  function range(row, col, count, width) {
    if (row < 1 || col < 1 || row + count - 1 > control.maxRows) throw new Error('range');
    const matrix = getter => Array.from({ length: count }, (_, i) =>
      Array.from({ length: width }, (_, j) => getter(row + i, col + j)));
    return {
      getValues: () => matrix((r, c) => rows[r - 1]?.[c - 1] ?? ''),
      getFormulas: () => matrix((r, c) => control.formulas?.[`${r},${c}`] ?? ''),
      setRichTextValues(values) {
        if (control.failBeforeWrite) { control.failBeforeWrite = false; throw new Error('write failed'); }
        const apply = () => {
          for (let i = 0; i < count; i++) {
            rows[row + i - 1] ??= [];
            for (let j = 0; j < width; j++) rows[row + i - 1][col + j - 1] = values[i][j].text;
          }
        };
        writes.push({ row, col, values: values.map(line => line.map(cell => cell.text)) });
        if (control.delayWrite) { control.delayWrite = false; delayed.push(apply); throw new Error('late write'); }
        apply();
        if (control.failAfterWrite) { control.failAfterWrite = false; throw new Error('response lost'); }
      }
    };
  }
  const sheet = { getName: () => names[1], getLastRow: () => rows.length, getMaxRows: () => control.maxRows, getRange: range };
  const spreadsheet = { getId: () => control.sheetId, getSheets: () => names.map((name, i) => i === 1 ? sheet : { getName: () => name }) };
  const propStore = {
    getProperty: key => properties.has(key) ? properties.get(key) : null,
    getProperties: () => Object.fromEntries(properties),
    setProperty(key, value) {
      if (control.failSetKey === key) { control.failSetKey = null; throw new Error('property failure'); }
      properties.set(key, String(value));
    },
    deleteProperty: key => properties.delete(key)
  };
  const services = {
    PropertiesService: { getScriptProperties: () => propStore },
    LockService: { getScriptLock: () => ({
      tryLock() { if (control.busy || control.locked) return false; control.locked = true; return true; },
      releaseLock() { if (!control.locked) throw new Error('lock'); control.locked = false; }
    }) },
    SpreadsheetApp: {
      openById(id) { control.openCount++; if (id !== 'sheet-test') throw new Error('unknown sheet'); return spreadsheet; },
      newRichTextValue() { let text; return { setText(value) { text = value; return this; }, build() { return { text }; } }; },
      flush() { if (control.failFlush) { control.failFlush = false; throw new Error('flush failed'); } }
    },
    Utilities: { Charset: { UTF_8: 'UTF-8' }, computeHmacSha256Signature(text, key) {
      return Array.from(createHmac('sha256', key).update(text).digest(), byte => byte > 127 ? byte - 256 : byte);
    } },
    UrlFetchApp: { fetch(url, options) {
      const method = url.split('/').at(-1);
      const payload = JSON.parse(options.payload);
      if (control.failApi === method) { control.failApi = null; throw new Error('untrusted error contains sensitive data'); }
      let result;
      if (method === 'getMe') result = { is_bot: true, username: 'local_test_bot' };
      else if (method === 'getWebhookInfo') result = { url: control.webhook, pending_update_count: queue.length };
      else if (method === 'getUpdates') {
        polls.push(payload);
        if (Array.isArray(payload.allowed_updates)) control.allowedUpdates = payload.allowed_updates;
        if (payload.offset !== undefined) {
          while (queue.length && queue[0].update_id < payload.offset) queue.shift();
        }
        result = queue.filter(update => !control.allowedUpdates ||
          (update.message && control.allowedUpdates.includes('message')) ||
          (update.callback_query && control.allowedUpdates.includes('callback_query'))).slice(0, payload.limit ?? 100);
      } else if (method === 'sendMessage') {
        if (control.deniedChats.has(payload.chat_id)) {
          return { getResponseCode: () => 403, getContentText: () => JSON.stringify({
            ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user'
          }) };
        }
        if (control.sendHttpStatus) {
          const status = control.sendHttpStatus; control.sendHttpStatus = null;
          return { getResponseCode: () => status, getContentText: () => JSON.stringify({
            ok: false, error_code: status, description: control.sendHttpDescription || 'Temporary failure'
          }) };
        }
        sent.push({ chatId: payload.chat_id, text: payload.text, reply_markup: payload.reply_markup });
        if (control.failSend || control.failSendText === payload.text) { control.failSend = false; control.failSendText = null; throw new Error('send response lost'); }
        result = { message_id: sent.length };
      } else if (method === 'answerCallbackQuery') {
        callbacks.push(payload);
        if (control.callbackStatus) {
          const status = control.callbackStatus; control.callbackStatus = null;
          return { getResponseCode: () => status, getContentText: () => JSON.stringify({
            ok: false, error_code: status, description: control.callbackDescription || 'Temporary failure'
          }) };
        }
        result = true;
      }
      else if (method === 'setMyCommands') { commands.push(payload.commands); result = true; }
      else throw new Error('unexpected method');
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, result }) };
    } },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      newTrigger(handler) { return { timeBased() { return this; }, everyMinutes(minutes) { this.minutes = minutes; return this; },
        create() { const trigger = { getHandlerFunction: () => handler, minutes: this.minutes }; triggers.push(trigger); return trigger; } }; }
    },
    Date: class extends Date { static now() { return control.now; } }
  };
  const context = vm.createContext(services);
  vm.runInContext(source, context, { filename: 'Code.gs' });
  function enqueue(id, text, chatId = 42) {
    queue.push({ update_id: id, message: { chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false }, text } });
  }
  function enqueueCallback(id, data, chatId = 42) { queue.push({ update_id: id, callback_query: { id: 'callback-' + id, data, from: { id: chatId, is_bot: false }, message: { chat: { id: chatId, type: 'private' } } } }); }
  return { context, properties, rows, names, queue, sent, writes, polls, triggers, delayed, callbacks, commands, control, enqueue, enqueueCallback };
}
