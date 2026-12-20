import { fetchJson } from './http.mjs';

export function parseTelegramUpdate(update) {
  const message = update?.message;
  const chat = message?.chat;
  const from = message?.from;
  if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0 ||
      chat?.type !== 'private' || !Number.isSafeInteger(chat.id) || chat.id <= 0 ||
      from?.id !== chat.id || from.is_bot !== false || typeof message.text !== 'string') return null;
  return { updateId: update.update_id, chatId: chat.id, text: message.text };
}

// The token is obtained from the host's protected secret store at request time.
export function createTelegramTransport({ getToken, fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  const methods = new Set(['getMe', 'getWebhookInfo', 'sendMessage']);
  return async (method, payload = {}) => {
    if (!methods.has(method)) throw new Error('Unsupported Telegram method.');
    try {
      const token = await getToken();
      if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error();
      const data = await fetchJson(fetchImpl, `https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        redirect: 'error'
      }, timeoutMs);
      if (data?.ok !== true) throw new Error();
      return data.result;
    } catch {
      // Fetch errors can contain the token-bearing URL. Never expose them.
      throw new Error('Telegram request failed.');
    }
  };
}

export function createTelegramAdapter({ request }) {
  return {
    async sendMessage(chatId, text) {
      await request('sendMessage', { chat_id: chatId, text });
    },
    async preflight() {
      const me = await request('getMe');
      const webhook = await request('getWebhookInfo');
      if (me?.is_bot !== true || typeof me.username !== 'string' || typeof webhook?.url !== 'string') {
        throw new Error('Invalid Telegram preflight response.');
      }
      return { username: me.username, hasWebhook: webhook.url.length > 0, pendingUpdateCount: webhook.pending_update_count };
    }
  };
}
