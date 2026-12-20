// Google Apps Script V8. Run only after configuring Script Properties.
// No webhook is created or modified by this script.

const NS_DAY_ = 24 * 60 * 60 * 1000;
const NS_CONSENT_TTL_ = 30 * NS_DAY_;
// Keep the serialized state within the Script Properties per-value limit.
const NS_MAX_PENDING_ = 8;
const NS_BATCH_BUDGET_ = 4 * 60 * 1000;
const NS_STATE_PREFIX_ = 'NS_STATE_';
const NS_CURSOR_ = 'NS_CURSOR';
const NS_INTENT_ = 'NS_WRITE_INTENT';
const NS_CLEANUP_ = 'NS_LAST_CLEANUP';
const NS_BINDING_ = 'NS_CONFIG_BINDING';
const NS_WARNING_ = 'Таблица с адресами публично доступна для просмотра по ссылке. Для демонстрационной проверки рекомендуем использовать тестовый email.';
const NS_SAVED_ = '✅ Email успешно сохранён.\n\nСпасибо! Ваши контактные данные зарегистрированы.';
const NS_INVALID_ = '⚠️ Проверьте правильность email и отправьте его повторно.\n\nПример: name@example.com';
const NS_START_ = 'Здравствуйте! 👋\n\nУкажите ваш email одним сообщением.\n\nНапример: name@example.com\n\nПосле сохранения адреса вы получите подтверждение.';

// Read-only preflight. No token, webhook URL, chat ID or email is returned.
function preflightNovaSkillBot() {
  try {
    const config = nsConfig_();
    nsBinding_(config, PropertiesService.getScriptProperties(), false);
    nsTarget_(config);
    const me = nsTelegram_(config, 'getMe', {});
    const webhook = nsTelegram_(config, 'getWebhookInfo', {});
    if (!me || me.is_bot !== true || typeof me.username !== 'string' || typeof webhook.url !== 'string') {
      throw new Error();
    }
    return {
      username: me.username,
      hasWebhook: webhook.url.length > 0,
      pendingUpdateCount: webhook.pending_update_count,
      sheetVerified: true
    };
  } catch (_) {
    throw new Error('NovaSkill preflight failed. Check configuration, permissions and service availability.');
  }
}

// Invoke manually only after authorization to create the time-driven trigger.
function installNovaSkillPoller() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('NovaSkill installation is busy.');
  try {
    const check = preflightNovaSkillBot();
    if (check.hasWebhook) throw new Error();
    const exists = ScriptApp.getProjectTriggers().some(function (trigger) {
      return trigger.getHandlerFunction() === 'runNovaSkillPoller';
    });
    nsTelegram_(nsConfig_(), 'setMyCommands', { commands: [
      { command: 'start', description: 'Начать' }, { command: 'help', description: 'Помощь' }
    ] });
    if (!exists) ScriptApp.newTrigger('runNovaSkillPoller').timeBased().everyMinutes(1).create();
    return { status: exists ? 'EXISTS' : 'INSTALLED' };
  } catch (_) {
    throw new Error('NovaSkill trigger was not installed. Check preflight and existing configuration.');
  } finally {
    lock.releaseLock();
  }
}

// The script lock covers polling, state changes, writes and cursor checkpoints.
function runNovaSkillPoller() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { status: 'BUSY', processed: 0 };
  const started = Date.now();
  try {
    const config = nsConfig_();
    const props = PropertiesService.getScriptProperties();
    nsBinding_(config, props, true);
    let sheet = null;
    if (props.getProperty(NS_INTENT_) !== null) {
      sheet = nsTarget_(config);
      nsRecoverIntent_(config, sheet, props);
    }
    // A confirmed batch must finish even if Telegram has expired the triggering update.
    sheet = nsRecoverBatches_(config, sheet, props);
    nsCleanup_(props);
    const cursor = nsCursor_(props);
    const request = { limit: 20, timeout: 1, allowed_updates: ['message', 'callback_query'] };
    // After a long idle period Telegram can select a new random update ID.
    if (cursor && Date.now() - cursor.at < 5 * NS_DAY_) request.offset = cursor.offset;
    const updates = nsTelegram_(config, 'getUpdates', request);
    if (!Array.isArray(updates)) throw new Error();
    updates.forEach(function (update) {
      if (!update || !nsValidId_(update.update_id) || update.update_id >= Number.MAX_SAFE_INTEGER) throw new Error();
    });
    updates.sort(function (a, b) { return a.update_id - b.update_id; });
    // Avoid opening Sheets on idle ticks. Validate before handling any update.
    if (updates.length && !sheet) sheet = nsTarget_(config);
    let processed = 0;
    let undeliverable = 0;
    let next = request.offset === undefined ? -1 : request.offset;
    for (let i = 0; i < updates.length; i++) {
      if (Date.now() - started >= NS_BATCH_BUDGET_) break;
      const update = updates[i];
      if (update.update_id < next) continue;
      try {
        nsHandle_(config, sheet, props, update);
      } catch (error) {
        // A blocked/deactivated recipient cannot receive a reply. Other failures retry.
        if (!(error instanceof NsRecipientUnavailable_)) throw error;
        undeliverable++;
      }
      // Do not advance before handling, including sending a confirmation.
      props.setProperty(NS_CURSOR_, JSON.stringify({ offset: update.update_id + 1, at: Date.now() }));
      next = update.update_id + 1;
      processed++;
    }
    return { status: processed ? 'PROCESSED' : 'IDLE', processed: processed, undeliverable: undeliverable };
  } catch (_) {
    // The platform may include URLs or user data in underlying exceptions.
    throw new Error('NovaSkill polling failed. Check permissions, quotas and service availability.');
  } finally {
    lock.releaseLock();
  }
}

function nsConfig_() {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('TELEGRAM_BOT_TOKEN');
  const spreadsheetId = props.getProperty('SPREADSHEET_ID');
  const stateKey = props.getProperty('STATE_HMAC_KEY');
  if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]+$/.test(token) ||
      typeof spreadsheetId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(spreadsheetId) ||
      typeof stateKey !== 'string' || stateKey.length < 32) throw new Error();
  return { token: token, spreadsheetId: spreadsheetId, stateKey: stateKey };
}

// Prevent a changed bot, sheet or HMAC key from reusing an old cursor or consent.
function nsBinding_(config, props, initialize) {
  const bytes = Utilities.computeHmacSha256Signature(
    'novaskill-config:' + config.spreadsheetId + ':' + config.token, config.stateKey, Utilities.Charset.UTF_8
  );
  const fingerprint = bytes.map(function (byte) { return ('0' + (byte & 255).toString(16)).slice(-2); }).join('');
  const previous = props.getProperty(NS_BINDING_);
  if (previous !== null && previous !== fingerprint) throw new Error();
  if (previous === null && initialize) {
    const all = props.getProperties();
    if (Object.keys(all).some(function (key) {
      return key === NS_CURSOR_ || key === NS_INTENT_ || key.indexOf(NS_STATE_PREFIX_) === 0;
    })) throw new Error();
    // Never bind a typo or an inaccessible spreadsheet to the state store.
    nsTarget_(config);
    props.setProperty(NS_BINDING_, fingerprint);
  }
}

// Only a structured Telegram rejection for this recipient is terminal.
class NsCallbackExpired_ extends Error {
  constructor() { super('Telegram callback expired.'); }
}

class NsRecipientUnavailable_ extends Error {
  constructor() { super('Telegram recipient unavailable.'); }
}

function nsTelegram_(config, method, payload) {
  const allowed = ['getMe', 'getWebhookInfo', 'getUpdates', 'sendMessage', 'answerCallbackQuery', 'setMyCommands'];
  if (allowed.indexOf(method) < 0) throw new Error();
  try {
    const response = UrlFetchApp.fetch('https://api.telegram.org/bot' + config.token + '/' + method, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      followRedirects: false,
      muteHttpExceptions: true
    });
    const data = JSON.parse(response.getContentText());
    const status = response.getResponseCode();
    if (status === 200 && data && data.ok === true) return data.result;
    if (method === 'answerCallbackQuery' && status === 400 && data && data.ok === false &&
        data.error_code === 400 && typeof data.description === 'string' &&
        /query is too old|query id is invalid|query_id_invalid/i.test(data.description)) {
      throw new NsCallbackExpired_();
    }
    if (method === 'sendMessage' && data && data.ok === false && data.error_code === status &&
        (status === 400 || status === 403) && typeof data.description === 'string' &&
        /chat not found|user is deactivated|bot was blocked by the user|bot can't initiate conversation with a user|bot can't send messages to the user/i.test(data.description)) {
      throw new NsRecipientUnavailable_();
    }
    throw new Error();
  } catch (error) {
    if (error instanceof NsRecipientUnavailable_ || error instanceof NsCallbackExpired_) throw error;
    throw new Error('Telegram request failed.');
  }
}

function nsSend_(config, chatId, text, button) {
  const payload = { chat_id: chatId, text: text };
  if (button) payload.reply_markup = { inline_keyboard: [[button]] };
  const result = nsTelegram_(config, 'sendMessage', payload);
  if (!result || !Number.isSafeInteger(result.message_id)) throw new Error();
}

function nsTarget_(config) {
  const book = SpreadsheetApp.openById(config.spreadsheetId);
  if (book.getId() !== config.spreadsheetId) throw new Error();
  const sheets = book.getSheets();
  if (sheets.length < 2 || sheets[0].getName() !== 'Задание №1' || sheets[1].getName() !== 'Задача 2') {
    throw new Error();
  }
  const header = sheets[1].getRange(1, 1, 1, 2);
  const values = header.getValues()[0];
  const formulas = header.getFormulas()[0];
  if (values[0] !== 'Email' || values[1] !== 'update_id' || formulas[0] || formulas[1]) throw new Error();
  return sheets[1];
}

function nsValidId_(id) {
  return Number.isSafeInteger(id) && id >= 0;
}

function nsCursor_(props) {
  const raw = props.getProperty(NS_CURSOR_);
  if (raw === null) return null;
  const cursor = JSON.parse(raw);
  if (!cursor || !nsValidId_(cursor.offset) || !Number.isFinite(cursor.at) || cursor.at > Date.now()) throw new Error();
  return cursor;
}

function nsStateKey_(config, chatId) {
  const bytes = Utilities.computeHmacSha256Signature('novaskill-chat:' + chatId, config.stateKey, Utilities.Charset.UTF_8);
  return NS_STATE_PREFIX_ + bytes.map(function (byte) { return ('0' + (byte & 255).toString(16)).slice(-2); }).join('');
}

function nsLoadState_(props, key) {
  const raw = props.getProperty(key);
  if (raw === null) return {};
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
  return value;
}

function nsSaveState_(props, key, state) {
  props.setProperty(key, JSON.stringify(state));
}

function nsCleanup_(props) {
  const now = Date.now();
  const last = props.getProperty(NS_CLEANUP_);
  if (last !== null && Number.isFinite(Number(last)) && now - Number(last) < NS_DAY_) return;
  const all = props.getProperties();
  Object.keys(all).forEach(function (key) {
    if (key.indexOf(NS_STATE_PREFIX_) !== 0) return;
    let state;
    try { state = JSON.parse(all[key]); } catch (_) { return; }
    if (state && !state.inFlightConfirmation && !state.inFlightDirect && state.recoveryNoticeChatId === undefined && Number.isFinite(state.purgeAfter) && state.purgeAfter <= now) props.deleteProperty(key);
  });
  props.setProperty(NS_CLEANUP_, String(now));
}


// Recover every previously confirmed batch without relying on retained Telegram updates.
// The stored chat ID is used only for the success response and removed after recovery.
function nsRecoveryNotice_(config, chatId, count, expired) {
  try {
    nsSend_(config, chatId, nsSavedMessage_(count, expired),
      { text: 'Отправить другой email', callback_data: 'another' });
  } catch (error) {
    if (!(error instanceof NsRecipientUnavailable_)) throw error;
    return false;
  }
  return true;
}

function nsRecoverBatches_(config, sheet, props) {
  const all = props.getProperties();
  const keys = Object.keys(all).filter(function (key) { return key.indexOf(NS_STATE_PREFIX_) === 0; });
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const state = nsLoadState_(props, key);
    if (state.inFlightDirect) {
      if (!sheet) sheet = nsTarget_(config);
      try { nsCompleteDirect_(config, sheet, props, key, state); }
      catch (error) { if (!(error instanceof NsRecipientUnavailable_)) throw error; }
      continue;
    }
    const batch = state.inFlightConfirmation;
    if (!batch) continue;
    if (!nsValidId_(batch.updateId) || !Number.isSafeInteger(batch.chatId) || batch.chatId <= 0 ||
        nsStateKey_(config, batch.chatId) !== key || typeof batch.expired !== 'boolean') throw new Error();
    const pending = nsPending_(state);
    if (!pending.length) throw new Error();
    if (!sheet) sheet = nsTarget_(config);
    try {
      pending.forEach(function (item) { nsWriteEmail_(config, sheet, props, item.email, item.updateId); });
    } catch (_) {
      nsReportSaveFailure_(config, batch.chatId);
    }
    const until = Date.now() + NS_CONSENT_TTL_;
    // Persist the completed receipt first; retry the notification if delivery is uncertain.
    const done = { consentUntil: until,
      lastConfirmation: { updateId: batch.updateId, emailUpdateIds: pending.map(function (item) { return item.updateId; }),
        expired: batch.expired, notified: false },
      recoveryNoticeChatId: batch.chatId, purgeAfter: until + NS_DAY_ };
    nsSaveState_(props, key, done);
    nsRecoveryNotice_(config, batch.chatId, pending.length, batch.expired);
    done.lastConfirmation.notified = true;
    delete done.recoveryNoticeChatId;
    nsSaveState_(props, key, done);
  }
  // Resume notifications independently too: the row batch may already be complete.
  const refreshed = props.getProperties();
  Object.keys(refreshed).filter(function (key) { return key.indexOf(NS_STATE_PREFIX_) === 0; }).forEach(function (key) {
    const state = nsLoadState_(props, key);
    if (state.recoveryNoticeChatId === undefined) return;
    const id = state.recoveryNoticeChatId;
    if (!Number.isSafeInteger(id) || id <= 0 || nsStateKey_(config, id) !== key ||
        !state.lastConfirmation || !Array.isArray(state.lastConfirmation.emailUpdateIds)) throw new Error();
    nsRecoveryNotice_(config, id, state.lastConfirmation.emailUpdateIds.length, state.lastConfirmation.expired);
    state.lastConfirmation.notified = true;
    delete state.recoveryNoticeChatId;
    nsSaveState_(props, key, state);
  });
  return sheet;
}

// Common unquoted addresses. Keep the original spelling after trimming.
function nsEmail_(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim();
  if (email.length > 254 || /[\s\u0000-\u001f\u007f]/u.test(email)) return null;
  const parts = email.split('@');
  if (parts.length !== 2) return null;
  const local = parts[0], domain = parts[1];
  if (!local || local.length > 64 || !/^[\p{L}\p{N}!#$%&'*+\-/=?^_`{|}~.]+$/u.test(local)) return null;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || labels.some(function (label) {
    return !label || label.length > 63 || !/^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(label);
  })) return null;
  return email;
}

function nsReadPair_(sheet, row) {
  const range = sheet.getRange(row, 1, 1, 2);
  return { values: range.getValues()[0], formulas: range.getFormulas()[0] };
}

function nsFindRow_(sheet, updateId) {
  if (!nsValidId_(updateId)) throw new Error();
  const last = sheet.getLastRow();
  if (last < 2) return null;
  const range = sheet.getRange(2, 1, last - 1, 2);
  const values = range.getValues(), formulas = range.getFormulas();
  let found = null;
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][1]) !== String(updateId)) continue;
    if (found || formulas[i][0] || formulas[i][1] || typeof values[i][0] !== 'string' ||
        nsEmail_(values[i][0]) !== values[i][0]) throw new Error();
    found = { row: i + 2, email: values[i][0] };
  }
  return found;
}

// A persisted intent reserves one immutable row. Retrying writes the same cells.
// All writers must use this script lock and must not move or delete rows.
function nsRecoverIntent_(config, sheet, props) {
  const raw = props.getProperty(NS_INTENT_);
  if (raw === null) return;
  const intent = JSON.parse(raw);
  if (!intent || intent.spreadsheetId !== config.spreadsheetId ||
      !Number.isSafeInteger(intent.row) || intent.row < 2 || intent.row > sheet.getMaxRows() ||
      !nsValidId_(intent.updateId) || typeof intent.email !== 'string' ||
      nsEmail_(intent.email) !== intent.email) throw new Error();

  const existing = nsFindRow_(sheet, intent.updateId);
  if (existing) {
    if (existing.row !== intent.row || existing.email !== intent.email) throw new Error();
    props.deleteProperty(NS_INTENT_);
    return;
  }
  const pair = nsReadPair_(sheet, intent.row);
  const last = sheet.getLastRow();
  if (pair.formulas[0] || pair.formulas[1] ||
      (pair.values[0] !== '' && pair.values[0] !== intent.email) ||
      (pair.values[1] !== '' && String(pair.values[1]) !== String(intent.updateId)) ||
      intent.row < last || intent.row > last + 1) throw new Error();

  // Rich text keeps a leading equals sign as text. Both cells are set together.
  const emailText = SpreadsheetApp.newRichTextValue().setText(intent.email).build();
  const idText = SpreadsheetApp.newRichTextValue().setText(String(intent.updateId)).build();
  sheet.getRange(intent.row, 1, 1, 2).setRichTextValues([[emailText, idText]]);
  SpreadsheetApp.flush();
  const verified = nsFindRow_(sheet, intent.updateId);
  if (!verified || verified.row !== intent.row || verified.email !== intent.email) throw new Error();
  props.deleteProperty(NS_INTENT_);
}

function nsWriteEmail_(config, sheet, props, email, updateId) {
  nsRecoverIntent_(config, sheet, props);
  const existing = nsFindRow_(sheet, updateId);
  if (existing) {
    if (existing.email !== email) throw new Error();
    return;
  }
  const row = sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) throw new Error();
  props.setProperty(NS_INTENT_, JSON.stringify({
    spreadsheetId: config.spreadsheetId, row: row, email: email, updateId: updateId
  }));
  nsRecoverIntent_(config, sheet, props);
}

// Persist direct writes and response intent so recovery does not depend on Telegram retention.
function nsCompleteDirect_(config, sheet, props, key, state) {
  const item = state.inFlightDirect;
  if (!item || !nsValidId_(item.updateId) || !Number.isSafeInteger(item.chatId) || item.chatId <= 0 ||
      nsStateKey_(config, item.chatId) !== key || nsEmail_(item.email) !== item.email) throw new Error();
  try { nsWriteEmail_(config, sheet, props, item.email, item.updateId); }
  catch (_) { nsReportSaveFailure_(config, item.chatId); }
  state.lastConfirmation = { updateId: item.updateId, emailUpdateIds: [item.updateId], expired: false, notified: false };
  state.recoveryNoticeChatId = item.chatId;
  delete state.inFlightDirect;
  nsSaveState_(props, key, state);
  const delivered = nsRecoveryNotice_(config, item.chatId, 1, false);
  state.lastConfirmation.notified = true;
  delete state.recoveryNoticeChatId;
  nsSaveState_(props, key, state);
  if (!delivered) throw new NsRecipientUnavailable_();
}

// Read the previous single-address format as well as the current queue.
function nsPending_(state) {
  if (state.pending === undefined) return [];
  const pending = Array.isArray(state.pending) ? state.pending : [state.pending];
  if (pending.length > NS_MAX_PENDING_) throw new Error();
  const ids = new Set();
  pending.forEach(function (item) {
    if (!item || !nsValidId_(item.updateId) || typeof item.email !== 'string' ||
        nsEmail_(item.email) !== item.email || !Number.isFinite(item.expiresAt) ||
        ids.has(item.updateId)) throw new Error();
    ids.add(item.updateId);
  });
  return pending;
}

function nsSavePending_(props, key, pending, prior) {
  const purgeAfter = Math.max.apply(null, pending.map(function (item) { return item.expiresAt; })) + NS_DAY_;
  const state = prior || {};
  state.pending = pending;
  state.purgeAfter = purgeAfter;
  nsSaveState_(props, key, state);
}

function nsWarnPending_(config, chatId, count) {
  nsSend_(config, chatId, NS_WARNING_ + ' Ожидает подтверждения адресов: ' + count +
    '. Подтвердите сохранение всех ожидающих адресов командой /confirm или отмените командой /cancel.');
}

function nsSavedMessage_(count, expired) {
  const message = NS_SAVED_;
  return expired ? message + ' Срок подтверждения остальных адресов истёк.' : message;
}

function nsHandle_(config, sheet, props, update) {
  if (update.callback_query) {
    const callback = update.callback_query;
    if (typeof callback.id !== 'string') return;
    try {
      nsTelegram_(config, 'answerCallbackQuery', { callback_query_id: callback.id });
    } catch (error) {
      if (!(error instanceof NsCallbackExpired_)) throw error;
    }
    const message = callback.message;
    if (!message || !message.chat || message.chat.type !== 'private' || !callback.from ||
        callback.from.id !== message.chat.id || callback.from.is_bot !== false) return;
    if (callback.data === 'help') {
      nsSend_(config, message.chat.id, 'Отправьте ваш email одним сообщением. После успешной записи в Google Sheets бот пришлёт подтверждение. ' + NS_WARNING_);
    } else if (callback.data === 'another') {
      nsSend_(config, message.chat.id, 'Отправьте следующий email одним сообщением.');
    }
    return;
  }
  const message = update.message;
  if (!message || !message.chat || !message.from || message.chat.type !== 'private' ||
      !Number.isSafeInteger(message.chat.id) || message.chat.id <= 0 ||
      message.from.id !== message.chat.id || message.from.is_bot !== false ||
      typeof message.text !== 'string') return;
  const chatId = message.chat.id, updateId = update.update_id, text = message.text;
  const command = text.trim().toLowerCase();
  if (command === '/start' || command.indexOf('/start@') === 0) {
    nsSend_(config, chatId, NS_START_ + '\n\n' + NS_WARNING_, { text: 'Как это работает?', callback_data: 'help' });
    // A successful send delivers the warning. Failed sends must not authorize writes.
    const key = nsStateKey_(config, chatId);
    const state = nsLoadState_(props, key);
    const until = Date.now() + NS_CONSENT_TTL_;
    state.consentUntil = until;
    state.purgeAfter = until + NS_DAY_;
    nsSaveState_(props, key, state);
    return;
  }
  const key = nsStateKey_(config, chatId);
  const state = nsLoadState_(props, key);
  const now = Date.now();
  if (command === '/help' || command.indexOf('/help@') === 0) {
    nsSend_(config, chatId, 'Отправьте ваш email одним сообщением. После успешной записи в Google Sheets бот пришлёт подтверждение. ' + NS_WARNING_);
    return;
  }
  if (command === '/cancel' || command === 'нет') {
    if (Number.isFinite(state.consentUntil) && state.consentUntil > now) {
      delete state.pending;
      nsSaveState_(props, key, state);
    } else {
      props.deleteProperty(key);
    }
    nsSend_(config, chatId, 'Запись отменена.');
    return;
  }
  if (command === '/confirm' || command === 'да') {
    if (state.lastConfirmation && state.lastConfirmation.updateId === updateId) {
      if (state.lastConfirmation.notified === true) return;
      const receiptIds = state.lastConfirmation.emailUpdateIds || [state.lastConfirmation.emailUpdateId];
      if (!Array.isArray(receiptIds) || !receiptIds.length || receiptIds.some(function (id) {
        return !nsValidId_(id) || !nsFindRow_(sheet, id);
      })) throw new Error();
      nsSend_(config, chatId, nsSavedMessage_(receiptIds.length, state.lastConfirmation.expired), { text: 'Отправить другой email', callback_data: 'another' });
      return;
    }
    const pending = nsPending_(state);
    if (!pending.length) {
      nsSend_(config, chatId, 'Нет адреса для подтверждения. Отправьте тестовый email.');
      return;
    }
    // A prior attempt may have written some rows before failing. Retain those
    // receipts even if the confirmation window has since expired.
    const retryBatch = state.inFlightConfirmation && state.inFlightConfirmation.updateId === updateId;
    const active = pending.filter(function (item) {
      const existing = nsFindRow_(sheet, item.updateId);
      if (existing && existing.email !== item.email) throw new Error();
      return retryBatch || now < item.expiresAt || Boolean(existing);
    });
    if (!active.length) {
      props.deleteProperty(key);
      nsSend_(config, chatId, 'Подтверждение истекло. Отправьте тестовый email ещё раз.');
      return;
    }
    if (state.warningAfterConfirmation === updateId) {
      nsWarnPending_(config, chatId, active.length);
      return;
    }
    if (active.some(function (item) { return item.warned !== true; })) {
      nsWarnPending_(config, chatId, active.length);
      active.forEach(function (item) { item.warned = true; });
      state.warningAfterConfirmation = updateId;
      nsSavePending_(props, key, active, state);
      return;
    }
    state.inFlightConfirmation = { updateId: updateId, chatId: chatId, expired: pending.length !== active.length };
    state.pending = active;
    state.purgeAfter = now + NS_CONSENT_TTL_ + NS_DAY_;
    nsSaveState_(props, key, state);
    try {
      active.forEach(function (item) { nsWriteEmail_(config, sheet, props, item.email, item.updateId); });
    } catch (_) {
      nsReportSaveFailure_(config, chatId);
    }
    const until = now + NS_CONSENT_TTL_;
    const expired = pending.length !== active.length;
    const completed = {
      consentUntil: until,
      lastConfirmation: { updateId: updateId, emailUpdateIds: active.map(function (item) { return item.updateId; }),
        expired: expired, notified: false },
      recoveryNoticeChatId: chatId,
      purgeAfter: until + NS_DAY_
    };
    // Preserve the delivery intent before attempting Telegram, independently of the update lifetime.
    nsSaveState_(props, key, completed);
    const delivered = nsRecoveryNotice_(config, chatId, active.length, expired);
    completed.lastConfirmation.notified = true;
    delete completed.recoveryNoticeChatId;
    nsSaveState_(props, key, completed);
    if (!delivered) throw new NsRecipientUnavailable_();
    return;
  }
  const email = nsEmail_(text);
  if (!email) {
    nsSend_(config, chatId, NS_INVALID_);
    return;
  }
  const existing = nsFindRow_(sheet, updateId);
  if (existing) {
    if (existing.email !== email) throw new Error();
    if (state.lastConfirmation && state.lastConfirmation.updateId === updateId && state.lastConfirmation.notified === true) return;
    nsSend_(config, chatId, NS_SAVED_, { text: 'Отправить другой email', callback_data: 'another' });
    return;
  }
  if (Number.isFinite(state.consentUntil) && state.consentUntil > now) {
    state.inFlightDirect = { chatId: chatId, updateId: updateId, email: email };
    nsSaveState_(props, key, state);
    nsCompleteDirect_(config, sheet, props, key, state);
    return;
  }
  const pending = nsPending_(state).filter(function (item) { return now < item.expiresAt || item.updateId === updateId; });
  const previous = pending.find(function (item) { return item.updateId === updateId; });
  if (previous && previous.email !== email) throw new Error();
  if (!previous) {
    if (pending.length >= NS_MAX_PENDING_) {
      nsSend_(config, chatId, 'Сначала подтвердите ожидающие адреса командой /confirm или отмените их командой /cancel.');
      return;
    }
    pending.push({ email: email, updateId: updateId, expiresAt: now + NS_DAY_, warned: false });
  }
  nsSavePending_(props, key, pending);
  nsWarnPending_(config, chatId, pending.length);
  pending.forEach(function (item) { item.warned = true; });
  nsSavePending_(props, key, pending);
}

// A failed notification must never hide the failed write or advance the cursor.
function nsReportSaveFailure_(config, chatId) {
  try { nsSend_(config, chatId, 'Не удалось сохранить email. Пожалуйста, попробуйте немного позже.'); }
  catch (_) { /* Preserve the original write failure. */ }
  throw new Error('Sheet write not confirmed.');
}
